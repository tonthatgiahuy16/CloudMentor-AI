from datetime import datetime, timedelta, timezone

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
import jwt
import pytest

from app.api.auth import router as auth_router
from app.api.deps import (
    get_db,
    require_admin,
    require_authenticated,
)
from app.core import config
from app.core.security import (
    TokenError,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from app.db_models.user import User
from app.repos.user_repository import UserRepository


def test_password_is_hashed_and_verifiable():
    password_hash = hash_password("correct horse battery")

    assert password_hash != "correct horse battery"
    assert password_hash.startswith("$argon2")
    assert verify_password(
        "correct horse battery",
        password_hash,
    )
    assert not verify_password("wrong", password_hash)


def test_access_token_round_trip_contains_role_and_subject():
    token = create_access_token(
        employee_id="alice",
        role="employee",
        password_hash="test-password-hash",
    )

    payload = decode_access_token(token)

    assert payload["sub"] == "alice"
    assert payload["role"] == "employee"
    assert payload["type"] == "access"
    assert payload["exp"] > payload["iat"]


def test_expired_token_is_rejected():
    token = create_access_token(
        employee_id="alice",
        role="employee",
        password_hash="test-password-hash",
        expires_minutes=-1,
    )

    with pytest.raises(TokenError, match="expired"):
        decode_access_token(token)


def test_token_signed_with_wrong_secret_is_rejected():
    token = jwt.encode(
        {
            "sub": "alice",
            "role": "admin",
            "type": "access",
            "cv": "0" * 64,
            "iat": int(datetime.now(timezone.utc).timestamp()),
            "exp": int(
                (
                    datetime.now(timezone.utc)
                    + timedelta(minutes=5)
                ).timestamp()
            ),
        },
        "not-the-configured-secret",
        algorithm="HS256",
    )

    with pytest.raises(TokenError, match="invalid token"):
        decode_access_token(token)


def test_token_with_unsupported_role_is_rejected():
    token = jwt.encode(
        {
            "sub": "alice",
            "role": "superuser",
            "type": "access",
            "cv": "0" * 64,
            "iat": int(datetime.now(timezone.utc).timestamp()),
            "exp": int(
                (
                    datetime.now(timezone.utc)
                    + timedelta(minutes=5)
                ).timestamp()
            ),
        },
        config.JWT_SECRET,
        algorithm=config.JWT_ALGORITHM,
    )

    with pytest.raises(TokenError, match="invalid role"):
        decode_access_token(token)


def _client_with_db(db_session):
    app = FastAPI()
    app.include_router(auth_router)

    @app.get("/me")
    def me(user=Depends(require_authenticated)):
        return {
            "employee_id": user.employee_id,
            "role": user.role,
        }

    @app.get("/admin-only")
    def admin_only(user=Depends(require_admin)):
        return {"employee_id": user.employee_id}

    app.dependency_overrides[get_db] = lambda: db_session
    return TestClient(app)


def _create_user(
    db_session,
    *,
    employee_id="alice",
    password="correct horse battery",
    role="employee",
    is_active=True,
):
    user = UserRepository(db_session).create(
        employee_id=employee_id,
        password_hash=hash_password(password),
        role=role,
    )
    if not is_active:
        user.is_active = False
        db_session.commit()
    return user


def test_missing_token_returns_401(quiz_db_session):
    client = _client_with_db(quiz_db_session)

    response = client.get("/me")

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


def test_valid_token_returns_current_user(quiz_db_session):
    user = _create_user(quiz_db_session)
    client = _client_with_db(quiz_db_session)
    token = create_access_token(
        employee_id="alice",
        role="employee",
        password_hash=user.password_hash,
    )

    response = client.get(
        "/me",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "employee_id": "alice",
        "role": "employee",
    }


def test_inactive_user_cannot_use_an_existing_token(
    quiz_db_session,
):
    user = _create_user(quiz_db_session, is_active=False)
    client = _client_with_db(quiz_db_session)
    token = create_access_token(
        employee_id="alice",
        role="employee",
        password_hash=user.password_hash,
    )

    response = client.get(
        "/me",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 401


def test_employee_is_forbidden_from_admin_route(quiz_db_session):
    user = _create_user(quiz_db_session)
    client = _client_with_db(quiz_db_session)
    token = create_access_token(
        employee_id="alice",
        role="employee",
        password_hash=user.password_hash,
    )

    response = client.get(
        "/admin-only",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 403


def test_admin_can_use_admin_route(quiz_db_session):
    user = _create_user(
        quiz_db_session,
        employee_id="root",
        role="admin",
    )
    client = _client_with_db(quiz_db_session)
    token = create_access_token(
        employee_id="root",
        role="admin",
        password_hash=user.password_hash,
    )

    response = client.get(
        "/admin-only",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200


def test_token_endpoint_issues_bearer_token(quiz_db_session):
    _create_user(
        quiz_db_session,
        employee_id="root",
        role="admin",
    )
    client = _client_with_db(quiz_db_session)

    response = client.post(
        "/auth/token",
        data={
            "username": "root",
            "password": "correct horse battery",
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["token_type"] == "bearer"
    assert payload["employee_id"] == "root"
    assert payload["role"] == "admin"
    assert payload["expires_in"] > 0
    assert decode_access_token(
        payload["access_token"]
    )["role"] == "admin"


def test_token_endpoint_rejects_wrong_password(quiz_db_session):
    _create_user(quiz_db_session)
    client = _client_with_db(quiz_db_session)

    response = client.post(
        "/auth/token",
        data={
            "username": "alice",
            "password": "wrong",
        },
    )

    assert response.status_code == 401
    assert response.json() == {
        "detail": "Incorrect employee_id or password",
    }


def test_login_sets_httponly_cookie_and_logout_clears_it(quiz_db_session):
    _create_user(
        quiz_db_session,
        employee_id="alice",
        role="employee",
    )
    client = _client_with_db(quiz_db_session)

    login_response = client.post(
        "/auth/login",
        data={
            "username": "alice",
            "password": "correct horse battery",
        },
    )

    assert login_response.status_code == 200
    assert config.AUTH_COOKIE_NAME in login_response.cookies
    set_cookie_header = login_response.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie_header

    me_response = client.get("/auth/me")
    assert me_response.status_code == 200
    assert me_response.json() == {
        "employee_id": "alice",
        "role": "employee",
    }

    logout_response = client.post("/auth/logout")
    assert logout_response.status_code == 200
    assert client.get("/auth/me").status_code == 401


def test_password_change_invalidates_existing_browser_session(quiz_db_session):
    user = _create_user(quiz_db_session)
    client = _client_with_db(quiz_db_session)

    login = client.post(
        "/auth/login",
        data={"username": "alice", "password": "correct horse battery"},
    )
    assert login.status_code == 200
    assert client.get("/auth/me").status_code == 200
    bearer = client.post(
        "/auth/token",
        data={"username": "alice", "password": "correct horse battery"},
    ).json()["access_token"]

    UserRepository(quiz_db_session).update_password(
        user=user,
        password_hash=hash_password("new correct horse battery"),
    )

    assert client.get("/auth/me").status_code == 401
    assert client.get(
        "/auth/me", headers={"Authorization": f"Bearer {bearer}"},
    ).status_code == 401
    new_login = client.post(
        "/auth/login",
        data={"username": "alice", "password": "new correct horse battery"},
    )
    assert new_login.status_code == 200
    assert client.get("/auth/me").status_code == 200


def test_token_endpoint_enforces_auth_rate_limit(quiz_db_session, monkeypatch):
    from app.core.rate_limit import SlidingWindowRateLimiter

    _create_user(quiz_db_session)
    monkeypatch.setattr(
        "app.core.rate_limit.auth_rate_limiter",
        SlidingWindowRateLimiter(limit=2, window_seconds=60),
    )
    client = _client_with_db(quiz_db_session)

    for _ in range(2):
        res = client.post(
            "/auth/token",
            data={"username": "alice", "password": "wrong"},
        )
        assert res.status_code == 401

    blocked = client.post(
        "/auth/token",
        data={"username": "alice", "password": "wrong"},
    )
    assert blocked.status_code == 429
    assert blocked.headers.get("retry-after") == "60"


def test_me_requires_authentication(quiz_db_session):
    client = _client_with_db(quiz_db_session)
    assert client.get("/auth/me").status_code == 401


def test_login_endpoint_sets_cookie_without_exposing_token_in_body(quiz_db_session):
    _create_user(
        quiz_db_session,
        employee_id="alice",
        role="employee",
    )
    client = _client_with_db(quiz_db_session)

    response = client.post(
        "/auth/login",
        data={
            "username": "alice",
            "password": "correct horse battery",
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert "access_token" not in payload
    assert payload["employee_id"] == "alice"
    assert payload["role"] == "employee"
    assert config.AUTH_COOKIE_NAME in response.cookies
    assert client.get("/auth/me").status_code == 200


def test_token_endpoint_does_not_set_browser_cookie(quiz_db_session):
    _create_user(quiz_db_session, employee_id="alice", role="employee")
    client = _client_with_db(quiz_db_session)

    response = client.post(
        "/auth/token",
        data={"username": "alice", "password": "correct horse battery"},
    )

    assert response.status_code == 200
    assert response.json()["access_token"]
    assert config.AUTH_COOKIE_NAME not in response.cookies


def test_bearer_token_takes_precedence_over_existing_cookie(quiz_db_session):
    alice = _create_user(quiz_db_session, employee_id="alice", role="employee")
    bob = _create_user(quiz_db_session, employee_id="bob", role="employee")
    client = _client_with_db(quiz_db_session)
    client.cookies.set(
        config.AUTH_COOKIE_NAME,
        create_access_token(
            employee_id="alice", role="employee", password_hash=alice.password_hash,
        ),
    )

    response = client.get(
        "/me",
        headers={
            "Authorization": "Bearer "
            + create_access_token(
                employee_id="bob", role="employee", password_hash=bob.password_hash,
            )
        },
    )

    assert response.status_code == 200
    assert response.json()["employee_id"] == "bob"

    invalid = client.get(
        "/me",
        headers={"Authorization": "Bearer invalid-token"},
    )
    assert invalid.status_code == 401


def test_rejected_login_keeps_request_id_and_cors_headers():
    from app.main import app

    origin = config.CORS_ALLOWED_ORIGINS[0]
    response = TestClient(app).post(
        "/auth/login",
        headers={"Origin": origin, "X-Request-ID": "login-trace"},
    )
    assert response.status_code == 403
    assert response.headers.get("access-control-allow-origin") == origin
    assert response.headers.get("access-control-allow-credentials") == "true"
    assert response.headers.get("x-request-id") == "login-trace"


def test_csrf_middleware_blocks_cookie_mutations_without_custom_header():
    from app.main import app

    client = TestClient(app)
    client.cookies.set(config.AUTH_COOKIE_NAME, "dummy-token")

    blocked = client.post("/auth/logout")
    assert blocked.status_code == 403
    assert "CSRF check failed" in blocked.json()["detail"]

    untrusted_origin = client.post(
        "/auth/logout",
        headers={
            "Origin": "https://evil.example",
            "X-Requested-With": "XMLHttpRequest",
        },
    )
    assert untrusted_origin.status_code == 403

    allowed = client.post(
        "/auth/logout",
        headers={
            "Origin": config.CORS_ALLOWED_ORIGINS[0],
            "X-Requested-With": "XMLHttpRequest",
        },
    )
    assert allowed.status_code == 200


def test_login_rejects_cross_site_form_and_untrusted_origin(quiz_db_session):
    from app.main import app

    _create_user(quiz_db_session, employee_id="alice", role="employee")
    app.dependency_overrides[get_db] = lambda: quiz_db_session
    try:
        client = TestClient(app)
        credentials = {
            "username": "alice",
            "password": "correct horse battery",
        }
        form_post = client.post("/auth/login", data=credentials)
        assert form_post.status_code == 403

        untrusted_origin = client.post(
            "/auth/login",
            data=credentials,
            headers={
                "Origin": "https://evil.example",
                "X-Requested-With": "XMLHttpRequest",
            },
        )
        assert untrusted_origin.status_code == 403

        allowed = client.post(
            "/auth/login",
            data=credentials,
            headers={
                "Origin": config.CORS_ALLOWED_ORIGINS[0],
                "X-Requested-With": "XMLHttpRequest",
            },
        )
        assert allowed.status_code == 200
        assert config.AUTH_COOKIE_NAME in allowed.cookies
    finally:
        app.dependency_overrides.pop(get_db, None)
