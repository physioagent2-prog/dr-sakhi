from fastapi import APIRouter, Depends, HTTPException, status

from .. import repository
from ..config import get_settings
from ..schemas import ChangePasswordRequest, LoginRequest, SignupRequest, TokenResponse, UpdateProfileRequest, User
from ..security import create_access_token, get_current_user, hash_password, public_user, verify_password

router = APIRouter()


def _token_response(user: dict) -> dict:
    return {
        "access_token": create_access_token(user),
        "expires_in": get_settings().JWT_EXPIRE_MINUTES * 60,
        "user": public_user(user),
    }


@router.post("/signup", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def signup(body: SignupRequest):
    if not get_settings().ALLOW_SIGNUP:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sign up is turned off. Ask the clinic admin for an account.")
    try:
        user = repository.create_user(
            email=body.email,
            password_hash=hash_password(body.password),
            full_name=body.full_name.strip(),
            phone=body.phone.strip(),
            role="Therapist",
        )
    except repository.Conflict:
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists") from None
    return _token_response(user)


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest):
    user = repository.get_user_by_email(body.email)
    if user is None or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong email or password")
    return _token_response(user)


@router.get("/me", response_model=User)
def me(user: dict = Depends(get_current_user)):
    return public_user(user)


@router.patch("/me", response_model=User)
def update_me(body: UpdateProfileRequest, user: dict = Depends(get_current_user)):
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Nothing to update")
    return public_user(repository.update_user(user["email"], changes))


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(body: ChangePasswordRequest, user: dict = Depends(get_current_user)):
    if not verify_password(body.current_password, user["password_hash"]):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is wrong")
    repository.update_user(user["email"], {"password_hash": hash_password(body.new_password)})
