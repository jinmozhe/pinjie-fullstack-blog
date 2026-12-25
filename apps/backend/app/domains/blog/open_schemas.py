"""面向外部内容创建中心的文章、分类与标签开放接口输入契约。"""

from pydantic import Field, field_validator

from .schemas import (
    BlogInput,
    CategoryColorTheme,
    PostContent,
    PostListQuery,
    PostStatus,
    Slug,
    TaxonomySortOrder,
)


class OpenPostListQuery(PostListQuery):
    """开放接口文章列表查询参数，支持按 slug 精确反查文章标识。"""

    slug: Slug | None = Field(default=None, description="按文章唯一网址标识精确筛选")


class OpenPostCreate(PostContent):
    """开放接口创建文章请求：支持留空自动生成 slug，并允许指定初始公开或隐藏状态。"""

    slug: Slug | None = Field(default=None, description="可选文章网址标识，留空时由服务端按标题自动提炼并查重生成")
    status: PostStatus = Field(default=PostStatus.PUBLIC, description="文章初始公开状态：public 公开或 hidden 隐藏")


class OpenPostUpdate(PostContent):
    """开放接口权威覆盖更新文章请求：免传修订号，由服务端在写锁内直接覆盖并自增 revision。"""

    status: PostStatus | None = Field(
        default=None,
        description="可选同步切换文章公开或隐藏状态，不传则保持当前公开状态",
    )


class OpenPostStatusUpdate(BlogInput):
    """开放接口权威切换文章公开状态请求。"""

    status: PostStatus = Field(description="目标公开状态：public 公开或 hidden 隐藏")


class OpenPostRestoreInput(BlogInput):
    """开放接口从回收站恢复文章的可选状态参数。"""

    status: PostStatus = Field(
        default=PostStatus.HIDDEN,
        description="恢复后的文章状态，默认保持 hidden，也可显式传 public 直接恢复为公开",
    )


class OpenTaxonomyWrite(BlogInput):
    """开放接口创建或权威覆盖分类与标签的统一输入契约。"""

    name: str = Field(min_length=1, max_length=80, description="分类或标签名称")
    slug: Slug | None = Field(
        default=None,
        description="可选网址标识；新建留空时自动提炼生成，更新留空时保持现有网址标识不变",
    )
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
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("名称不能为空")
        return cleaned


class OpenTagsEnsureInput(BlogInput):
    """按标签名称列表批量匹配现有标签或自动补齐缺失标签的请求模型。"""

    names: list[str] = Field(
        min_length=1,
        max_length=20,
        description="需要对齐的标签名称列表（1 至 20 项，自动去除首尾空白并按首次出现顺序去重）",
    )

    @field_validator("names")
    @classmethod
    def normalize_names(cls, values: list[str]) -> list[str]:
        result: list[str] = []
        seen: set[str] = set()
        for raw in values:
            cleaned = raw.strip()
            if not cleaned:
                raise ValueError("标签名称不能为空")
            if len(cleaned) > 80:
                raise ValueError("单个标签名称最多 80 个字符")
            if cleaned not in seen:
                seen.add(cleaned)
                result.append(cleaned)
        return result


__all__ = [
    "OpenPostCreate",
    "OpenPostListQuery",
    "OpenPostRestoreInput",
    "OpenPostStatusUpdate",
    "OpenPostUpdate",
    "OpenTagsEnsureInput",
    "OpenTaxonomyWrite",
]
