from fastapi import Request, status
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core import config

_UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
_CSRF_EXEMPT_PATHS = {"/auth/token", "/internal/demo-seed"}


def _is_allowed_origin(origin: str, request: Request) -> bool:
    if origin in config.CORS_ALLOWED_ORIGINS:
        return True

    host = request.headers.get("host")
    if host:
        same_origin = f"{request.url.scheme}://{host}"
        if origin == same_origin:
            return True

    return False


class CSRFProtectionMiddleware(BaseHTTPMiddleware):
    """Require custom header and trusted Origin for cookie-authenticated mutations."""

    async def dispatch(self, request: Request, call_next):
        bearer_header = request.headers.get("authorization", "")
        uses_bearer = bearer_header.lower().startswith("bearer ")
        requires_csrf_check = (
            request.url.path == "/auth/login"
            or (config.AUTH_COOKIE_NAME in request.cookies and not uses_bearer)
        )
        if (
            request.method in _UNSAFE_METHODS
            and request.url.path not in _CSRF_EXEMPT_PATHS
            and requires_csrf_check
        ):
            origin = request.headers.get("origin")
            if origin and not _is_allowed_origin(origin, request):
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": "CSRF check failed: untrusted origin"},
                )

            if request.headers.get("x-requested-with") != "XMLHttpRequest":
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": "CSRF check failed: missing X-Requested-With header"},
                )

        return await call_next(request)
