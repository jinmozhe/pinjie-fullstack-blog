import asyncio
import uuid
from collections.abc import Awaitable, Callable
from typing import TypeVar

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.db.models import Category, Post, Tag
from app.db.repositories.asset import AssetRepository
from app.db.repositories.blog import BlogRepository, TaxonomyModel, TaxonomyName
from app.db.repositories.pages import PageRepository
from app.db.repositories.public_blog import PublicBlogRepository
from app.domains.blog.page_schemas import PageDirectory, PageEntry, PageLocation, PublicPage
from app.domains.blog.public_schemas import (
    PublicHomePage,
    PublicHomeQuery,
    PublicPostNeighbor,
    PublicPostPage,
    PublicPostQuery,
    PublicPostRead,
    PublicPostSummary,
    PublicTaxonomy,
    PublicTaxonomyCount,
    PublicTaxonomyPage,
    PublicTopic,
    SeriesNavigation,
)
from app.domains.blog.rules import render_markdown
from app.domains.blog.schemas import ArticleSearch, CategoryColorTheme, PostType, TopicSearch

T = TypeVar("T")


def _taxonomy_color_theme(row: TaxonomyModel) -> CategoryColorTheme | None:
    """仅分类返回预设配色主题标识，标签恒返回空。"""
    if isinstance(row, Category) and row.color_theme:
        return CategoryColorTheme(row.color_theme)
    return None


def _taxonomy_is_featured(row: TaxonomyModel) -> bool | None:
    """仅标签返回首页推荐标记，分类恒返回空。"""
    if isinstance(row, Tag):
        return row.is_featured
    return None


