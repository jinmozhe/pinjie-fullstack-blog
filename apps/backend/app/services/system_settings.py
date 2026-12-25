from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import BinaryIO, TypeVar

from loguru import logger
from pydantic import BaseModel, ValidationError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.core.product import PUBLIC_REGISTRATION_ALLOWED
from app.core.request_metadata import RequestMetadata
from app.core.security import encrypt_secret, mask_api_key, new_open_api_key, open_api_key_digest
from app.db.models import SystemSetting
from app.db.repositories import SystemSettingRepository
from app.domains.settings.ai_defaults import AI_STYLE_PRESETS, DEFAULT_AI_COVER_PROMPT_TEMPLATE
from app.domains.settings.schemas import (
    AdminAISettingRead,
    AdminOpenAPISettingRead,
    AdminRegistrationSettingRead,
    AdminSiteSettingRead,
    AdminSummaryRead,
    AISettingPatchIn,
    AISettingValue,
    AIStylePresetRead,
    BlogCoverAIOptionsRead,
    OpenAPIKeyRotateIn,
    OpenAPIKeyRotateResult,
    OpenAPISettingPatchIn,
    OpenAPISettingValue,
    RegistrationSettingPatchIn,
    RegistrationSettingValue,
    SiteLogoRead,
    SiteLogoValue,
    SiteProfileRead,
    SiteSettingPatchIn,
    SiteSettingValue,
)
from app.services.security_events import AuditCoordinator
from app.services.settings_media import PreparedMediaOperation, SettingsMediaStore, StagedSiteLogo

SettingSchema = TypeVar("SettingSchema", bound=BaseModel)
ResultSchema = TypeVar("ResultSchema")


