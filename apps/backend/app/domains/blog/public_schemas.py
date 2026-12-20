from datetime import datetime

from pydantic import Field, field_validator

from app.core.pagination import PageResult

from .schemas import ArticleSearch, BlogInput, CategoryColorTheme, PostType, SearchSettings, Slug


class PublicPostNeighbor(BlogInput):
    title: str
    slug: str


class PublicTopic(SearchSettings):
    introduction: str = ""
    series: bool = False
    selections: list[PublicPostNeighbor] = Field(default_factory=list)


class PublicTaxonomy(BlogInput):
    name: str
    slug: str
    color_theme: CategoryColorTheme | None = Field(default=None, description="分类预设配色主题标识")
    sort_order: int = Field(default=0, description="排序值，数字越小越靠前")
    is_featured: bool | None = Field(default=None, description="是否推荐到首页展示，仅标签返回布尔值")


class PublicTaxonomyCount(PublicTaxonomy):
    post_count: int = Field(ge=0)
    seo: PublicTopic = Field(default_factory=PublicTopic)


class PublicPostSummary(BlogInput):
    indexable: bool = True
    title: str
    slug: str
    summary: str
    post_type: PostType = PostType.NORMAL
    category: PublicTaxonomy | None
    tags: list[PublicTaxonomy]
    cover_url: str | None
    cover_thumb_url: str | None = None
    published_at: datetime
    updated_at: datetime


class SeriesNavigation(BlogInput):
    name: str
    slug: str
    chapters: list[PublicPostNeighbor]


class PublicPostRead(PublicPostSummary):
    seo: ArticleSearch = Field(default_factory=ArticleSearch)
    series: list[SeriesNavigation] = Field(default_factory=list)
    html: str = Field(description="与后台预览共用安全规则生成的正文 HTML")
    prev_post: PublicPostNeighbor | None = Field(
        default=None,
        description="同分类内（无分类时回退全站）发布时间紧邻更新的一篇公开文章",
    )
    next_post: PublicPostNeighbor | None = Field(
        default=None,
        description="同分类内（无分类时回退全站）发布时间紧邻更早的一篇公开文章",
    )
    related_posts: list[PublicPostSummary] = Field(
        default_factory=list,
        description="按共同标签优先、同分类补齐、全站最新兜底且优先排除相邻文章计算的相关阅读列表（至多 3 篇）",
    )
    sidebar_posts: list[PublicPostNeighbor] = Field(
        default_factory=list,
        description="文章详情页右侧目录下方展示的同类文章（至多 6 篇，严格排除当前文、上下篇与相关阅读，同分类优先且按当前文章固定哈希稳定排序）",
    )


class PublicPostQuery(BlogInput):
    page: int = Field(default=1, ge=1, le=1000000)
    page_size: int = Field(default=12, ge=1, le=100)
    q: str = Field(default="", max_length=100, description="标题和摘要的字面包含查询，不检索正文")
    category: Slug | None = None
    tag: Slug | None = None

    @field_validator("q")
    @classmethod
    def trim_query(cls, value: str) -> str:
        return value.strip()


class PublicHomeQuery(BlogInput):
    """公开首页聚合查询参数，默认固定读取 9 条普通类型的最新文章。"""

    page: int = Field(default=1, ge=1, le=1000000)
    page_size: int = Field(default=9, ge=1, le=100)


PublicPostPage = PageResult[PublicPostSummary]
PublicTaxonomyPage = PageResult[PublicTaxonomyCount]


class PublicHomePage(BlogInput):
    """公开首页聚合响应：最新 1 篇置顶、最新至多 2 篇推荐与普通最新文章分页。"""

    pinned: PublicPostSummary | None = None
    recommended: list[PublicPostSummary] = Field(default_factory=list)
    latest: PublicPostPage
