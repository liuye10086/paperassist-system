"""Strict request contracts shared by the email proof endpoints."""
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from app.auth.mail_service import is_mailbox
from app.auth.service import DEFAULT_UI_LANGUAGE, normalize_email


def mailbox(value):
    if any(ord(c) < 32 or ord(c) == 127 or c in ',;<>\\:"[]' for c in value):
        raise ValueError('请输入单个邮箱地址。')
    value = normalize_email(value)
    if not is_mailbox(value):
        raise ValueError('请输入有效的单个邮箱地址。')
    return value


Email = Annotated[str, Field(max_length=254), AfterValidator(mailbox)]
Language = Literal['zh-CN', 'en']
Purpose = Literal['login', 'reset', 'bind', 'set_password', 'change_password', 'change_old', 'change_new', 'assisted']


class StrictInput(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class CaptchaInput(StrictInput):
    email: Email
    purpose: Purpose


class SendInput(StrictInput):
    language: Language = DEFAULT_UI_LANGUAGE
    captcha_id: str | None = Field(default=None, max_length=128)
    captcha_answer: str | None = Field(default=None, max_length=32)


class PublicCode(SendInput):
    email: Email
    purpose: Literal['login', 'reset']


class PrivateCode(SendInput):
    email: Email
    purpose: Literal['bind', 'set_password', 'change_password', 'change_old']
    current_password: str | None = Field(default=None, max_length=128)
    new_email: Email | None = None

    @model_validator(mode='after')
    def require_change_target(self):
        if (self.purpose == 'change_old') != (self.new_email is not None) or self.new_email == self.email:
            raise ValueError('请仅在换绑时提供不同的新邮箱。')
        return self


class Proof(StrictInput):
    request_id: str = Field(min_length=1, max_length=128, pattern=r'^[a-zA-Z0-9_-]+$')
    code: str = Field(pattern=r'^[0-9]{6}$')


class LoginProof(Proof):
    email: Email
    language: Language = DEFAULT_UI_LANGUAGE


class PasswordProof(Proof):
    new_password: str = Field(min_length=12, max_length=128)


class ResetProof(PasswordProof):
    email: Email


class ChangeProof(Proof):
    new_email: Email


class ChangeRequest(ChangeProof, SendInput):
    pass


class AssistedRequest(SendInput):
    new_email: Email
    expected_revision: int = Field(ge=1, lt=2147483647)
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=500,
                                           pattern=r'^[^\x00-\x1f\x7f]+$')]


class AssistedProof(ChangeProof):
    current_password: str | None = Field(default=None, max_length=128)


class Profile(StrictInput):
    nickname: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]
    organization: Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)]

    @field_validator('nickname', 'full_name', 'organization')
    @classmethod
    def visible(cls, value):
        if any(ord(c) < 32 or ord(c) == 127 for c in value):
            raise ValueError('资料不能包含控制字符。')
        return value
