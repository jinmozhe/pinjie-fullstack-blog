"""面向外部内容创建中心的双通道文章图片资产接入服务。"""

from __future__ import annotations

import asyncio
import io
import uuid
import warnings
from dataclasses import dataclass
from typing import BinaryIO
from urllib.parse import urlsplit

import httpx
from loguru import logger
from PIL import Image, UnidentifiedImageError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.core.request_metadata import RequestMetadata
from app.domains.assets.open_schemas import OpenAssetIngestInput
from app.domains.assets.schemas import AssetRead, UploaderType, UploadScene
from app.services.ai_images import check_ip_allowed, prepare_cover_bytes, resolve_host_ips
from app.services.assets import AssetService, AssetUploader
from app.services.storage import StorageProvider

_MAX_INGEST_IMAGE_BYTES = 20 * 1024 * 1024
_MAX_DECODE_SIDE = 12_000
_MAX_DECODE_PIXELS = 50_000_000
_DOWNLOAD_TIMEOUT_SECONDS = 30.0

_ARTICLE_FORMAT_EXTENSIONS = {
    "PNG": "png",
    "JPEG": "jpg",
    "WEBP": "webp",
    "GIF": "gif",
}


@dataclass(frozen=True, slots=True)
class OpenAPIClient:
    """已通过开放接口 Bearer 摘要鉴权与限流校验的调用上下文。"""

    owner_admin_id: uuid.UUID
    key_digest: str
    allowed_image_hosts: frozenset[str]


def _detect_article_image_extension(raw_bytes: bytes) -> str:
    """在受控像素上限内探测外部下载字节流的真实图片格式并映射受控扩展名。"""
    if not raw_bytes or len(raw_bytes) > _MAX_INGEST_IMAGE_BYTES:
        raise ValueError("file_too_large")
    previous_limit = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = _MAX_DECODE_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw_bytes)) as opened:
                fmt = (opened.format or "").upper()
                extension = _ARTICLE_FORMAT_EXTENSIONS.get(fmt)
                if extension is None:
                    raise ValueError("unsupported_format")
                width, height = opened.size
                if width <= 0 or height <= 0 or max(width, height) > _MAX_DECODE_SIDE:
                    raise ValueError("dimension_exceeded")
                if width * height > _MAX_DECODE_PIXELS:
                    raise ValueError("dimension_exceeded")
                return extension
    except (UnidentifiedImageError, Image.DecompressionBombWarning, Image.DecompressionBombError, OSError) as exc:
        raise ValueError("invalid_image") from exc
    finally:
        Image.MAX_IMAGE_PIXELS = previous_limit


