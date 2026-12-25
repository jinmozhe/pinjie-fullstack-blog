import asyncio
import base64
import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

import jwt
from cryptography.fernet import Fernet, InvalidToken
from jwt import InvalidTokenError
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher
from starlette.concurrency import run_in_threadpool

from app.core.identifiers import new_uuid7

Audience = Literal["pinjie-web", "pinjie-admin"]

_PASSWORD_HASH = PasswordHash(
    (
        Argon2Hasher(
            memory_cost=65536,
            time_cost=3,
            parallelism=4,
            salt_len=16,
            hash_len=32,
        ),
    )
)
_DUMMY_PASSWORD_HASH = (
    "$argon2id$v=19$m=65536,t=3,p=4$6JWfD64umkoYsmmbjxffaQ$ZUqoM9jEukAYGzjmXf52KVQwCuBwzlxE3YT6CwR+CwM"
)


@dataclass(frozen=True, slots=True)
class AccessTokenClaims:
    subject_id: uuid.UUID
    session_id: uuid.UUID
    token_id: uuid.UUID
    credential_version: int
    audience: Audience
    expires_at: datetime


class PasswordManager:
    def __init__(self, max_concurrency: int) -> None:
        self._semaphore = asyncio.Semaphore(max_concurrency)

    async def hash(self, password: str) -> str:
        async with self._semaphore:
            return await run_in_threadpool(_PASSWORD_HASH.hash, password)

    async def verify(self, password: str, password_hash: str) -> bool:
        async with self._semaphore:
            return await run_in_threadpool(_PASSWORD_HASH.verify, password, password_hash)

    async def verify_and_update(self, password: str, password_hash: str) -> tuple[bool, str | None]:
        async with self._semaphore:
            return await run_in_threadpool(_PASSWORD_HASH.verify_and_update, password, password_hash)

    async def verify_unknown_user(self, password: str) -> None:
        await self.verify(password, _DUMMY_PASSWORD_HASH)


def create_access_token(
    *,
    subject_id: uuid.UUID,
    session_id: uuid.UUID,
    credential_version: int,
    audience: Audience,
    issuer: str,
    secret: str,
    ttl_seconds: int,
    now: datetime | None = None,
) -> tuple[str, datetime]:
    issued_at = now or datetime.now(UTC)
    expires_at = issued_at + timedelta(seconds=ttl_seconds)
    payload: dict[str, Any] = {
        "iss": issuer,
        "aud": audience,
        "sub": str(subject_id),
        "sid": str(session_id),
        "jti": str(new_uuid7()),
        "iat": issued_at,
        "nbf": issued_at,
        "exp": expires_at,
        "token_type": "access",
        "credential_version": credential_version,
    }
    return jwt.encode(payload, secret, algorithm="HS256"), expires_at


def decode_access_token(
    token: str,
    *,
    audience: Audience,
    issuer: str,
    secret: str,
) -> AccessTokenClaims:
    payload = jwt.decode(
        token,
        secret,
        algorithms=["HS256"],
        audience=audience,
        issuer=issuer,
        leeway=30,
        options={
            "require": [
                "iss",
                "aud",
                "sub",
                "sid",
                "jti",
                "iat",
                "nbf",
                "exp",
                "token_type",
                "credential_version",
            ]
        },
    )
    if payload.get("token_type") != "access":
        raise InvalidTokenError("unexpected token type")
    credential_version = payload.get("credential_version")
    if isinstance(credential_version, bool) or not isinstance(credential_version, int):
        raise InvalidTokenError("invalid credential version")
    try:
        subject_id = uuid.UUID(str(payload["sub"]))
        session_id = uuid.UUID(str(payload["sid"]))
        token_id = uuid.UUID(str(payload["jti"]))
        expires_at = datetime.fromtimestamp(int(payload["exp"]), tz=UTC)
    except (KeyError, TypeError, ValueError) as exc:
        raise InvalidTokenError("invalid token claims") from exc
    return AccessTokenClaims(
        subject_id=subject_id,
        session_id=session_id,
        token_id=token_id,
        credential_version=credential_version,
        audience=audience,
        expires_at=expires_at,
    )


def new_opaque_token() -> str:
    return secrets.token_urlsafe(48)


def new_open_api_key() -> str:
    """生成带固定前缀的高熵外部开放接口密钥。"""
    return f"pbk_{secrets.token_urlsafe(36)}"


def open_api_key_digest(api_key: str, key: str) -> str:
    """使用域分离前缀计算外部开放接口密钥的 HMAC-SHA256 摘要。"""
    return token_digest(f"open-api-key:{api_key}", key)


def new_anonymized_username(user_id: uuid.UUID) -> str:
    return f"deleted-{user_id.hex[:24]}-{secrets.token_hex(8)}"


def token_digest(token: str, key: str) -> str:
    return hmac.new(key.encode("utf-8"), token.encode("utf-8"), hashlib.sha256).hexdigest()


def constant_time_token_matches(token: str, expected_digest: str, key: str) -> bool:
    return hmac.compare_digest(token_digest(token, key), expected_digest)


def _derive_fernet_key(master_key: str) -> bytes:
    """从至少 32 字节的应用主密钥经 SHA-256 派生标准 32 字节 Fernet 密钥。"""
    encoded = master_key.encode("utf-8")
    if len(encoded) < 32:
        raise ValueError("encryption master key must contain at least 32 UTF-8 bytes")
    return base64.urlsafe_b64encode(hashlib.sha256(encoded).digest())


def encrypt_secret(plaintext: str, master_key: str) -> str:
    """使用独立主密钥对称加密第三方敏感凭据。"""
    fernet = Fernet(_derive_fernet_key(master_key))
    return fernet.encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_secret(ciphertext: str, master_key: str) -> str:
    """使用独立主密钥解密第三方敏感凭据；密钥不匹配或密文损坏时抛出明确异常。"""
    fernet = Fernet(_derive_fernet_key(master_key))
    try:
        return fernet.decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except (InvalidToken, UnicodeDecodeError, ValueError) as exc:
        raise ValueError("failed to decrypt stored secret") from exc


def mask_api_key(api_key: str) -> str:
    """生成用于前端展示的脱敏密钥预览，仅保留少量尾号字符。"""
    cleaned = api_key.strip()
    if len(cleaned) <= 4:
        return "****"
    if cleaned.startswith("pbk_") and len(cleaned) > 8:
        return f"pbk_****{cleaned[-4:]}"
    prefix = "sk-" if cleaned.startswith("sk-") and len(cleaned) > 7 else ""
    return f"{prefix}****{cleaned[-4:]}"


__all__ = [
    "AccessTokenClaims",
    "Audience",
    "InvalidTokenError",
    "PasswordManager",
    "constant_time_token_matches",
    "create_access_token",
    "decode_access_token",
    "decrypt_secret",
    "encrypt_secret",
    "mask_api_key",
    "new_anonymized_username",
    "new_opaque_token",
    "new_open_api_key",
    "open_api_key_digest",
    "token_digest",
]