class PublicBlogService:
    def __init__(self, *, session: AsyncSession, settings: Settings) -> None:
        self._repository = PublicBlogRepository(session)
        self._pages = PageRepository(session)
        self._content = BlogRepository(session)
        self._assets = AssetRepository(session)
        self._settings = settings

    async def _database(self, operation: Callable[[], Awaitable[T]]) -> T:
        try:
            return await operation()
        except SQLAlchemyError as exc:
            raise AppException(
                status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="文章服务暂时不可用，请稍后重试"
            ) from exc

    async def page_location(self, slug: str | None) -> PageLocation:
        return PageLocation(slug=await self._database(lambda: self._pages.location(slug)))

    async def taxonomy_location(self, kind: TaxonomyName, slug: str, series: bool) -> PageLocation:
        current = await self._database(lambda: self._repository.old_address(kind, slug))
        if current:
            rows, _ = await self._database(
                lambda: self._repository.taxonomy(
                    kind, slug=current, page=1, page_size=1, include_empty=kind == "categories"
                )
            )
            if not rows:
                return PageLocation(slug=None)
            if series and not (await self._database(lambda: self._topics(kind, rows)))[0].seo.series:
                return PageLocation(slug=None)
        return PageLocation(slug=current)

    async def _topics(
        self, kind: TaxonomyName, rows: list[tuple[TaxonomyModel, int]], *, directory: bool = False
    ) -> list[PublicTaxonomyCount]:
        settings = {row.id: TopicSearch.model_validate(row.seo) for row, _ in rows}
        titles = await self._repository.selected_titles(
            kind, {key: item.selections for key, item in settings.items() if item.series or not directory}
        )
        result = []
        for row, count in rows:
            seo = settings[row.id]
            selected = [
                PublicPostNeighbor(slug=slug, title=titles[row.id, slug])
                for slug in seo.selections
                if (row.id, slug) in titles
            ]
            # 目录只需要索引策略和专题可见性，绝不透出后台原始选文清单。
            public = PublicTopic(index_mode=seo.index_mode, series=seo.series and bool(selected))
            if not directory:
                public = PublicTopic(
                    **seo.model_dump(exclude={"selections", "series"}), series=public.series, selections=selected
                )
            result.append(
                PublicTaxonomyCount(
                    name=row.name,
                    slug=row.slug,
                    color_theme=_taxonomy_color_theme(row),
                    sort_order=row.sort_order,
                    is_featured=_taxonomy_is_featured(row),
                    post_count=count,
                    seo=public,
                )
            )
        return result

    async def page_directory(self, page: int) -> PageDirectory:
        rows, total = await self._database(lambda: self._pages.list_pages(page=page, page_size=100, status="public"))
        return PageDirectory.create(
            items=[PageEntry.model_validate(row) for row in rows], total=total, page=page, page_size=100
        )

    async def public_page(self, slug: str) -> PublicPage:
        row = await self._database(lambda: self._pages.public_page(slug))
        if row is None:
            raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="页面不存在")
        return PublicPage.model_validate(row).model_copy(
            update={"description": row.description or row.generated_summary or row.title}
        )

    async def _present(
        self, posts: list[Post], *, tags: dict[uuid.UUID, list[Tag]] | None = None
    ) -> list[PublicPostSummary]:
        if not posts:
            return []
        categories = await self._content.taxonomy("categories", list({p.category_id for p in posts if p.category_id}))
        category_map = {
            row.id: PublicTaxonomy(
                name=row.name,
                slug=row.slug,
                color_theme=_taxonomy_color_theme(row),
                sort_order=row.sort_order,
                is_featured=None,
            )
            for row in categories
        }
        if tags is None:
            tags = await self._content.tags_for_posts([p.id for p in posts])
        covers = await self._assets.get_many(list({p.cover_asset_id for p in posts if p.cover_asset_id}))
        cover_map = {row.id: (row.url, row.thumb_url) for row in covers}
        return [
            PublicPostSummary(
                indexable=post.seo.get("index_mode") != "noindex",
                title=post.title,
                slug=post.slug,
                summary=post.summary.strip() or post.generated_summary or post.title,
                post_type=PostType(post.post_type),
                category=category_map.get(post.category_id) if post.category_id else None,
                tags=[
                    PublicTaxonomy(
                        name=tag.name,
                        slug=tag.slug,
                        sort_order=tag.sort_order,
                        is_featured=tag.is_featured,
                    )
                    for tag in tags.get(post.id, [])
                ],
                cover_url=cover_map[post.cover_asset_id][0]
                if post.cover_asset_id and post.cover_asset_id in cover_map
                else None,
                cover_thumb_url=cover_map[post.cover_asset_id][1]
                if post.cover_asset_id and post.cover_asset_id in cover_map
                else None,
                published_at=post.published_at,
                updated_at=post.content_updated_at,
            )
            for post in posts
        ]

    async def list_posts(self, query: PublicPostQuery) -> PublicPostPage:
        async def operation() -> PublicPostPage:
            posts, total = await self._repository.list_posts(
                page=query.page, page_size=query.page_size, q=query.q, category=query.category, tag=query.tag
            )
            return PublicPostPage.create(
                items=await self._present(posts), total=total, page=query.page, page_size=query.page_size
            )

        return await self._database(operation)

    async def home(self, query: PublicHomeQuery) -> PublicHomePage:
        """读取公开首页置顶大图、最新 2 篇推荐及普通类型最新文章分页。"""

        async def operation() -> PublicHomePage:
            pinned, recommended, latest, total = await self._repository.home_posts(
                page=query.page, page_size=query.page_size
            )
            combined: list[Post] = []
            if pinned is not None:
                combined.append(pinned)
            combined.extend(recommended)
            combined.extend(latest)
            presented = await self._present(combined)
            cursor = 0
            pinned_summary = presented[0] if pinned is not None else None
            if pinned is not None:
                cursor = 1
            recommended_summaries = presented[cursor : cursor + len(recommended)]
            cursor += len(recommended)
            latest_summaries = presented[cursor:]
            return PublicHomePage(
                pinned=pinned_summary,
                recommended=recommended_summaries,
                latest=PublicPostPage.create(
                    items=latest_summaries, total=total, page=query.page, page_size=query.page_size
                ),
            )

        return await self._database(operation)

    async def get_post(self, slug: str) -> PublicPostRead:
        async def operation() -> PublicPostRead:
            post = await self._repository.get_post(slug)
            if post is None:
                raise AppException(status_code=404, code=ErrorCode.NOT_FOUND, message="文章不存在")
            prev_post, next_post = await self._repository.adjacent_posts(post)
            exclude_ids = [item.id for item in (prev_post, next_post) if item is not None]
            related_rows = await self._repository.related_posts(post, limit=3, prefer_exclude_ids=exclude_ids)
            sidebar_exclude_ids = [*exclude_ids, *(item.id for item in related_rows)]
            sidebar_rows = await self._repository.sidebar_posts(post, limit=6, exclude_ids=sidebar_exclude_ids)
            posts = [post, *related_rows]
            topics = await self._content.tags_for_posts([item.id for item in posts])
            presented = await self._present(posts, tags=topics)
            summary = presented[0]
            related_summaries = presented[1:]
            series_rows: list[tuple[TaxonomyModel, int]] = [
                (tag, 1)
                for tag in topics.get(post.id, [])
                if tag.seo.get("series") and slug in TopicSearch.model_validate(tag.seo).selections
            ]
            series = await self._topics("tags", series_rows)
            rendered = await asyncio.to_thread(
                render_markdown, post.markdown, upload_base_url=self._settings.upload_base_url
            )
            return PublicPostRead(
                **summary.model_dump(),
                seo=ArticleSearch.model_validate(post.seo),
                series=[
                    SeriesNavigation(name=topic.name, slug=topic.slug, chapters=topic.seo.selections)
                    for topic in series
                    if topic.seo.series
                ],
                html=rendered.with_dimensions(await self._assets.image_sizes(rendered.image_paths)),
                prev_post=PublicPostNeighbor(title=prev_post.title, slug=prev_post.slug) if prev_post else None,
                next_post=PublicPostNeighbor(title=next_post.title, slug=next_post.slug) if next_post else None,
                related_posts=related_summaries,
                sidebar_posts=[PublicPostNeighbor(title=item.title, slug=item.slug) for item in sidebar_rows],
            )

        return await self._database(operation)

    async def list_taxonomy(
        self,
        kind: TaxonomyName,
        *,
        page: int,
        page_size: int,
        category: str | None = None,
        include_empty: bool = False,
        featured_only: bool = False,
    ) -> PublicTaxonomyPage:
        if kind != "tags" and featured_only:
            raise AppException(status_code=422, code=ErrorCode.VALIDATION_ERROR, message="仅标签支持筛选首页推荐")
        if kind != "tags" and category is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="分类列表不支持按分类筛选",
            )
        if kind != "categories" and include_empty:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="标签列表不支持返回空标签",
            )

        async def operation() -> PublicTaxonomyPage:
            rows, total = await self._repository.taxonomy(
                kind,
                page=page,
                page_size=page_size,
                category_slug=category,
                include_empty=include_empty,
                featured_only=featured_only,
            )
            return PublicTaxonomyPage.create(
                items=await self._topics(kind, rows, directory=True),
                total=total,
                page=page,
                page_size=page_size,
            )

        return await self._database(operation)

    async def get_taxonomy(self, kind: TaxonomyName, slug: str) -> PublicTaxonomyCount:
        async def operation() -> PublicTaxonomyCount:
            rows, _ = await self._repository.taxonomy(
                kind,
                page=1,
                page_size=1,
                slug=slug,
                include_empty=(kind == "categories"),
            )
            if not rows:
                raise AppException(status_code=404, code=ErrorCode.NOT_FOUND, message="分类或标签不存在")
            return (await self._topics(kind, rows))[0]

        return await self._database(operation)

    async def list_category_recommendations(self, slug: str, *, limit: int = 6) -> list[PublicPostSummary]:
        """读取指定分类页的跨栏推荐文章（排除本分类，优先同标签跨分类与普通长尾文章，按周稳定轮换）。"""

        async def operation() -> list[PublicPostSummary]:
            category = await self._repository.get_category_by_slug(slug)
            if category is None:
                raise AppException(status_code=404, code=ErrorCode.NOT_FOUND, message="分类不存在")
            posts = await self._repository.cross_category_recommendations(category, limit=limit)
            return await self._present(posts)

        return await self._database(operation)
