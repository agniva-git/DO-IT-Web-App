from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    # Accepts either email or username in the same field — resolved
    # server-side against both columns.
    identifier: str
    password: str
    persistent: bool = False


class RefreshRequest(BaseModel):
    refresh_token: str


class UpgradeSessionRequest(BaseModel):
    persistent: bool = False


class LogoutRequest(BaseModel):
    refresh_token: str | None = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)