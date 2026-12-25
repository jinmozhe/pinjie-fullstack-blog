from __future__ import annotations

import asyncio
import base64
import io
import ipaddress
import socket
import uuid
import warnings
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

import httpx
from loguru import logger
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.core.request_metadata import RequestMetadata
from app.core.security import decrypt_secret
from app.db.repositories import AssetRepository, SystemSettingRepository
from app.db.repositories.blog import BlogRepository
from app.db.transaction import transaction_scope
from app.domains.assets.schemas import AssetRead, UploaderType, UploadScene
from app.domains.blog.schemas import CoverGenerateInput, CoverGenerateResult, CoverGenerationStatus, GenerationState
from app.domains.settings.ai_defaults import render_ai_cover_prompt, resolve_style_prompt
from app.domains.settings.schemas import AIModelItemRead, AIModelsProbeIn, AIModelsProbeResult, AISettingValue
from app.services.assets import AssetService, AssetUploader
from app.services.security_events import AuditCoordinator
from app.services.storage import StorageProvider

_COVER_TARGET_RATIO = 2.35
_COVER_RATIO_TOLERANCE = 0.03
_MAX_UPSTREAM_IMAGE_BYTES = 20 * 1024 * 1024
_MAX_DECODE_SIDE = 12_000
_MAX_DECODE_PIXELS = 50_000_000
_PROBE_TIMEOUT_SECONDS = 20.0
_DOWNLOAD_TIMEOUT_SECONDS = 30.0

_IMAGE_MODEL_HINTS = (
    "gpt-image",
    "image",
    "dall-e",
    "flux",
    "imagine",
    "imagen",
    "ideogram",
    "recraft",
    "midjourney",
    "sdxl",
    "stable-diffusion",
    "kolors",
    "cogview",
    "wanx",
)

_FORMAT_TO_EXTENSION = {
    "PNG": "png",
    "JPEG": "jpg",
    "WEBP": "webp",
}


def _is_image_model_candidate(model_id: str) -> bool:
    """按常见生图模型命名特征标记候选模型，方便在后台下拉列表置顶展示。"""
    lowered = model_id.lower()
    return any(hint in lowered for hint in _IMAGE_MODEL_HINTS)


def _check_ip_allowed(ip: ipaddress.IPv4Address | ipaddress.IPv6Address, *, allow_private: bool) -> None:
    """拒绝云元数据等高危地址；未显式放行内网时同时拒绝私有和环回网段。"""
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        raise AppException(
            status_code=422,
            code=ErrorCode.VALIDATION_ERROR,
            message="目标地址属于受保护的链路本地或元数据网段，已被安全策略拒绝",
        )
    if not allow_private and (ip.is_private or ip.is_loopback or ip.is_reserved):
        raise AppException(
            status_code=422,
            code=ErrorCode.VALIDATION_ERROR,
            message="当前配置禁止访问内网或本机地址；如需访问私有中转，请在后端显式启用 AI_ALLOW_PRIVATE_NETWORK",
        )


