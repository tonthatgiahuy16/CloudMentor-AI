import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.auth_stubs import override_auth

from app.api.health import router as health_router
from app.api.subjects import (
    get_subject_repository,
    router as subjects_router,
)
from app.core import config
from app.core.rate_limit import SlidingWindowRateLimiter


class FakeSubjectRepository:
    def create(self, *, name):
        raise AssertionError("Demo mode must block before repository use")


def test_demo_mode_blocks_subject_creation(monkeypatch):
    app = FastAPI()
    app.include_router(subjects_router)
    app.dependency_overrides[get_subject_repository] = (
        lambda: FakeSubjectRepository()
    )
    override_auth(app)
    monkeypatch.setattr(config, "DEMO_MODE", True)

    response = TestClient(app).post(
        "/subjects/",
        json={"name": "Public demo subject"},
    )

    assert response.status_code == 403
    assert response.json() == {
        "detail": "Demo mode does not allow data changes",
    }


def test_sliding_window_rate_limiter_blocks_the_next_request():
    limiter = SlidingWindowRateLimiter(limit=1)

    assert limiter.allow("198.51.100.10") is True
    assert limiter.allow("198.51.100.10") is False
    assert limiter.allow("198.51.100.11") is True


def test_liveness_does_not_require_dependencies():
    app = FastAPI()
    app.include_router(health_router)

    response = TestClient(app).get("/healthz")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_readiness_reports_dependency_failures(monkeypatch):
    app = FastAPI()
    app.include_router(health_router)

    def unavailable_database():
        raise RuntimeError("database unavailable")

    monkeypatch.setattr(
        "app.api.health.check_database_connection",
        unavailable_database,
    )

    response = TestClient(app, raise_server_exceptions=False).get(
        "/readyz"
    )

    assert response.status_code == 503
    assert response.json() == {
        "detail": "Dependencies are not ready",
    }


def test_rate_limiter_bounds_key_storage():
    limiter = SlidingWindowRateLimiter(
        limit=5,
        window_seconds=60,
        max_keys=3,
        cleanup_interval_seconds=0,
    )

    for idx in range(5):
        assert limiter.allow(f"198.51.100.{idx}") is True

    assert len(limiter._requests) <= 3


@pytest.mark.parametrize(
    "trusted, expected",
    [
        ("127.0.0.1", "10.0.0.99"),
        ("10.0.0.99", "10.0.0.2"),
        ("10.0.0.99,10.0.0.2", "198.51.100.7"),
    ],
)
def test_rate_limit_uses_uvicorn_proxy_boundary(trusted, expected):
    from fastapi import Request
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware
    from app.core.rate_limit import get_client_ip

    app = FastAPI()

    @app.get("/")
    def client_ip(request: Request):
        return get_client_ip(request)

    client = TestClient(
        ProxyHeadersMiddleware(app, trusted_hosts=trusted),
        client=("10.0.0.99", 12345),
    )
    response = client.get(
        "/", headers={"X-Forwarded-For": "192.0.2.1, 198.51.100.7, 10.0.0.2"}
    )
    assert response.json() == expected


@pytest.mark.parametrize(
    "same_site, secure, valid",
    [("none", "false", False), ("invalid", "true", False),
     ("none", "true", True), ("lax", "false", True)],
)
def test_cookie_config_at_startup(monkeypatch, same_site, secure, valid):
    import runpy

    monkeypatch.setenv("AUTH_COOKIE_SAMESITE", same_site)
    monkeypatch.setenv("AUTH_COOKIE_SECURE", secure)
    if valid:
        assert runpy.run_path(config.__file__)["AUTH_COOKIE_SAMESITE"] == same_site
    else:
        with pytest.raises(ValueError, match="AUTH_COOKIE_SAMESITE"):
            runpy.run_path(config.__file__)


@pytest.mark.parametrize(
    "override, value, message",
    [
        ("JWT_SECRET", "short", "JWT_SECRET"),
        ("AUTH_COOKIE_SECURE", "false", "AUTH_COOKIE_SECURE"),
        ("CORS_ALLOWED_ORIGINS", "*", "CORS_ALLOWED_ORIGINS"),
        ("CORS_ALLOWED_ORIGINS", "http://example.com", "CORS_ALLOWED_ORIGINS"),
    ],
)
def test_public_demo_rejects_unsafe_session_configuration(
    monkeypatch, override, value, message,
):
    import runpy

    monkeypatch.setenv("DEMO_MODE", "true")
    monkeypatch.setenv("JWT_SECRET", "test-only-jwt-secret-at-least-32-bytes")
    monkeypatch.setenv("AUTH_COOKIE_SECURE", "true")
    monkeypatch.setenv("AUTH_COOKIE_SAMESITE", "none")
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", "https://example.com")
    monkeypatch.setenv(override, value)

    with pytest.raises(ValueError, match=message):
        runpy.run_path(config.__file__)
