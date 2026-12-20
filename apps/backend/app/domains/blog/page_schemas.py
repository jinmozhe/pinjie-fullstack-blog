import uuid
from datetime import datetime
from typing import Annotated

from pydantic import ConfigDict, Field, StringConstraints, field_validator

from app.core.pagination import PageResult

from .schemas import BlogInput, PostStatus, PostTarget, RevisionInput, Slug

RESERVED = set(
    "posts categories tags archives series search api static login register account "
    "sitemaps sitemap admin robots favicon assets".split()
)


class PagePreviewInput(BlogInput):
    html_content: str = Field(min_length=1, max_length=200000)
    show_title: bool = Field(default=False, strict=True)


class PagePreview(BlogInput):
    html: str
    headings: int
    summary: str


class PageCreate(PagePreviewInput):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    slug: Slug
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    keywords: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]] = Field(
        default_factory=list, max_length=20
    )
    status: PostStatus

    @field_validator("slug")
    @classmethod
    def valid_route(cls, value: str) -> str:
        if value in RESERVED:
            raise ValueError("该网址已由系统保留")
        return value

    @field_validator("keywords")
    @classmethod
    def normalize_keywords(cls, values: list[str]) -> list[str]:
        return list(dict.fromkeys(values))


class PageUpdate(PageCreate, RevisionInput):
    pass


class PageChange(BlogInput):
    targets: list[PostTarget] = Field(min_length=1, max_length=100)

    @field_validator("targets")
    @classmethod
    def distinct(cls, values: list[PostTarget]) -> list[PostTarget]:
        if len({v.id for v in values}) != len(values):
            raise ValueError("单页面不能重复")
        return values


class PageQuery(BlogInput):
    page: int = Field(default=1, ge=1, le=1000000)
    page_size: int = Field(default=20, ge=1, le=100)
    q: str = Field(default="", max_length=200)
    status: PostStatus | None = None
    deleted: bool = False


class PageEntry(BlogInput):
    model_config = ConfigDict(from_attributes=True)
    slug: str
    updated_at: datetime


class PageSummary(PageEntry):
    id: uuid.UUID
    title: str
    status: PostStatus
    revision: int
    created_at: datetime
    deleted_at: datetime | None


class PageRead(PageSummary):
    keywords: list[str]
    description: str
    show_title: bool
    html_content: str


PageList = PageResult[PageSummary]
PageDirectory = PageResult[PageEntry]


class PublicPage(PageEntry):
    title: str
    description: str
    keywords: list[str]
    show_title: bool
    rendered_html: str


class PageLocation(BlogInput):
    slug: str | None