class SystemSettingsService:
    def __init__(
        self,
        *,
        session: AsyncSession,
        session_factory: async_sessionmaker[AsyncSession],
        settings: Settings,
        metadata: RequestMetadata,
        actor_id: uuid.UUID | None = None,
        media: SettingsMediaStore | None = None,
    ) -> None:
        self._session = session
        self._session_factory = session_factory
        self._settings = settings
        self._metadata = metadata
        self._actor_id = actor_id
        self._repository = SystemSettingRepository(session)
        self._media = media or SettingsMediaStore(settings.settings_media_root)

    async def site_for_admin(self) -> AdminSiteSettingRead:
        setting, value = await self._read("site", SiteSettingValue)
        await self._require_valid_media(value.logo)
        return await self._admin_site(setting, value)

    async def registration_for_admin(self) -> AdminRegistrationSettingRead:
        setting, value = await self._read("registration", RegistrationSettingValue)
        return await self._admin_registration(setting, value)

    async def ai_for_admin(self) -> AdminAISettingRead:
        setting, value = await self._read("ai", AISettingValue)
        return await self._admin_ai(setting, value)

    async def open_api_for_admin(self) -> AdminOpenAPISettingRead:
        """读取管理端展示所需的脱敏开放接口配置。"""
        setting, value = await self._read("open_api", OpenAPISettingValue)
        return await self._admin_open_api(setting, value)

    async def open_api_runtime(self) -> OpenAPISettingValue:
        """读取开放接口运行时鉴权与白名单校验所需的强类型配置。"""
        _, value = await self._read("open_api", OpenAPISettingValue)
        return value

    async def blog_cover_ai_options(self) -> BlogCoverAIOptionsRead:
        _, value = await self._read("ai", AISettingValue)
        encryption_ready = bool(self._settings.settings_encryption_key)
        configured = bool(value.base_url and value.api_key_ciphertext and value.image_model and encryption_ready)
        return BlogCoverAIOptionsRead(
            enabled=value.enabled,
            configured=configured,
            image_model=value.image_model,
            image_size=value.image_size,
            image_quality=value.image_quality,
            crop_to_cover_ratio=value.crop_to_cover_ratio,
            content_max_chars=value.content_max_chars,
            style_preset=value.style_preset,
            custom_style_prompt=value.custom_style_prompt,
            prompt_template=value.prompt_template,
            style_presets=self._style_preset_reads(),
        )

    async def site_profile(self) -> SiteProfileRead:
        setting, value = await self._read("site", SiteSettingValue)
        await self._require_valid_media(value.logo)
        return SiteProfileRead(
            name=value.name,
            byline=value.public_byline,
            author=value.legacy_author() if value.public_byline else None,
            logo_url=self._logo_url(value.logo, setting.revision) if value.logo is not None else None,
            title=value.title,
            keywords=value.keywords,
            description=value.description,
        )

    async def registration_enabled(self, *, for_update: bool = False) -> bool:
        _, value = await self._read("registration", RegistrationSettingValue, for_update=for_update)
        return PUBLIC_REGISTRATION_ALLOWED and value.enabled

    async def update_site(self, payload: SiteSettingPatchIn) -> AdminSiteSettingRead:
        actor_id = self._require_actor()
        changed_fields: dict[str, object] = {}

        async def operation() -> AdminSiteSettingRead:
            setting, current = await self._read("site", SiteSettingValue, for_update=True)
            self._check_revision(setting, payload.revision)
            updates = payload.model_dump(exclude_unset=True, exclude_none=True, exclude={"revision"})
            # 旧版 Admin 提交完整表单。仅接受未修改的派生值，绝不写回作者资料。
            legacy = updates.pop("author", None)
            if legacy is not None:
                unchanged = legacy == current.legacy_author().model_dump()
                logger.bind(event="site_author_compatibility", unchanged=unchanged).info(
                    "deprecated site author field submitted"
                )
                if not unchanged:
                    raise AppException(
                        status_code=409,
                        code=ErrorCode.STATE_CONFLICT,
                        message="作者资料已停止编辑，请刷新后台并在单页面中维护关于页",
                    )
            previous = current.model_dump(mode="python")
            merged = SiteSettingValue.model_validate({**previous, **updates})
            for field, new_value in updates.items():
                old_value = previous[field]
                if old_value != new_value:
                    changed_fields[field] = {"old": old_value, "new": new_value}
            self._apply(setting, merged, actor_id)
            return await self._admin_site(setting, merged)

        return await self._audit("settings.site.update", "system_setting", changed_fields, operation)

    async def update_registration(self, payload: RegistrationSettingPatchIn) -> AdminRegistrationSettingRead:
        actor_id = self._require_actor()
        if payload.enabled and not PUBLIC_REGISTRATION_ALLOWED:
            raise AppException(status_code=403, code=ErrorCode.REGISTRATION_CLOSED, message="本博客不提供读者注册")
        changed_fields: dict[str, object] = {}

        async def operation() -> AdminRegistrationSettingRead:
            setting, current = await self._read("registration", RegistrationSettingValue, for_update=True)
            self._check_revision(setting, payload.revision)
            value = RegistrationSettingValue(enabled=payload.enabled)
            if current.enabled != value.enabled:
                changed_fields["enabled"] = {"old": current.enabled, "new": value.enabled}
            self._apply(setting, value, actor_id)
            return await self._admin_registration(setting, value)

        return await self._audit("settings.registration.update", "system_setting", changed_fields, operation)

    async def update_ai(self, payload: AISettingPatchIn) -> AdminAISettingRead:
        actor_id = self._require_actor()
        changed_fields: dict[str, object] = {}

        async def operation() -> AdminAISettingRead:
            setting, current = await self._read("ai", AISettingValue, for_update=True)
            self._check_revision(setting, payload.revision)
            updates = payload.model_dump(
                exclude_unset=True, exclude_none=True, exclude={"revision", "api_key", "clear_api_key"}
            )
            merged_data = {**current.model_dump(mode="python"), **updates}

            if payload.clear_api_key:
                if current.api_key_ciphertext is not None or current.api_key_hint is not None:
                    changed_fields["api_key"] = "cleared"
                merged_data["api_key_ciphertext"] = None
                merged_data["api_key_hint"] = None
            elif payload.api_key is not None:
                master_key = self._settings.settings_encryption_key
                if not master_key:
                    raise AppException(
                        status_code=503,
                        code=ErrorCode.CONFIGURATION_ERROR,
                        message="后端尚未配置 SETTINGS_ENCRYPTION_KEY，无法加密保存 API Key",
                    )
                try:
                    merged_data["api_key_ciphertext"] = encrypt_secret(payload.api_key, master_key)
                except ValueError as exc:
                    raise AppException(
                        status_code=503,
                        code=ErrorCode.CONFIGURATION_ERROR,
                        message="后端 SETTINGS_ENCRYPTION_KEY 配置无效，无法加密保存 API Key",
                    ) from exc
                merged_data["api_key_hint"] = mask_api_key(payload.api_key)
                changed_fields["api_key"] = "updated"
            elif current.api_key_ciphertext and merged_data["base_url"] != current.base_url:
                raise AppException(
                    status_code=422,
                    code=ErrorCode.VALIDATION_ERROR,
                    message="更换接口地址时，请重新输入对应的 API Key 或先清除已保存密钥",
                )

            merged = AISettingValue.model_validate(merged_data)
            if merged.enabled:
                if not self._settings.settings_encryption_key:
                    raise AppException(
                        status_code=503,
                        code=ErrorCode.CONFIGURATION_ERROR,
                        message="后端尚未配置 SETTINGS_ENCRYPTION_KEY，无法启用 AI 生图功能",
                    )
                if not merged.base_url or not merged.api_key_ciphertext or not merged.image_model:
                    raise AppException(
                        status_code=422,
                        code=ErrorCode.VALIDATION_ERROR,
                        message="启用 AI 封面生成前，请先填写接口地址、API Key 和生图模型",
                    )

            for field, new_value in updates.items():
                old_value = getattr(current, field)
                if old_value != new_value:
                    changed_fields[field] = {"old": old_value, "new": new_value}

            self._apply(setting, merged, actor_id)
            return await self._admin_ai(setting, merged)

        return await self._audit("settings.ai.update", "system_setting", changed_fields, operation)

    async def update_open_api(self, payload: OpenAPISettingPatchIn) -> AdminOpenAPISettingRead:
        """更新开放接口开关、允许拉取的图床域名白名单、限流或清除密钥。"""
        actor_id = self._require_actor()
        changed_fields: dict[str, object] = {}

        async def operation() -> AdminOpenAPISettingRead:
            setting, current = await self._read("open_api", OpenAPISettingValue, for_update=True)
            self._check_revision(setting, payload.revision)
            updates = payload.model_dump(exclude_unset=True, exclude_none=True, exclude={"revision", "clear_api_key"})
            merged_data = {**current.model_dump(mode="python"), **updates}

            if payload.clear_api_key:
                if current.key_digest is not None or current.key_hint is not None or current.owner_admin_id is not None:
                    changed_fields["api_key"] = "cleared"
                merged_data["key_digest"] = None
                merged_data["key_hint"] = None
                merged_data["owner_admin_id"] = None
                merged_data["enabled"] = False

            merged = OpenAPISettingValue.model_validate(merged_data)
            if merged.enabled and (not merged.key_digest or merged.owner_admin_id is None):
                raise AppException(
                    status_code=422,
                    code=ErrorCode.VALIDATION_ERROR,
                    message="启用外部开放接口前，请先生成接口密钥",
                )

            for field in ("enabled", "allowed_image_hosts", "rate_limit_per_minute"):
                old_value = getattr(current, field)
                new_value = getattr(merged, field)
                if old_value != new_value:
                    changed_fields[field] = {"old": old_value, "new": new_value}

            self._apply(setting, merged, actor_id)
            return await self._admin_open_api(setting, merged)

        return await self._audit("settings.open_api.update", "system_setting", changed_fields, operation)

    async def rotate_open_api_key(self, payload: OpenAPIKeyRotateIn) -> OpenAPIKeyRotateResult:
        """生成或重置单把开放接口密钥，仅存储 HMAC-SHA256 摘要并单次返回明文。"""
        actor_id = self._require_actor()
        _, _, _, admin_hmac = self._settings.authentication_secrets()
        changed_fields: dict[str, object] = {}

        async def operation() -> OpenAPIKeyRotateResult:
            setting, current = await self._read("open_api", OpenAPISettingValue, for_update=True)
            self._check_revision(setting, payload.revision)
            plaintext_key = new_open_api_key()
            digest = open_api_key_digest(plaintext_key, admin_hmac)
            hint = mask_api_key(plaintext_key)
            changed_fields["api_key"] = "rotated" if current.key_digest else "generated"
            merged = current.model_copy(
                update={
                    "key_digest": digest,
                    "key_hint": hint,
                    "owner_admin_id": actor_id,
                }
            )
            self._apply(setting, merged, actor_id)
            return OpenAPIKeyRotateResult(
                api_key=plaintext_key,
                setting=await self._admin_open_api(setting, merged),
            )

        return await self._audit("settings.open_api.rotate_key", "system_setting", changed_fields, operation)

    async def upload_site_logo(self, source: BinaryIO, *, revision: int) -> AdminSiteSettingRead:
        actor_id = self._require_actor()
        staged = await self._stage_logo(source)
        prepared: PreparedMediaOperation | None = None
        changed_fields: dict[str, object] = {}

        async def operation() -> AdminSiteSettingRead:
            nonlocal prepared
            setting, current = await self._read("site", SiteSettingValue, for_update=True)
            self._check_revision(setting, revision)
            new_logo = staged.value()
            prepared = await self._media.prepare_replace(
                staged=staged,
                old_logo=current.logo,
                old_revision=setting.revision,
                new_revision=setting.revision + 1,
            )
            changed_fields["logo"] = {
                "old": current.logo.model_dump(mode="json") if current.logo is not None else None,
                "new": new_logo.model_dump(mode="json"),
            }
            value = current.model_copy(update={"logo": new_logo})
            self._apply(setting, value, actor_id)
            return await self._admin_site(setting, value)

        try:
            result = await self._audit("settings.site.logo.update", "system_setting", changed_fields, operation)
        except BaseException as exc:
            await self._compensate(prepared, staged, exc)
            raise
        await self._finalize(prepared)
        return result

    async def delete_site_logo(self, *, revision: int) -> AdminSiteSettingRead:
        actor_id = self._require_actor()
        prepared: PreparedMediaOperation | None = None
        changed_fields: dict[str, object] = {}

        async def operation() -> AdminSiteSettingRead:
            nonlocal prepared
            setting, current = await self._read("site", SiteSettingValue, for_update=True)
            self._check_revision(setting, revision)
            prepared = await self._media.prepare_delete(
                old_logo=current.logo,
                old_revision=setting.revision,
                new_revision=setting.revision + 1,
            )
            changed_fields["logo"] = {
                "old": current.logo.model_dump(mode="json") if current.logo is not None else None,
                "new": None,
                "repair_missing_media": current.logo is not None and not await self._media.validate_logo(current.logo),
            }
            value = current.model_copy(update={"logo": None})
            self._apply(setting, value, actor_id)
            return await self._admin_site(setting, value)

        try:
            result = await self._audit("settings.site.logo.delete", "system_setting", changed_fields, operation)
        except BaseException as exc:
            await self._compensate(prepared, None, exc)
            raise
        await self._finalize(prepared)
        return result

    async def _read(
        self,
        group: str,
        schema: type[SettingSchema],
        *,
        for_update: bool = False,
    ) -> tuple[SystemSetting, SettingSchema]:
        try:
            setting = await self._repository.get(group, for_update=for_update)
            if setting is None:
                raise AppException(status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="系统设置暂时不可用")
            return setting, schema.model_validate(setting.setting_value)
        except AppException:
            raise
        except (SQLAlchemyError, ValidationError, TypeError) as exc:
            logger.bind(setting_group=group).opt(exception=exc).error("failed to read system setting")
            raise AppException(
                status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="系统设置暂时不可用"
            ) from exc

    def _apply(
        self,
        setting: SystemSetting,
        value: SiteSettingValue | RegistrationSettingValue | AISettingValue | OpenAPISettingValue,
        actor_id: uuid.UUID,
    ) -> None:
        setting.setting_value = value.model_dump(mode="json")
        setting.revision += 1
        setting.updated_by_id = actor_id
        setting.updated_at = datetime.now(UTC)

    @staticmethod
    def _check_revision(setting: SystemSetting, revision: int) -> None:
        if setting.revision != revision:
            raise AppException(
                status_code=412,
                code=ErrorCode.SETTINGS_REVISION_MISMATCH,
                message="设置已被其他管理员修改，请重新加载",
            )

    async def _admin_summary(self, admin_id: uuid.UUID | None) -> AdminSummaryRead | None:
        summary = await self._repository.get_admin_summary(admin_id)
        return AdminSummaryRead(id=summary[0], display_name=summary[1]) if summary is not None else None

    async def _admin_site(self, setting: SystemSetting, value: SiteSettingValue) -> AdminSiteSettingRead:
        return AdminSiteSettingRead(
            name=value.name,
            author=value.legacy_author(),
            logo=(
                SiteLogoRead(
                    url=self._logo_url(value.logo, setting.revision),
                    mime_type=value.logo.mime_type,
                    file_size=value.logo.file_size,
                )
                if value.logo is not None
                else None
            ),
            title=value.title,
            keywords=value.keywords,
            description=value.description,
            revision=setting.revision,
            updated_at=setting.updated_at,
            updated_by=await self._admin_summary(setting.updated_by_id),
        )

    async def _admin_registration(
        self, setting: SystemSetting, value: RegistrationSettingValue
    ) -> AdminRegistrationSettingRead:
        return AdminRegistrationSettingRead(
            enabled=PUBLIC_REGISTRATION_ALLOWED and value.enabled,
            revision=setting.revision,
            updated_at=setting.updated_at,
            updated_by=await self._admin_summary(setting.updated_by_id),
        )

    @staticmethod
    def _style_preset_reads() -> list[AIStylePresetRead]:
        return [
            AIStylePresetRead(
                key=preset.key,
                label=preset.label,
                description=preset.description,
                prompt=preset.prompt,
            )
            for preset in AI_STYLE_PRESETS
        ]

    async def _admin_ai(self, setting: SystemSetting, value: AISettingValue) -> AdminAISettingRead:
        return AdminAISettingRead(
            enabled=value.enabled,
            base_url=value.base_url,
            api_key_configured=bool(value.api_key_ciphertext),
            api_key_hint=value.api_key_hint,
            encryption_ready=bool(self._settings.settings_encryption_key),
            image_model=value.image_model,
            image_size=value.image_size,
            image_quality=value.image_quality,
            crop_to_cover_ratio=value.crop_to_cover_ratio,
            content_max_chars=value.content_max_chars,
            style_preset=value.style_preset,
            custom_style_prompt=value.custom_style_prompt,
            prompt_template=value.prompt_template,
            default_prompt_template=DEFAULT_AI_COVER_PROMPT_TEMPLATE,
            style_presets=self._style_preset_reads(),
            revision=setting.revision,
            updated_at=setting.updated_at,
            updated_by=await self._admin_summary(setting.updated_by_id),
        )

    async def _admin_open_api(self, setting: SystemSetting, value: OpenAPISettingValue) -> AdminOpenAPISettingRead:
        return AdminOpenAPISettingRead(
            enabled=value.enabled,
            api_key_configured=bool(value.key_digest and value.owner_admin_id is not None),
            api_key_hint=value.key_hint,
            owner_admin=await self._admin_summary(value.owner_admin_id),
            allowed_image_hosts=value.allowed_image_hosts,
            rate_limit_per_minute=value.rate_limit_per_minute,
            revision=setting.revision,
            updated_at=setting.updated_at,
            updated_by=await self._admin_summary(setting.updated_by_id),
        )

    def _logo_url(self, logo: SiteLogoValue, revision: int) -> str:
        return f"{self._settings.settings_media_base_url}/{logo.path}?v={revision}"

    async def _require_valid_media(self, logo: SiteLogoValue | None) -> None:
        if logo is not None and not await self._media.validate_logo(logo):
            logger.bind(file_key=logo.path).critical("site logo metadata and storage are inconsistent")
            raise AppException(status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="站点媒体暂时不可用")

    async def _stage_logo(self, source: BinaryIO) -> StagedSiteLogo:
        try:
            return await self._media.stage_site_logo(source)
        except ValueError as exc:
            reason = str(exc)
            if reason == "file_too_large":
                raise AppException(
                    status_code=413, code=ErrorCode.ASSET_FILE_TOO_LARGE, message="站点 LOGO 不能超过 10 MB"
                ) from exc
            if reason == "animated_image_not_allowed":
                raise AppException(
                    status_code=422,
                    code=ErrorCode.SETTINGS_MEDIA_INVALID,
                    message="站点 LOGO 仅支持静态图片，不支持动图",
                ) from exc
            if reason == "image_resource_limit":
                raise AppException(
                    status_code=422,
                    code=ErrorCode.SETTINGS_MEDIA_INVALID,
                    message="站点 LOGO 像素尺寸超过安全处理上限",
                ) from exc
            if reason == "image_budget_exceeded":
                raise AppException(
                    status_code=422,
                    code=ErrorCode.SETTINGS_MEDIA_INVALID,
                    message="站点 LOGO 压缩后仍超过体积预算，请适当裁剪后重试",
                ) from exc
            raise AppException(
                status_code=422,
                code=ErrorCode.SETTINGS_MEDIA_INVALID,
                message="站点 LOGO 必须是有效的静态 PNG、JPEG 或 WebP 图片",
            ) from exc
        except OSError as exc:
            raise AppException(
                status_code=503, code=ErrorCode.ASSET_STORAGE_FAILED, message="站点媒体存储暂时不可用"
            ) from exc

    async def _audit(
        self,
        action: str,
        target_type: str,
        changed_fields: dict[str, object],
        operation: Callable[[], Awaitable[ResultSchema]],
    ) -> ResultSchema:
        return await AuditCoordinator(
            session=self._session,
            session_factory=self._session_factory,
            actor_id=self._require_actor(),
            metadata=self._metadata,
        ).execute(
            action=action,
            target_type=target_type,
            target_id=None,
            changed_fields=changed_fields,
            operation=operation,
        )

    def _require_actor(self) -> uuid.UUID:
        if self._actor_id is None:
            raise RuntimeError("an admin actor is required for system setting writes")
        return self._actor_id

    async def _compensate(
        self,
        prepared: PreparedMediaOperation | None,
        staged: StagedSiteLogo | None,
        original_exc: BaseException,
    ) -> None:
        try:
            if prepared is not None:
                await self._media.rollback(prepared)
            elif staged is not None:
                await self._media.discard(staged)
        except OSError as exc:
            logger.opt(exception=exc).critical("failed to compensate settings media operation")
            raise AppException(
                status_code=503, code=ErrorCode.ASSET_STORAGE_FAILED, message="站点媒体结果需要人工核查"
            ) from original_exc

    async def _finalize(self, prepared: PreparedMediaOperation | None) -> None:
        if prepared is None:
            return
        try:
            await self._media.finalize(prepared)
        except OSError as exc:
            logger.bind(operation_id=prepared.operation_id).opt(exception=exc).critical(
                "failed to purge committed settings media operation"
            )


