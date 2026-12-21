from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.security import OAuth2PasswordRequestForm

from app.api.deps import get_db, require_authenticated
from app.core import config
from app.core.rate_limit import enforce_auth_rate_limit
from app.core.security import (
    create_access_token,
    verify_password,
)
from app.repos.user_repository import UserRepository
from app.schemas.auth import TokenResponse


router = APIRouter(
    prefix="/auth",
    tags=["Authentication"],
)


def _authenticate(
    form: OAuth2PasswordRequestForm,
    db,
) -> tuple[str, int, str, str]:
    employee_id = form.username.strip()
    user = UserRepository(db).get_by_employee_id(employee_id)

    if (
        user is None
        or not user.is_active
        or not verify_password(
            form.password,
            user.password_hash,
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect employee_id or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    access_token = create_access_token(
        employee_id=user.employee_id,
        role=user.role,
        password_hash=user.password_hash,
    )
    max_age = config.ACCESS_TOKEN_EXPIRE_MINUTES * 60

    return access_token, max_age, user.employee_id, user.role


def _set_auth_cookie(response: Response, access_token: str, max_age: int) -> None:
    response.set_cookie(
        key=config.AUTH_COOKIE_NAME,
        value=access_token,
        max_age=max_age,
        httponly=True,
        secure=config.AUTH_COOKIE_SECURE,
        samesite=config.AUTH_COOKIE_SAMESITE,
        path="/",
    )


@router.post(
    "/token",
    response_model=TokenResponse,
    dependencies=[Depends(enforce_auth_rate_limit)],
)
def issue_token(
    form: OAuth2PasswordRequestForm = Depends(),
    db=Depends(get_db),
):
    """Exchange employee credentials for a short-lived bearer token.

    `username` is the employee_id. The same generic error is returned for
    an unknown employee and a wrong password to avoid account enumeration.
    """
    access_token, max_age, employee_id, role = _authenticate(
        form,
        db,
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": max_age,
        "employee_id": employee_id,
        "role": role,
    }


@router.post(
    "/login",
    dependencies=[Depends(enforce_auth_rate_limit)],
)
def login_cookie_only(
    response: Response,
    form: OAuth2PasswordRequestForm = Depends(),
    db=Depends(get_db),
):
    """Authenticate browser sessions using an HttpOnly cookie without exposing JWT in body."""
    access_token, max_age, employee_id, role = _authenticate(
        form,
        db,
    )
    _set_auth_cookie(response, access_token, max_age)

    return {
        "expires_in": max_age,
        "employee_id": employee_id,
        "role": role,
    }


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(
        key=config.AUTH_COOKIE_NAME,
        path="/",
        samesite=config.AUTH_COOKIE_SAMESITE,
        secure=config.AUTH_COOKIE_SECURE,
    )
    return {"status": "logged_out"}


@router.get("/me")
def get_me(current_user=Depends(require_authenticated)):
    return {
        "employee_id": current_user.employee_id,
        "role": current_user.role,
    }
