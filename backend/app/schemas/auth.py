"""Schemas cho đăng ký, đăng nhập, đổi mật khẩu."""
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

MAX_BCRYPT_PASSWORD_BYTES = 72
COMMON_WEAK_PASSWORDS = frozenset({
    "123456789012",
    "1234567890123",
    "12345678901234",
    "000000000000",
    "password1234",
    "password12345",
    "qwertyuiop12",
    "qwertyuiopas",
    "admin1234567",
    "evride123456",
})


def validate_new_password(v: str, *, label: str = "Mật khẩu") -> str:
    # Contract: tối thiểu 12 ký tự, KHÔNG trim, và <= 72 byte UTF-8 (giới hạn bcrypt >= 4.0)
    if len(v) < 12 or len(v) > 128:
        raise ValueError(f"{label} phải từ 12 đến 128 ký tự.")
    if len(v.encode("utf-8")) > MAX_BCRYPT_PASSWORD_BYTES:
        raise ValueError(f"{label} không được vượt quá 72 byte UTF-8.")
    if not v.strip():
        raise ValueError(f"{label} không được chỉ chứa khoảng trắng.")
    if len(set(v)) < 4 or v.lower() in COMMON_WEAK_PASSWORDS:
        raise ValueError(f"{label} quá đơn giản hoặc dễ đoán. Vui lòng chọn mật khẩu mạnh hơn.")
    return v


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    email: EmailStr
    password: str
    @field_validator("name")
    @classmethod
    def name_not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Tên không được để trống.")
        if len(v) > 100:
            raise ValueError("Tên tối đa 100 ký tự.")
        return v
    @field_validator("password")
    @classmethod
    def password_length(cls, v: str) -> str:
        return validate_new_password(v, label="Mật khẩu")


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str
    @field_validator("new_password")
    @classmethod
    def new_password_length(cls, v: str) -> str:
        return validate_new_password(v, label="Mật khẩu mới")
    @model_validator(mode="after")
    def new_password_different(self) -> "ChangePasswordRequest":
        if self.new_password == self.current_password:
            raise ValueError("Mật khẩu mới phải khác mật khẩu hiện tại.")
        return self