async def recover_settings_media(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
) -> None:
    media = SettingsMediaStore(settings.settings_media_root)
    await media.ensure_layout()
    for manifest_path in await asyncio.to_thread(media.pending_manifests):
        try:
            operation = await asyncio.to_thread(media.load_manifest, manifest_path)
            async with session_factory() as session:
                setting = await SystemSettingRepository(session).get("site")
                if setting is None:
                    raise RuntimeError("site setting is missing during media recovery")
                current = SiteSettingValue.model_validate(setting.setting_value)
                current_logo = current.logo.model_dump(mode="json") if current.logo is not None else None
            if setting.revision == operation.new_revision and current_logo == operation.new_logo:
                if operation.new_logo is not None:
                    logo = SiteLogoValue.model_validate(operation.new_logo)
                    if not await media.validate_logo(logo):
                        raise RuntimeError("committed site logo is missing or invalid")
                await media.finalize(operation)
            elif setting.revision == operation.old_revision and current_logo == operation.old_logo:
                await media.rollback(operation)
            else:
                raise RuntimeError("settings media operation has an unknown database state")
        except Exception as exc:
            logger.bind(manifest=str(manifest_path)).opt(exception=exc).critical(
                "settings media recovery requires manual intervention"
            )
            raise RuntimeError("settings media recovery failed") from exc


__all__ = ["SystemSettingsService", "recover_settings_media"]
