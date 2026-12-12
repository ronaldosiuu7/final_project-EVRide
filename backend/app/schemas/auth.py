"""Schemas cho đăng ký, đăng nhập, đổi mật khẩu."""
import re

from pydantic import BaseModel, ConfigDict, EmailStr, field_validator
class RegisterRequest(BaseModel):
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
        # Contract: 12–128 ký tự, KHÔNG trim
        if len(v) < 12 or len(v) > 128:
            raise ValueError("Mật khẩu phải từ 12 đến 128 ký tự.")
        return v
class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Login is a credential lookup, not address registration: EmailStr rejects
    # special-use domains (e.g. the .test seed fixtures) with a 422 before the
    # lookup ever runs. Keep a basic format check here; registration above
    # stays strict EmailStr.
    email: str
    password: str
    @field_validator("email")
    @classmethod
    def email_basic_format(cls, v: str) -> str:
        v = v.strip().lower()
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", v):
            raise ValueError("Email chưa đúng định dạng.")
        return v
class ChangePasswordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str
    new_password: str
    @field_validator("new_password")
    @classmethod
    def new_password_length(cls, v: str) -> str:
        if len(v) < 12 or len(v) > 128:
            raise ValueError("Mật khẩu mới phải từ 12 đến 128 ký tự.")
        return v

  