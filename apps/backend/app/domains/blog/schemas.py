import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_validator, model_validator

from app.core.identifiers import new_uuid7
from app.core.pagination import PageResult
from app.domains.assets.schemas import AssetRead
from app.domains.settings.ai_defaults import AIStylePresetKey, validate_ai_image_size

Slug = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]
TaxonomySortOrder = Annotated[int, Field(ge=-9999, le=9999, strict=True)]


class PostStatus(StrEnum):
    PUBLIC = "public"
    HIDDEN = "hidden"


class PostType(StrEnum):
    """文章展示类型：普通、置顶、推荐。"""

    NORMAL = "normal"
    PINNED = "pinned"
    RECOMMENDED = "recommended"


class TaxonomyKind(StrEnum):
    CATEGORIES = "categories"
    TAGS = "tags"


class CategoryColorTheme(StrEnum):
    """近墨者 6 套预设分类配色主题标识。"""

    INK_BLUE = "ink_blue"
    TERRACOTTA = "terracotta"
    JADE_TEAL = "jade_teal"
    AMBER_OCHRE = "amber_ochre"
    MOSS_OLIVE = "moss_olive"
    ROSE_CLAY = "rose_clay"


class BlogInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchSettings(BlogInput):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    title: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=500)
    index_mode: Literal["auto", "index", "noindex"] = "auto"
    share_image: str = Field(default="", max_length=500, pattern=r"^(?:/static/uploads/article/[a-zA-Z0-9._/-]+)?$")


class Citation(BlogInput):
    label: str = Field(min_length=1, max_length=200, pattern=r"\S")
    url: HttpUrl

    @field_validator("url")
    @classmethod
    def public_reference(cls, url: HttpUrl) -> HttpUrl:
        if url.username or url.password:
            raise ValueError("参考链接不能包含凭据")
        return url


class ArticleSearch(SearchSettings):
    takeaway: str = Field(default="", max_length=2000)
    references: list[Citation] = Field(default_factory=list, max_length=30)
    cover_alt: str = Field(default="", max_length=300)


