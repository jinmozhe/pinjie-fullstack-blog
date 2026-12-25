"""外部开放接口的图片转存输入契约。"""

from pydantic import BaseModel, ConfigDict, Field, field_validator


class OpenAssetIngestInput(BaseModel):
    """通过后台白名单 HTTPS 图床地址拉取并转存文章图片的请求模型。"""

    model_config = ConfigDict(extra="forbid")

    url: str = Field(
        min_length=8,
        max_length=2000,
        description="允许拉取的自有 HTTPS 图床图片直链地址（域名须在后台开放接口白名单内）",
    )
    crop_to_cover_ratio: bool = Field(
        default=False,
        strict=True,
        description="是否按本站 2.35:1 文章封面比例自动居中裁切（仅静态 PNG、JPEG、WebP 支持，正文插图保持 false）",
    )

    @field_validator("url")
    @classmethod
    def nonblank_url(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("图片地址不能为空")
        return cleaned


__all__ = ["OpenAssetIngestInput"]
