from __future__ import annotations

import re
import unicodedata
import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator, model_validator

from .ai_defaults import (
    DEFAULT_AI_CONTENT_MAX_CHARS,
    DEFAULT_AI_COVER_PROMPT_TEMPLATE,
    DEFAULT_AI_IMAGE_QUALITY,
    DEFAULT_AI_IMAGE_SIZE,
    DEFAULT_AI_STYLE_PRESET,
    AIImageQuality,
    AIStylePresetKey,
    normalize_ai_base_url,
    validate_ai_image_size,
)

_HOSTNAME_LABEL_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def normalize_open_api_image_hosts(values: list[str]) -> list[str]:
    """校验并规范化外部开放接口允许拉取的图床主机名列表。"""
    result: list[str] = []
    seen: set[str] = set()
    for raw in values:
        cleaned = raw.strip().lower().rstrip(".")
        if not cleaned:
            continue
        if "://" in cleaned or "/" in cleaned or "?" in cleaned or "#" in cleaned or ":" in cleaned:
            raise ValueError("图床白名单仅填写纯域名（如 img.example.com），请勿包含协议、端口或路径")
        if "*" in cleaned or len(cleaned) > 253:
            raise ValueError("图床域名不支持通配符且长度不得超过 253 个字符")
        labels = cleaned.split(".")
        if len(labels) < 2 or any(not _HOSTNAME_LABEL_PATTERN.fullmatch(label) for label in labels):
            raise ValueError(f"图床域名格式无效：{cleaned}")
        if cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    if len(result) > 50:
        raise ValueError("图床域名白名单最多配置 50 项")
    return result


def _trim(value: str) -> str:
    return unicodedata.normalize("NFC", value).strip()


TrimmedSiteName = Annotated[str, AfterValidator(_trim), Field(min_length=1, max_length=100)]
TrimmedSiteTitle = Annotated[str, AfterValidator(_trim), Field(min_length=1, max_length=150)]
TrimmedDescription = Annotated[str, AfterValidator(_trim), Field(max_length=500)]


class SiteAuthor(BaseModel):
    """仅供旧客户端读取署名，按 PR #18 迁移计划于 2027-01-03 删除。"""

    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, AfterValidator(_trim)] = Field(max_length=80, description="旧版署名，最多 80 字")
    bio: TrimmedDescription = Field(description="已停止提供，固定为空")
    expertise: Annotated[str, AfterValidator(_trim)] = Field(max_length=120, description="已停止提供，固定为空")
    use_site_logo: bool = Field(strict=True, description="旧版头像开关，固定关闭")


class SiteLogoValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str = Field(pattern=r"^site/logo\.(?:png|jpg|webp)$", description="配置媒体相对路径")
    mime_type: str = Field(pattern=r"^image/(?:png|jpeg|webp)$", description="服务端确认的图片 MIME")
    file_size: int = Field(gt=0, le=2 * 1024 * 1024, description="LOGO 文件大小，单位为字节")
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$", description="LOGO 文件 SHA-256 摘要")


class SiteSettingValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TrimmedSiteName
    logo: SiteLogoValue | None
    title: TrimmedSiteTitle
    keywords: list[str] = Field(max_length=20)
    description: TrimmedDescription
    byline: str | None = Field(
        default=None, max_length=80, description="迁移保留的署名，空串表示不公开，空值使用站点名"
    )

    @property
    def public_byline(self) -> str | None:
        return self.name if self.byline is None else (self.byline or None)

    def legacy_author(self) -> SiteAuthor:
        return SiteAuthor(name=(self.public_byline or "")[:80], bio="", expertise="", use_site_logo=False)

    @field_validator("keywords")
    @classmethod
    def normalize_keywords(cls, values: list[str]) -> list[str]:
        result: list[str] = []
        seen: set[str] = set()
        for value in values:
            normalized = _trim(value)
            if not normalized:
                continue
            if len(normalized) > 64:
                raise ValueError("keyword must contain at most 64 characters")
            if normalized not in seen:
                seen.add(normalized)
                result.append(normalized)
        if len(result) > 20:
            raise ValueError("keywords must contain at most 20 items")
        return result


class RegistrationSettingValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(strict=True, description="是否允许 Web 公开注册普通用户")


class AdminSummaryRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: uuid.UUID = Field(description="最后修改管理员唯一标识")
    display_name: str | None = Field(description="最后修改管理员显示名称")


class SiteLogoRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(description="带修订号缓存参数的站点 LOGO 公开路径")
    mime_type: str = Field(description="站点 LOGO 的真实 MIME 类型")
    file_size: int = Field(description="站点 LOGO 文件大小，单位为字节")


class AdminSiteSettingRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="Web 公共站点名称")
    logo: SiteLogoRead | None = Field(description="站点 LOGO 公开信息")
    title: str = Field(description="Web 默认页面标题")
    keywords: list[str] = Field(description="Web Metadata 关键词")
    description: str = Field(description="Web 默认站点描述")
    author: SiteAuthor = Field(deprecated=True, description="旧版只读署名，2027-01-03 删除")
    revision: int = Field(gt=0, description="当前设置修订号")
    updated_at: datetime = Field(description="最近更新时间")
    updated_by: AdminSummaryRead | None = Field(description="最后修改管理员摘要")


class SiteSettingPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: int = Field(gt=0, description="读取设置时获得的修订号")
    name: TrimmedSiteName | None = Field(default=None, description="Web 公共站点名称")
    title: TrimmedSiteTitle | None = Field(default=None, description="Web 默认页面标题")
    keywords: list[str] | None = Field(default=None, max_length=20, description="Web Metadata 关键词")
    description: TrimmedDescription | None = Field(default=None, description="Web 默认站点描述")
    author: SiteAuthor | None = Field(
        default=None, deprecated=True, description="仅允许旧版表单随其他字段原样回传，2027-01-03 删除"
    )

    @field_validator("keywords")
    @classmethod
    def normalize_optional_keywords(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return None
        return SiteSettingValue.normalize_keywords(values)

    @model_validator(mode="after")
    def require_update_field(self) -> SiteSettingPatchIn:
        if not self.model_dump(exclude={"revision", "author"}, exclude_none=True):
            raise ValueError("at least one setting field is required")
        return self


class RegistrationSettingPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: int = Field(gt=0, description="读取设置时获得的修订号")
    enabled: bool = Field(strict=True, description="是否允许 Web 公开注册普通用户")


class AdminRegistrationSettingRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(description="是否允许 Web 公开注册普通用户")
    revision: int = Field(gt=0, description="当前设置修订号")
    updated_at: datetime = Field(description="最近更新时间")
    updated_by: AdminSummaryRead | None = Field(description="最后修改管理员摘要")


class SiteProfileRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="Web 公共站点名称")
    logo_url: str | None = Field(description="站点 LOGO 公开路径，未配置时为空")
    title: str = Field(description="Web 默认页面标题")
    keywords: list[str] = Field(description="Web Metadata 关键词")
    description: str = Field(description="Web 默认站点描述")
    byline: str | None = Field(description="文章与 RSS 使用的署名，空值表示不公开")
    author: SiteAuthor | None = Field(deprecated=True, description="请读取 byline，旧版署名于 2027-01-03 删除")


class AIStylePresetRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: AIStylePresetKey = Field(description="风格预设唯一标识")
    label: str = Field(description="风格名称")
    description: str = Field(description="风格适用说明")
    prompt: str = Field(description="内置风格描述文案")