class TopicSearch(SearchSettings):
    introduction: str = Field(default="", max_length=3000)
    series: bool = False
    selections: list[Slug] = Field(default_factory=list, max_length=100)

    @field_validator("selections")
    @classmethod
    def unique_selections(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("选文不能重复")
        return value


class TaxonomyCreate(BlogInput):
    seo: TopicSearch = Field(default_factory=TopicSearch)
    name: str = Field(min_length=1, max_length=80)
    slug: Slug
    color_theme: CategoryColorTheme | None = Field(
        default=None,
        description="分类预设配色主题标识（仅分类支持，标签须为空）",
    )
    sort_order: TaxonomySortOrder = Field(
        default=0,
        description="排序值，数字越小越靠前，范围 -9999 至 9999",
    )
    is_featured: bool | None = Field(
        default=None,
        strict=True,
        description="是否推荐到公开站首页展示（仅标签支持，分类须为空）",
    )

    @field_validator("name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("名称不能为空")
        return value.strip()


class TaxonomyUpdate(TaxonomyCreate):
    revision: int = Field(gt=0)


class TaxonomyRead(TaxonomyUpdate):
    model_config = ConfigDict(from_attributes=True, extra="forbid")
    id: uuid.UUID
    created_at: datetime
    updated_at: datetime


TaxonomyPage = PageResult[TaxonomyRead]


class PostContent(BlogInput):
    seo: ArticleSearch = Field(default_factory=ArticleSearch)
    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=500)
    markdown: str = Field(min_length=1, max_length=200000)
    category_id: uuid.UUID | None = None
    tag_ids: list[uuid.UUID] = Field(default_factory=list, max_length=20)
    cover_asset_id: uuid.UUID | None = None
    post_type: PostType = PostType.NORMAL

    @field_validator("title", "markdown")
    @classmethod
    def nonblank_content(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("标题和正文不能为空")
        return value

    @field_validator("tag_ids")
    @classmethod
    def unique_tags(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(value) != len(set(value)):
            raise ValueError("标签不能重复")
        return value


class PostCreate(PostContent):
    slug: Slug


class PostUpdate(PostContent):
    revision: int = Field(gt=0)


class PostSummary(BlogInput):
    id: uuid.UUID
    title: str
    slug: str
    summary: str
    status: PostStatus
    post_type: PostType = PostType.NORMAL
    category: TaxonomyRead | None
    tags: list[TaxonomyRead]
    cover_asset_id: uuid.UUID | None
    cover_url: str | None
    published_at: datetime
    updated_at: datetime
    deleted_at: datetime | None
    revision: int


class PostRead(PostSummary):
    markdown: str
    seo: ArticleSearch = Field(default_factory=ArticleSearch)
    content_updated_at: datetime | None = None


PostPage = PageResult[PostSummary]


class PostListQuery(BlogInput):
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)
    status: PostStatus | None = None
    post_type: PostType | None = None
    deleted: bool = False
    category_id: uuid.UUID | None = None
    tag_id: uuid.UUID | None = None
    published_from: date | None = None
    published_to: date | None = None

    @model_validator(mode="after")
    def valid_date_range(self) -> Self:
        if self.published_from and self.published_to and self.published_from > self.published_to:
            raise ValueError("开始日期不得晚于结束日期")
        if self.published_to == date.max:
            raise ValueError("结束日期超出支持范围")
        return self


class RevisionInput(BlogInput):
    revision: int = Field(gt=0)


class PostStatusUpdate(RevisionInput):
    status: PostStatus


class PostTypeUpdate(RevisionInput):
    post_type: PostType


class TaxonomySortUpdate(RevisionInput):
    """快捷更新分类或标签排序值。"""

    sort_order: TaxonomySortOrder = Field(description="排序值，数字越小越靠前，范围 -9999 至 9999")


class TagFeaturedUpdate(RevisionInput):
    """快捷切换标签首页推荐状态。"""

    is_featured: bool = Field(strict=True, description="是否推荐到公开站首页展示")


class PostTarget(RevisionInput):
    id: uuid.UUID


class PostBatch(BlogInput):
    targets: list[PostTarget] = Field(min_length=1, max_length=100)

    @field_validator("targets")
    @classmethod
    def unique_targets(cls, value: list[PostTarget]) -> list[PostTarget]:
        if len(value) != len({target.id for target in value}):
            raise ValueError("文章不能重复")
        return value


class TaxonomyTargets(BlogInput):
    target_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)

    @field_validator("target_ids")
    @classmethod
    def unique_targets(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        if len(value) != len(set(value)):
            raise ValueError("删除目标不能重复")
        return value


class TaxonomyDelete(TaxonomyTargets):
    confirmation: str = Field(pattern=r"^[0-9a-f]{64}$", description="删除影响预览的摘要，目标或关联变化时拒绝执行")


class TaxonomyImpact(BlogInput):
    targets: list[TaxonomyRead]
    affected_posts: int
    confirmation: str


class BlogBatchResult(BlogInput):
    completed_count: int
    target_ids: list[uuid.UUID]


class MarkdownPreviewInput(BlogInput):
    markdown: str = Field(max_length=200000)
    title: str = Field(default="", max_length=200)
    post_id: uuid.UUID | None = None


class MarkdownPreview(BlogInput):
    html: str
    summary: str = ""
    warnings: list[str] = Field(default_factory=list)


class PostSlugSuggestInput(BlogInput):
    title: str = Field(min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def nonblank_title(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("标题不能为空")
        return stripped


class TaxonomySlugSuggestInput(BlogInput):
    name: str = Field(min_length=1, max_length=80)
    exclude_id: uuid.UUID | None = None

    @field_validator("name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("名称不能为空")
        return stripped


class SlugSuggestion(BlogInput):
    slug: Slug
    deduplicated: bool


class CoverGenerateInput(BlogInput):
    operation_id: uuid.UUID = Field(default_factory=new_uuid7, description="每次生成前分配，重复提交同一编号不会再生图")
    title: str = Field(min_length=1, max_length=200, description="文章标题")
    summary: str = Field(default="", max_length=500, description="文章摘要")
    markdown: str = Field(default="", max_length=200000, description="文章 Markdown 正文")
    category_id: uuid.UUID | None = Field(default=None, description="文章所选分类 ID")
    category_name: str | None = Field(default=None, max_length=80, description="可选分类名称，未传分类 ID 时作为补充")
    style_preset: AIStylePresetKey | None = Field(default=None, description="可选单篇覆盖视觉风格预设")
    custom_style_prompt: str | None = Field(default=None, max_length=1000, description="可选单篇覆盖自定义风格描述")
    extra_instruction: str | None = Field(default=None, max_length=500, description="可选单次额外画面补充要求")
    prompt_override: str | None = Field(default=None, max_length=12000, description="可选直接覆盖的完整提示词")
    image_size: str | None = Field(default=None, max_length=32, description="可选单次覆盖生图尺寸")
    crop_to_cover_ratio: bool | None = Field(default=None, strict=True, description="可选单次覆盖 2.35:1 居中裁切开关")

    @field_validator("title")
    @classmethod
    def nonblank_cover_title(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("文章标题不能为空")
        return stripped

    @field_validator("image_size")
    @classmethod
    def check_cover_image_size(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_ai_image_size(value)

    @field_validator("category_name", "custom_style_prompt", "extra_instruction", "prompt_override")
    @classmethod
    def trim_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


GenerationState = Literal["pending", "unknown", "succeeded", "removed"]


class CoverGenerationStatus(BlogInput):
    operation_id: uuid.UUID
    state: GenerationState
    asset: AssetRead | None
    model: str
    size: str
    cropped: bool | None


class CoverGenerateResult(BlogInput):
    operation_id: uuid.UUID
    asset: AssetRead = Field(description="生成并落盘后的本站 article 场景资产")
    model: str = Field(description="本次实际调用的生图模型标识")
    size: str = Field(description="本次请求上游使用的尺寸参数")
    cropped: bool = Field(description="本次是否在入库前执行了 2.35:1 居中裁切")
    prompt_used: str = Field(description="本次实际发送给生图模型的完整提示词")