class OpenAssetService:
    """封装外部开放接口的文件流直传与白名单 HTTPS 图床拉取转存用例。"""

    def __init__(
        self,
        *,
        session: AsyncSession,
        session_factory: async_sessionmaker[AsyncSession],
        settings: Settings,
        storage: StorageProvider,
        http_client: httpx.AsyncClient,
        metadata: RequestMetadata,
        client: OpenAPIClient,
    ) -> None:
        self._settings = settings
        self._http = http_client
        self._client = client
        self._assets = AssetService(
            session=session,
            session_factory=session_factory,
            settings=settings,
            storage=storage,
            metadata=metadata,
        )

    @property
    def _uploader(self) -> AssetUploader:
        return AssetUploader(type=UploaderType.ADMIN, id=self._client.owner_admin_id)

    async def upload_file(self, *, source: BinaryIO, original_name: str) -> AssetRead:
        """将外部直传的图片文件流按管理员 article 场景落盘并自动按 SHA-256 去重。"""
        return await self._assets.upload(
            source=source,
            original_name=original_name,
            scene=UploadScene.ARTICLE,
            uploader=self._uploader,
        )

    async def ingest_url(self, payload: OpenAssetIngestInput) -> AssetRead:
        """校验白名单域名与目标 IP 后流式拉取远程图片，按需裁切并转存为本站受控资产。"""
        hostname, port = await self._validate_target_url(payload.url)
        raw_bytes = await self._download_image(payload.url, hostname=hostname)
        prepared_bytes, extension, cropped = await self._prepare_image_bytes(
            raw_bytes,
            crop_to_cover_ratio=payload.crop_to_cover_ratio,
        )
        asset = await self._assets.upload(
            source=io.BytesIO(prepared_bytes),
            original_name=f"open-ingest.{extension}",
            scene=UploadScene.ARTICLE,
            uploader=self._uploader,
        )
        # 仅记录主机名与端口等非敏感白名单字段，不记录可能含对象存储临时签名的完整 URL
        logger.bind(
            upstream_host=hostname,
            upstream_port=port,
            asset_id=str(asset.id),
            cropped=cropped,
        ).info("ingested external article image via open api")
        return asset

    async def _validate_target_url(self, raw_url: str) -> tuple[str, int]:
        parsed = urlsplit(raw_url)
        if parsed.scheme.lower() != "https" or not parsed.hostname:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="外部图片拉取仅支持有效的 HTTPS 地址",
            )
        if parsed.username is not None or parsed.password is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="外部图片地址不得包含认证凭据信息",
            )
        hostname = parsed.hostname.lower().rstrip(".")
        if not self._client.allowed_image_hosts or hostname not in self._client.allowed_image_hosts:
            raise AppException(
                status_code=422,
                code=ErrorCode.OPEN_API_IMAGE_HOST_FORBIDDEN,
                message="图片域名不在后台开放接口允许的白名单内",
            )
        try:
            port = parsed.port or 443
        except ValueError as exc:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="外部图片地址端口无效",
            ) from exc
        ips = await asyncio.to_thread(resolve_host_ips, hostname, port)
        for ip in ips:
            check_ip_allowed(ip, allow_private=self._settings.ai_allow_private_network)
        return hostname, port

    async def _download_image(self, url: str, *, hostname: str) -> bytes:
        chunks = bytearray()
        try:
            async with self._http.stream(
                "GET",
                url,
                headers={"Accept": "image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8"},
                follow_redirects=False,
                timeout=httpx.Timeout(connect=10.0, read=_DOWNLOAD_TIMEOUT_SECONDS, write=10.0, pool=10.0),
            ) as response:
                if 300 <= response.status_code < 400:
                    raise AppException(
                        status_code=422,
                        code=ErrorCode.OPEN_API_IMAGE_HOST_FORBIDDEN,
                        message="外部图片地址不允许重定向，请提供白名单域名下的图片直链",
                    )
                if response.status_code >= 400:
                    raise AppException(
                        status_code=502,
                        code=ErrorCode.OPEN_API_UPSTREAM_ERROR,
                        message=f"拉取外部图片失败（HTTP {response.status_code}）",
                    )
                async for chunk in response.aiter_bytes(65536):
                    chunks.extend(chunk)
                    if len(chunks) > _MAX_INGEST_IMAGE_BYTES:
                        raise AppException(
                            status_code=413,
                            code=ErrorCode.ASSET_FILE_TOO_LARGE,
                            message="外部图片大小超过 20 MB 限制",
                        )
        except AppException:
            raise
        except httpx.TimeoutException as exc:
            logger.bind(upstream_host=hostname).warning("timed out while downloading external image via open api")
            raise AppException(
                status_code=504,
                code=ErrorCode.OPEN_API_UPSTREAM_TIMEOUT,
                message="拉取外部图片超时，请检查图床连通性后重试",
            ) from exc
        except httpx.HTTPError as exc:
            logger.bind(upstream_host=hostname).warning("failed to download external image via open api")
            raise AppException(
                status_code=502,
                code=ErrorCode.OPEN_API_UPSTREAM_ERROR,
                message="拉取外部图片失败，请检查图片地址可达性",
            ) from exc
        if not chunks:
            raise AppException(
                status_code=422,
                code=ErrorCode.ASSET_TYPE_NOT_ALLOWED,
                message="外部图片响应内容为空",
            )
        return bytes(chunks)

    @staticmethod
    async def _prepare_image_bytes(
        raw_bytes: bytes,
        *,
        crop_to_cover_ratio: bool,
    ) -> tuple[bytes, str, bool]:
        if crop_to_cover_ratio:
            try:
                return await asyncio.to_thread(prepare_cover_bytes, raw_bytes, crop_to_cover_ratio=True)
            except ValueError as exc:
                reason = str(exc)
                if reason == "image_animated_not_allowed":
                    raise AppException(
                        status_code=422,
                        code=ErrorCode.ASSET_TYPE_NOT_ALLOWED,
                        message="封面比例裁切仅支持静态 PNG、JPEG 或 WebP 图片，不支持 GIF 动图",
                    ) from exc
                if reason == "image_dimension_invalid":
                    raise AppException(
                        status_code=422,
                        code=ErrorCode.ASSET_TYPE_NOT_ALLOWED,
                        message="外部图片像素尺寸超过安全处理上限",
                    ) from exc
                raise AppException(
                    status_code=422,
                    code=ErrorCode.ASSET_TYPE_NOT_ALLOWED,
                    message="外部图片不是受支持的静态 PNG、JPEG 或 WebP 格式",
                ) from exc

        try:
            extension = await asyncio.to_thread(_detect_article_image_extension, raw_bytes)
        except ValueError as exc:
            reason = str(exc)
            if reason == "file_too_large":
                raise AppException(
                    status_code=413,
                    code=ErrorCode.ASSET_FILE_TOO_LARGE,
                    message="外部图片大小超过 20 MB 限制",
                ) from exc
            if reason == "dimension_exceeded":
                raise AppException(
                    status_code=422,
                    code=ErrorCode.ASSET_TYPE_NOT_ALLOWED,
                    message="外部图片像素尺寸超过安全处理上限",
                ) from exc
            raise AppException(
                status_code=422,
                code=ErrorCode.ASSET_TYPE_NOT_ALLOWED,
                message="外部图片仅支持 PNG、JPEG、WebP 或 GIF 格式",
            ) from exc
        return raw_bytes, extension, False


__all__ = ["OpenAPIClient", "OpenAssetService"]