def _resolve_host_ips(hostname: str, port: int) -> list[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    """解析目标主机名对应的全部 IP 地址，用于服务端发起请求前的 SSRF 校验。"""
    try:
        literal = ipaddress.ip_address(hostname)
        return [literal]
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise AppException(
            status_code=502,
            code=ErrorCode.AI_UPSTREAM_ERROR,
            message="无法解析第三方接口域名，请检查接口地址与网络连通性",
        ) from exc
    ips: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = []
    for info in infos:
        raw_ip = info[4][0]
        if isinstance(raw_ip, str):
            ips.append(ipaddress.ip_address(raw_ip))
    if not ips:
        raise AppException(
            status_code=502,
            code=ErrorCode.AI_UPSTREAM_ERROR,
            message="未能从第三方接口域名解析到有效 IP 地址",
        )
    return ips


def _extract_upstream_error_detail(response: httpx.Response) -> str | None:
    """从上游错误响应提取精简、可安全展示给管理员的错误描述。"""
    try:
        payload = response.json()
    except ValueError:
        text = response.text.strip()
        return text[:200] if text else None
    if isinstance(payload, dict):
        err = payload.get("error")
        if isinstance(err, dict):
            msg = err.get("message")
            if isinstance(msg, str) and msg.strip():
                return msg.strip()[:240]
        elif isinstance(err, str) and err.strip():
            return err.strip()[:240]
        msg = payload.get("message")
        if isinstance(msg, str) and msg.strip():
            return msg.strip()[:240]
    return None


def _raise_upstream_status_error(response: httpx.Response, *, scene: str) -> None:
    """将第三方 OpenAI 兼容上游的 HTTP 错误映射为清晰的后台中文提示。"""
    detail = _extract_upstream_error_detail(response)
    status = response.status_code
    if status == 401:
        raise AppException(
            status_code=502,
            code=ErrorCode.AI_UPSTREAM_ERROR,
            message="第三方 API Key 无效或已过期，请检查密钥配置",
        )
    if status == 403:
        raise AppException(
            status_code=502,
            code=ErrorCode.AI_UPSTREAM_ERROR,
            message=f"第三方接口拒绝访问（可能未开通该分组权限）：{detail}"
            if detail
            else "第三方接口拒绝访问，请检查账号或分组权限",
        )
    if status == 404:
        raise AppException(
            status_code=502,
            code=ErrorCode.AI_UPSTREAM_ERROR,
            message=f"第三方接口未找到对应端点或生图模型：{detail}"
            if detail
            else "第三方接口未找到对应端点或生图模型，请核对接口地址与模型名称",
        )
    if status == 429:
        raise AppException(
            status_code=429,
            code=ErrorCode.RATE_LIMITED,
            message=f"第三方接口触发频率或额度限制：{detail}" if detail else "第三方接口触发频率或额度限制，请稍后重试",
        )
    if status == 400 or status == 422:
        raise AppException(
            status_code=422,
            code=ErrorCode.AI_UPSTREAM_ERROR,
            message=f"第三方生图参数被拒绝（请检查模型、尺寸或画质兼容性）：{detail}"
            if detail
            else "第三方生图参数被上游拒绝，请检查模型、尺寸或画质设置",
        )
    raise AppException(
        status_code=502,
        code=ErrorCode.AI_UPSTREAM_ERROR,
        message=f"第三方{scene}调用失败（HTTP {status}）：{detail}"
        if detail
        else f"第三方{scene}调用失败（HTTP {status}）",
    )


def _prepare_cover_bytes(raw_bytes: bytes, *, crop_to_cover_ratio: bool) -> tuple[bytes, str, bool]:
    """在受控解码边界内校验生成图格式，并在需要时居中裁切为标准 2.35:1 封面比例。"""
    if not raw_bytes or len(raw_bytes) > _MAX_UPSTREAM_IMAGE_BYTES:
        raise ValueError("image_size_invalid")
    previous_limit = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = _MAX_DECODE_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw_bytes)) as opened:
                fmt = (opened.format or "").upper()
                extension = _FORMAT_TO_EXTENSION.get(fmt)
                if extension is None:
                    raise ValueError("image_format_unsupported")
                if getattr(opened, "is_animated", False) and getattr(opened, "n_frames", 1) > 1:
                    raise ValueError("image_animated_not_allowed")
                width, height = opened.size
                if width <= 0 or height <= 0 or max(width, height) > _MAX_DECODE_SIDE:
                    raise ValueError("image_dimension_invalid")
                if width * height > _MAX_DECODE_PIXELS:
                    raise ValueError("image_dimension_invalid")

                current_ratio = width / height
                needs_crop = crop_to_cover_ratio and abs(current_ratio - _COVER_TARGET_RATIO) > _COVER_RATIO_TOLERANCE
                if not needs_crop:
                    # 原图比例本身已满足 2.35:1（例如 1504x640），零损耗直传给后续 WebP 管线。
                    opened.load()
                    return raw_bytes, extension, False

                normalized = ImageOps.exif_transpose(opened)
                norm_width, norm_height = normalized.size
                if norm_width / norm_height > _COVER_TARGET_RATIO:
                    target_width = max(1, round(norm_height * _COVER_TARGET_RATIO))
                    left = max(0, (norm_width - target_width) // 2)
                    box = (left, 0, left + target_width, norm_height)
                else:
                    target_height = max(1, round(norm_width / _COVER_TARGET_RATIO))
                    top = max(0, (norm_height - target_height) // 2)
                    box = (0, top, norm_width, top + target_height)

                cropped = normalized.crop(box)
                buffer = io.BytesIO()
                cropped.save(buffer, format="PNG")
                return buffer.getvalue(), "png", True
    except (UnidentifiedImageError, Image.DecompressionBombWarning, Image.DecompressionBombError, OSError) as exc:
        raise ValueError("image_decode_failed") from exc
    finally:
        Image.MAX_IMAGE_PIXELS = previous_limit


class AIImageService:
    """编排第三方 OpenAI 兼容模型探测、提示词组装、生图与本站资产入库。"""

    def __init__(
        self,
        *,
        session: AsyncSession,
        session_factory: async_sessionmaker[AsyncSession],
        settings: Settings,
        storage: StorageProvider,
        http_client: httpx.AsyncClient,
        metadata: RequestMetadata,
        actor_id: uuid.UUID,
    ) -> None:
        self._session = session
        self._session_factory = session_factory
        self._settings = settings
        self._storage = storage
        self._http = http_client
        self._metadata = metadata
        self._actor_id = actor_id
        self._setting_repo = SystemSettingRepository(session)
        self._blog_repo = BlogRepository(session)

    async def probe_models(self, payload: AIModelsProbeIn) -> AIModelsProbeResult:
        """测试第三方接口连通性并拉取当前密钥可见的可用模型列表。"""
        saved = await self._read_ai_setting()
        base_url = payload.base_url or saved.base_url
        if not base_url:
            raise AppException(
                status_code=422,
                code=ErrorCode.AI_NOT_CONFIGURED,
                message="请先输入或保存第三方接口地址（Base URL）",
            )
        if not payload.api_key and saved.api_key_ciphertext and base_url != saved.base_url:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="测试其他接口地址时，请输入该地址对应的 API Key",
            )
        api_key = payload.api_key or self._decrypt_saved_key(saved)
        if not api_key:
            raise AppException(
                status_code=422,
                code=ErrorCode.AI_NOT_CONFIGURED,
                message="请先输入或保存第三方 API Key",
            )

        endpoint = f"{base_url}/models"
        await self._ensure_safe_url(endpoint)
        try:
            response = await self._http.get(
                endpoint,
                headers={"Authorization": f"Bearer {api_key}", "Accept": "application/json"},
                timeout=httpx.Timeout(connect=10.0, read=_PROBE_TIMEOUT_SECONDS, write=10.0, pool=10.0),
            )
        except httpx.TimeoutException as exc:
            raise AppException(
                status_code=504,
                code=ErrorCode.AI_UPSTREAM_TIMEOUT,
                message="连接第三方接口超时，请检查地址与网络连通性",
            ) from exc
        except httpx.HTTPError as exc:
            logger.bind(upstream_host=urlsplit(endpoint).hostname).warning("failed to probe upstream AI models")
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_UPSTREAM_ERROR,
                message="无法连接到第三方接口，请检查接口地址、端口和网络策略",
            ) from exc

        if response.status_code >= 400:
            _raise_upstream_status_error(response, scene="模型列表查询")

        try:
            body: Any = response.json()
        except ValueError as exc:
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_UPSTREAM_ERROR,
                message="第三方接口返回的模型列表不是有效 JSON",
            ) from exc

        raw_models = body.get("data") if isinstance(body, dict) else None
        if not isinstance(raw_models, list):
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_UPSTREAM_ERROR,
                message="第三方接口返回格式不符合 OpenAI /models 规范",
            )

        seen: set[str] = set()
        items: list[AIModelItemRead] = []
        for entry in raw_models:
            if not isinstance(entry, dict):
                continue
            model_id = entry.get("id")
            if not isinstance(model_id, str) or not model_id.strip():
                continue
            cleaned_id = model_id.strip()
            if cleaned_id in seen:
                continue
            seen.add(cleaned_id)
            owned_by = entry.get("owned_by")
            items.append(
                AIModelItemRead(
                    id=cleaned_id,
                    owned_by=owned_by.strip() if isinstance(owned_by, str) and owned_by.strip() else None,
                    is_image_candidate=_is_image_model_candidate(cleaned_id),
                )
            )
        items.sort(key=lambda item: (not item.is_image_candidate, item.id.lower()))
        return AIModelsProbeResult(base_url=base_url, models=items)

    async def generation_status(self, operation_id: uuid.UUID) -> CoverGenerationStatus:
        try:
            record = await self._blog_repo.generation(self._actor_id, operation_id)
            asset = None
            if record is not None and record.state == "succeeded" and record.asset_id is not None:
                asset = await AssetRepository(self._session).get(record.asset_id)
        except SQLAlchemyError as exc:
            raise AppException(
                status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="暂时无法核对生图结果，请保留操作编号"
            ) from exc
        if record is None:
            raise AppException(status_code=404, code=ErrorCode.NOT_FOUND, message="未找到该生图操作")
        state: GenerationState
        if record.state == "succeeded":
            state = "succeeded" if asset is not None else "removed"
        elif record.state == "pending" and datetime.now(UTC) < record.deadline:
            state = "pending"
        else:
            state = "unknown"
        return CoverGenerationStatus(
            operation_id=operation_id,
            state=state,
            asset=AssetRead.model_validate(asset) if asset is not None else None,
            model=record.model,
            size=record.size,
            cropped=record.cropped,
        )

    async def generate_blog_cover(self, payload: CoverGenerateInput) -> CoverGenerateResult:
        """结合文章内容与后台提示词规则生成封面图，标准化后入库本站 article 资产。"""
        try:
            return await self._generate_once(payload)
        except SQLAlchemyError as exc:
            raise AppException(
                status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="生图记录暂时不可用，请保留编号并核对结果"
            ) from exc

    async def _generate_once(self, payload: CoverGenerateInput) -> CoverGenerateResult:
        saved = await self._read_ai_setting()
        if not saved.enabled:
            raise AppException(
                status_code=400,
                code=ErrorCode.AI_NOT_CONFIGURED,
                message="后台尚未启用 AI 封面生成，请先前往系统设置开启",
            )
        if not saved.base_url or not saved.image_model or not saved.api_key_ciphertext:
            raise AppException(
                status_code=400,
                code=ErrorCode.AI_NOT_CONFIGURED,
                message="AI 生图配置不完整，请先在系统设置中补齐接口地址、API Key 和生图模型",
            )
        api_key = self._decrypt_saved_key(saved)
        if not api_key:
            raise AppException(
                status_code=400,
                code=ErrorCode.AI_NOT_CONFIGURED,
                message="未找到可用的第三方 API Key，请在系统设置中重新保存",
            )

        category_name = await self._resolve_category_name(payload)
        active_style = payload.style_preset or saved.style_preset
        active_custom_style = (
            payload.custom_style_prompt if payload.custom_style_prompt is not None else saved.custom_style_prompt
        )
        style_prompt = resolve_style_prompt(active_style, active_custom_style)

        prompt_used = (
            payload.prompt_override
            if payload.prompt_override
            else render_ai_cover_prompt(
                template=saved.prompt_template,
                style_prompt=style_prompt,
                title=payload.title,
                category_name=category_name,
                summary=payload.summary,
                markdown=payload.markdown,
                max_content_chars=saved.content_max_chars,
                extra_instruction=payload.extra_instruction,
            )
        )
        size = payload.image_size or saved.image_size
        crop_enabled = saved.crop_to_cover_ratio if payload.crop_to_cover_ratio is None else payload.crop_to_cover_ratio

        # 提交唯一占位后再调用上游，等待图片期间不持有数据库事务。
        async with transaction_scope(self._session):
            generation_id = await self._blog_repo.reserve_generation(
                self._actor_id,
                payload.operation_id,
                deadline=datetime.now(UTC) + timedelta(seconds=self._settings.ai_image_timeout_seconds + 30),
                model=saved.image_model,
                size=size,
            )
        if generation_id is None:
            raise AppException(status_code=409, code=ErrorCode.STATE_CONFLICT, message="该操作已提交，请核对原操作结果")
        audit = AuditCoordinator(
            session=self._session,
            session_factory=self._session_factory,
            actor_id=self._actor_id,
            metadata=self._metadata,
        )
        event_id = None
        try:
            event_id = await audit.start(
                action="blog.cover.generate", target_type="cover_generation", target_id=generation_id
            )
            try:
                async with asyncio.timeout(self._settings.ai_image_timeout_seconds):
                    raw_image = await self._request_generated_image(
                        base_url=saved.base_url,
                        api_key=api_key,
                        model=saved.image_model,
                        prompt=prompt_used,
                        size=size,
                        quality=saved.image_quality,
                    )
            except TimeoutError as exc:
                raise AppException(
                    status_code=504, code=ErrorCode.AI_UPSTREAM_TIMEOUT, message="生图超时，结果未知，请核对操作和账单"
                ) from exc
            return await self._save_cover(
                raw_image,
                operation_id=payload.operation_id,
                model=saved.image_model,
                size=size,
                prompt_used=prompt_used,
                active_style=active_style,
                crop_enabled=crop_enabled,
                audit=audit,
                event_id=event_id,
            )
        except Exception, asyncio.CancelledError:
            if event_id is not None:
                await audit.finish_failed(event_id, result="failed")
            # 提交响应丢失时保留已经成功的结果。进程中止时由查询端按截止时间判定。
            async with self._session_factory() as session, transaction_scope(session):
                record = await BlogRepository(session).generation(self._actor_id, payload.operation_id, lock=True)
                if record is not None and record.state == "pending":
                    record.state = "unknown"
            raise

    async def _save_cover(
        self,
        raw_image: bytes,
        *,
        operation_id: uuid.UUID,
        model: str,
        size: str,
        prompt_used: str,
        active_style: str,
        crop_enabled: bool,
        audit: AuditCoordinator,
        event_id: uuid.UUID,
    ) -> CoverGenerateResult:
        try:
            prepared_bytes, extension, cropped = await asyncio.to_thread(
                _prepare_cover_bytes, raw_image, crop_to_cover_ratio=crop_enabled
            )
        except ValueError as exc:
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_IMAGE_INVALID,
                message="上游已返回图片但格式不受支持，请核对本次生成费用",
            ) from exc

        asset_service = AssetService(
            session=self._session,
            session_factory=self._session_factory,
            settings=self._settings,
            storage=self._storage,
            metadata=self._metadata,
        )

        async def finalize(asset: AssetRead) -> None:
            record = await self._blog_repo.generation(self._actor_id, operation_id, lock=True)
            if record is None or record.state != "pending":
                raise AppException(status_code=409, code=ErrorCode.STATE_CONFLICT, message="生图操作状态已变化")
            record.asset_id = asset.id
            record.cropped = cropped
            record.state = "succeeded"
            await audit.succeed(
                event_id,
                {
                    "operation_id": str(operation_id),
                    "model": model,
                    "size": size,
                    "style_preset": active_style,
                    "cropped": cropped,
                    "asset_id": str(asset.id),
                },
            )

        asset = await asset_service.upload(
            source=io.BytesIO(prepared_bytes),
            original_name=f"ai-cover.{extension}",
            scene=UploadScene.ARTICLE,
            uploader=AssetUploader(type=UploaderType.ADMIN, id=self._actor_id),
            finalize=finalize,
        )

        return CoverGenerateResult(
            operation_id=operation_id,
            asset=asset,
            model=model,
            size=size,
            cropped=cropped,
            prompt_used=prompt_used,
        )

    async def _read_ai_setting(self) -> AISettingValue:
        try:
            setting = await self._setting_repo.get("ai")
            if setting is None:
                raise AppException(
                    status_code=503,
                    code=ErrorCode.SERVICE_UNAVAILABLE,
                    message="AI 系统设置尚未初始化，请先执行数据库迁移",
                )
            return AISettingValue.model_validate(setting.setting_value)
        except AppException:
            raise
        except (SQLAlchemyError, ValidationError, TypeError) as exc:
            logger.opt(exception=exc).error("failed to read ai system setting")
            raise AppException(
                status_code=503,
                code=ErrorCode.SERVICE_UNAVAILABLE,
                message="AI 系统设置暂时不可用",
            ) from exc

    def _decrypt_saved_key(self, saved: AISettingValue) -> str | None:
        if not saved.api_key_ciphertext:
            return None
        master_key = self._settings.settings_encryption_key
        if not master_key:
            raise AppException(
                status_code=503,
                code=ErrorCode.CONFIGURATION_ERROR,
                message="后端尚未配置 SETTINGS_ENCRYPTION_KEY，无法解密已保存的 API Key",
            )
        try:
            return decrypt_secret(saved.api_key_ciphertext, master_key)
        except ValueError as exc:
            raise AppException(
                status_code=503,
                code=ErrorCode.CONFIGURATION_ERROR,
                message="已保存的第三方 API Key 无法解密，请在系统设置中重新保存密钥",
            ) from exc

    async def _resolve_category_name(self, payload: CoverGenerateInput) -> str:
        if payload.category_id is not None:
            try:
                rows = await self._blog_repo.taxonomy("categories", [payload.category_id])
            except SQLAlchemyError as exc:
                raise AppException(
                    status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="分类暂时不可用，未发起生图"
                ) from exc
            if rows:
                return rows[0].name
        return payload.category_name or "未分类"

    async def _ensure_safe_url(self, url: str) -> None:
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise AppException(status_code=422, code=ErrorCode.VALIDATION_ERROR, message="目标接口地址格式无效")
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        ips = await asyncio.to_thread(_resolve_host_ips, parsed.hostname, port)
        for ip in ips:
            _check_ip_allowed(ip, allow_private=self._settings.ai_allow_private_network)

    async def _request_generated_image(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str,
        prompt: str,
        size: str,
        quality: str,
    ) -> bytes:
        endpoint = f"{base_url}/images/generations"
        await self._ensure_safe_url(endpoint)
        request_body: dict[str, Any] = {
            "model": model,
            "prompt": prompt,
            "n": 1,
            "size": size,
        }
        if quality != "auto":
            request_body["quality"] = quality

        try:
            response = await self._http.post(
                endpoint,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                json=request_body,
                timeout=httpx.Timeout(
                    connect=10.0,
                    read=self._settings.ai_image_timeout_seconds,
                    write=30.0,
                    pool=10.0,
                ),
            )
        except httpx.TimeoutException as exc:
            raise AppException(
                status_code=504,
                code=ErrorCode.AI_UPSTREAM_TIMEOUT,
                message="生图超时，结果未知，请先核对操作和账单",
            ) from exc
        except httpx.HTTPError as exc:
            logger.bind(upstream_host=urlsplit(endpoint).hostname, model=model).warning(
                "upstream image generation failed"
            )
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_UPSTREAM_ERROR,
                message="调用第三方生图接口失败，请检查网络与接口状态",
            ) from exc

        if response.status_code >= 400:
            _raise_upstream_status_error(response, scene="生图接口")

        try:
            payload: Any = response.json()
        except ValueError as exc:
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_IMAGE_INVALID,
                message="第三方生图接口返回的内容不是有效 JSON",
            ) from exc

        items = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(items, list) or not items or not isinstance(items[0], dict):
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_IMAGE_INVALID,
                message="第三方生图接口未返回有效图片数据",
            )
        first = items[0]
        b64_payload = first.get("b64_json")
        if isinstance(b64_payload, str) and b64_payload.strip():
            try:
                decoded = base64.b64decode(b64_payload, validate=True)
            except ValueError as exc:
                raise AppException(
                    status_code=502,
                    code=ErrorCode.AI_IMAGE_INVALID,
                    message="第三方生图接口返回的 Base64 图片数据损坏",
                ) from exc
            if len(decoded) > _MAX_UPSTREAM_IMAGE_BYTES:
                raise AppException(
                    status_code=502,
                    code=ErrorCode.AI_IMAGE_INVALID,
                    message="上游生成的图片体积超过 20 MB 安全上限",
                )
            return decoded

        image_url = first.get("url")
        if isinstance(image_url, str) and image_url.strip():
            return await self._download_upstream_image(image_url.strip())

        raise AppException(
            status_code=502,
            code=ErrorCode.AI_IMAGE_INVALID,
            message="第三方生图接口未返回 b64_json 或图片下载链接",
        )

    async def _download_upstream_image(self, image_url: str) -> bytes:
        await self._ensure_safe_url(image_url)
        chunks = bytearray()
        try:
            async with self._http.stream(
                "GET",
                image_url,
                timeout=httpx.Timeout(connect=10.0, read=_DOWNLOAD_TIMEOUT_SECONDS, write=10.0, pool=10.0),
            ) as response:
                if response.status_code >= 400:
                    raise AppException(
                        status_code=502,
                        code=ErrorCode.AI_IMAGE_INVALID,
                        message=f"下载上游生成图失败（HTTP {response.status_code}）",
                    )
                async for chunk in response.aiter_bytes(65536):
                    chunks.extend(chunk)
                    if len(chunks) > _MAX_UPSTREAM_IMAGE_BYTES:
                        raise AppException(
                            status_code=502,
                            code=ErrorCode.AI_IMAGE_INVALID,
                            message="上游生成的图片体积超过 20 MB 安全上限",
                        )
        except AppException:
            raise
        except httpx.TimeoutException as exc:
            raise AppException(
                status_code=504,
                code=ErrorCode.AI_UPSTREAM_TIMEOUT,
                message="下载生成图超时，请先核对上游生成结果和账单",
            ) from exc
        except httpx.HTTPError as exc:
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_IMAGE_INVALID,
                message="下载上游生成图失败，请检查上游图片链接可达性",
            ) from exc
        if not chunks:
            raise AppException(
                status_code=502,
                code=ErrorCode.AI_IMAGE_INVALID,
                message="上游生成的图片内容为空",
            )
        return bytes(chunks)


# 导出通用 IP 安全校验与 2.35:1 居中裁切纯函数，供同层开放资产拉取服务复用
check_ip_allowed = _check_ip_allowed
resolve_host_ips = _resolve_host_ips
prepare_cover_bytes = _prepare_cover_bytes

__all__ = ["AIImageService", "check_ip_allowed", "prepare_cover_bytes", "resolve_host_ips"]