class AISettingValue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(default=False, strict=True, description="是否启用 AI 文章封面生成")
    base_url: str = Field(default="", max_length=500, description="第三方 OpenAI 兼容接口基础地址")
    api_key_ciphertext: str | None = Field(default=None, max_length=4096, description="加密保存的 API Key 密文")
    api_key_hint: str | None = Field(default=None, max_length=32, description="脱敏后的 API Key 尾号提示")
    image_model: str = Field(default="", max_length=120, description="默认使用的生图模型标识")
    image_size: str = Field(default=DEFAULT_AI_IMAGE_SIZE, max_length=32, description="默认生图尺寸")
    image_quality: AIImageQuality = Field(default=DEFAULT_AI_IMAGE_QUALITY, description="默认生图画质档位")
    crop_to_cover_ratio: bool = Field(
        default=True, strict=True, description="原图非 2.35:1 时是否自动居中裁切为标准封面比例"
    )
    content_max_chars: int = Field(
        default=DEFAULT_AI_CONTENT_MAX_CHARS,
        ge=200,
        le=6000,
        description="发送给生图模型前的文章正文截取字数上限",
    )
    style_preset: AIStylePresetKey = Field(default=DEFAULT_AI_STYLE_PRESET, description="默认封面视觉风格预设")
    custom_style_prompt: str = Field(default="", max_length=1000, description="自定义风格描述")
    prompt_template: str = Field(
        default=DEFAULT_AI_COVER_PROMPT_TEMPLATE,
        min_length=1,
        max_length=8000,
        description="封面生图主提示词模板",
    )

    @field_validator("base_url")
    @classmethod
    def check_base_url(cls, value: str) -> str:
        return normalize_ai_base_url(value)

    @field_validator("image_model")
    @classmethod
    def trim_image_model(cls, value: str) -> str:
        return _trim(value)

    @field_validator("image_size")
    @classmethod
    def check_image_size(cls, value: str) -> str:
        return validate_ai_image_size(value)

    @field_validator("custom_style_prompt")
    @classmethod
    def trim_custom_style_prompt(cls, value: str) -> str:
        return value.strip()

    @field_validator("prompt_template")
    @classmethod
    def check_prompt_template(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("提示词模板不能为空")
        return cleaned


class AdminAISettingRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(description="是否启用 AI 文章封面生成")
    base_url: str = Field(description="第三方 OpenAI 兼容接口基础地址")
    api_key_configured: bool = Field(description="是否已配置 API Key")
    api_key_hint: str | None = Field(description="脱敏后的 API Key 尾号提示")
    encryption_ready: bool = Field(description="后端密钥加密配置 SETTINGS_ENCRYPTION_KEY 是否已就绪")
    image_model: str = Field(description="默认使用的生图模型标识")
    image_size: str = Field(description="默认生图尺寸")
    image_quality: AIImageQuality = Field(description="默认生图画质档位")
    crop_to_cover_ratio: bool = Field(description="原图非 2.35:1 时是否自动居中裁切为标准封面比例")
    content_max_chars: int = Field(description="文章正文清洗后的截取字数上限")
    style_preset: AIStylePresetKey = Field(description="默认封面视觉风格预设")
    custom_style_prompt: str = Field(description="自定义风格描述")
    prompt_template: str = Field(description="封面生图主提示词模板")
    default_prompt_template: str = Field(description="系统内置默认封面生图主提示词模板")
    style_presets: list[AIStylePresetRead] = Field(description="内置视觉风格预设清单")
    revision: int = Field(gt=0, description="当前设置修订号")
    updated_at: datetime = Field(description="最近更新时间")
    updated_by: AdminSummaryRead | None = Field(description="最后修改管理员摘要")


class AISettingPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: int = Field(gt=0, description="读取设置时获得的修订号")
    enabled: bool | None = Field(default=None, strict=True, description="是否启用 AI 文章封面生成")
    base_url: str | None = Field(default=None, max_length=500, description="第三方 OpenAI 兼容接口基础地址")
    api_key: str | None = Field(default=None, max_length=512, description="新的第三方 API Key，不传或为空时不修改")
    clear_api_key: bool | None = Field(default=None, strict=True, description="是否清除已保存的 API Key")
    image_model: str | None = Field(default=None, max_length=120, description="默认使用的生图模型标识")
    image_size: str | None = Field(default=None, max_length=32, description="默认生图尺寸")
    image_quality: AIImageQuality | None = Field(default=None, description="默认生图画质档位")
    crop_to_cover_ratio: bool | None = Field(
        default=None, strict=True, description="原图非 2.35:1 时是否自动居中裁切为标准封面比例"
    )
    content_max_chars: int | None = Field(default=None, ge=200, le=6000, description="正文截取字数上限")
    style_preset: AIStylePresetKey | None = Field(default=None, description="默认封面视觉风格预设")
    custom_style_prompt: str | None = Field(default=None, max_length=1000, description="自定义风格描述")
    prompt_template: str | None = Field(default=None, max_length=8000, description="封面生图主提示词模板")

    @field_validator("base_url")
    @classmethod
    def check_optional_base_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return normalize_ai_base_url(value)

    @field_validator("api_key")
    @classmethod
    def trim_optional_api_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("image_model")
    @classmethod
    def trim_optional_image_model(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _trim(value)

    @field_validator("image_size")
    @classmethod
    def check_optional_image_size(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_ai_image_size(value)

    @field_validator("custom_style_prompt")
    @classmethod
    def trim_optional_custom_style(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip()

    @field_validator("prompt_template")
    @classmethod
    def check_optional_prompt_template(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("提示词模板不能为空")
        return cleaned

    @model_validator(mode="after")
    def validate_patch(self) -> AISettingPatchIn:
        if not self.model_dump(exclude={"revision", "clear_api_key"}, exclude_none=True) and not self.clear_api_key:
            raise ValueError("at least one setting field is required")
        if self.clear_api_key and self.api_key is not None:
            raise ValueError("cannot set api_key and clear_api_key at the same time")
        return self


class AIModelsProbeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base_url: str | None = Field(default=None, max_length=500, description="可选临时测试地址，不传则使用已保存地址")
    api_key: str | None = Field(default=None, max_length=512, description="可选临时测试密钥，不传则使用已保存密钥")

    @field_validator("base_url")
    @classmethod
    def check_probe_base_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = normalize_ai_base_url(value)
        return cleaned or None

    @field_validator("api_key")
    @classmethod
    def trim_probe_api_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class AIModelItemRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(description="模型唯一标识")
    owned_by: str | None = Field(default=None, description="上游返回的模型归属方")
    is_image_candidate: bool = Field(description="是否命中常见生图模型命名特征")


class AIModelsProbeResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base_url: str = Field(description="本次实际探测的上游接口地址")
    models: list[AIModelItemRead] = Field(description="按生图候选优先排序的可用模型列表")


class BlogCoverAIOptionsRead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(description="后台是否已开启 AI 封面生成")
    configured: bool = Field(description="后台 AI 接口地址、密钥、加密配置与生图模型是否均已就绪")
    image_model: str = Field(description="当前生效的生图模型标识")
    image_size: str = Field(description="当前默认生图尺寸")
    image_quality: AIImageQuality = Field(description="当前默认生图画质档位")
    crop_to_cover_ratio: bool = Field(description="当前默认是否自动居中裁切为 2.35:1")
    content_max_chars: int = Field(description="正文清洗截取字数上限")
    style_preset: AIStylePresetKey = Field(description="当前默认视觉风格预设")
    custom_style_prompt: str = Field(description="当前保存的自定义风格描述")
    prompt_template: str = Field(description="当前生效的封面生图主提示词模板")
    style_presets: list[AIStylePresetRead] = Field(description="内置视觉风格预设清单")


class OpenAPISettingValue(BaseModel):
    """系统设置表中保存的外部开放接口配置结构。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(default=False, strict=True, description="是否启用外部内容开放接口")
    key_digest: str | None = Field(
        default=None,
        pattern=r"^[0-9a-f]{64}$",
        description="开放接口密钥的域分离 HMAC-SHA256 摘要，不保存明文",
    )
    key_hint: str | None = Field(default=None, max_length=32, description="脱敏后的开放密钥尾号提示")
    owner_admin_id: uuid.UUID | None = Field(default=None, description="当前有效密钥关联的签发管理员标识")
    allowed_image_hosts: list[str] = Field(
        default_factory=list,
        max_length=50,
        description="允许通过 ingest-url 拉取转存的 HTTPS 图床域名白名单",
    )
    rate_limit_per_minute: int = Field(
        default=120,
        ge=10,
        le=6000,
        description="开放接口每分钟允许的最大请求次数",
    )

    @field_validator("allowed_image_hosts")
    @classmethod
    def check_allowed_hosts(cls, values: list[str]) -> list[str]:
        return normalize_open_api_image_hosts(values)


class AdminOpenAPISettingRead(BaseModel):
    """管理端读取外部开放接口配置的脱敏响应模型。"""

    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(description="是否启用外部内容开放接口")
    api_key_configured: bool = Field(description="是否已生成开放接口密钥")
    api_key_hint: str | None = Field(description="脱敏后的开放密钥尾号提示")
    owner_admin: AdminSummaryRead | None = Field(description="当前有效密钥关联的签发管理员摘要")
    allowed_image_hosts: list[str] = Field(description="允许拉取转存的 HTTPS 图床域名白名单")
    rate_limit_per_minute: int = Field(description="开放接口每分钟允许的最大请求次数")
    revision: int = Field(gt=0, description="当前设置修订号")
    updated_at: datetime = Field(description="最近更新时间")
    updated_by: AdminSummaryRead | None = Field(description="最后修改管理员摘要")


class OpenAPISettingPatchIn(BaseModel):
    """管理端修改外部开放接口开关、域名白名单、限流或清除密钥的请求模型。"""

    model_config = ConfigDict(extra="forbid")

    revision: int = Field(gt=0, description="读取设置时获得的修订号")
    enabled: bool | None = Field(default=None, strict=True, description="是否启用外部内容开放接口")
    allowed_image_hosts: list[str] | None = Field(
        default=None,
        max_length=50,
        description="允许拉取转存的 HTTPS 图床域名白名单",
    )
    rate_limit_per_minute: int | None = Field(
        default=None,
        ge=10,
        le=6000,
        description="开放接口每分钟允许的最大请求次数",
    )
    clear_api_key: bool | None = Field(default=None, strict=True, description="是否清除已生成的开放接口密钥")

    @field_validator("allowed_image_hosts")
    @classmethod
    def check_optional_allowed_hosts(cls, values: list[str] | None) -> list[str] | None:
        if values is None:
            return None
        return normalize_open_api_image_hosts(values)

    @model_validator(mode="after")
    def validate_open_api_patch(self) -> OpenAPISettingPatchIn:
        if not self.model_dump(exclude={"revision", "clear_api_key"}, exclude_none=True) and not self.clear_api_key:
            raise ValueError("至少需要提交一项开放接口配置变更")
        if self.clear_api_key and self.enabled is True:
            raise ValueError("清除密钥的同时不能启用开放接口")
        return self


class OpenAPIKeyRotateIn(BaseModel):
    """管理端生成或重置开放接口密钥的请求模型。"""

    model_config = ConfigDict(extra="forbid")

    revision: int = Field(gt=0, description="读取设置时获得的修订号")


class OpenAPIKeyRotateResult(BaseModel):
    """生成或重置开放接口密钥的单次明文返回模型。"""

    model_config = ConfigDict(extra="forbid")

    api_key: str = Field(description="新生成的开放接口明文密钥，仅在本次响应返回一次，请立即复制保存")
    setting: AdminOpenAPISettingRead = Field(description="密钥更新后的开放接口设置状态")


__all__ = [
    "AIModelItemRead",
    "AIModelsProbeIn",
    "AIModelsProbeResult",
    "AISettingPatchIn",
    "AISettingValue",
    "AIStylePresetRead",
    "AdminAISettingRead",
    "AdminOpenAPISettingRead",
    "AdminRegistrationSettingRead",
    "AdminSiteSettingRead",
    "AdminSummaryRead",
    "BlogCoverAIOptionsRead",
    "OpenAPIKeyRotateIn",
    "OpenAPIKeyRotateResult",
    "OpenAPISettingPatchIn",
    "OpenAPISettingValue",
    "RegistrationSettingPatchIn",
    "RegistrationSettingValue",
    "SiteAuthor",
    "SiteLogoRead",
    "SiteLogoValue",
    "SiteProfileRead",
    "SiteSettingPatchIn",
    "SiteSettingValue",
    "normalize_open_api_image_hosts",
]
