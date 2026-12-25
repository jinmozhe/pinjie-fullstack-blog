from __future__ import annotations

import asyncio
import hmac
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Literal, TypeVar

from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.core.identifiers import new_uuid7
from app.core.request_metadata import RequestMetadata
from app.db.models import Category, Page, Post, Tag
from app.db.repositories.asset import AssetRepository
from app.db.repositories.blog import BlogRepository, TaxonomyModel, TaxonomyName
from app.db.repositories.pages import PageRepository
from app.domains.blog.open_schemas import (
    OpenPostCreate,
    OpenPostListQuery,
    OpenPostRestoreInput,
    OpenPostStatusUpdate,
    OpenPostUpdate,
    OpenTagsEnsureInput,
    OpenTaxonomyWrite,
)
from app.domains.blog.page_html import PageFragment, render_page
from app.domains.blog.page_schemas import (
    PageChange,
    PageCreate,
    PageList,
    PagePreview,
    PagePreviewInput,
    PageQuery,
    PageRead,
    PageSummary,
    PageUpdate,
)
from app.domains.blog.rules import (
    RenderedMarkdown,
    confirmation_digest,
    publication_range,
    render_markdown,
    require_lifecycle,
    require_revision,
)
from app.domains.blog.schemas import (
    BlogBatchResult,
    CategoryColorTheme,
    MarkdownPreview,
    PostBatch,
    PostContent,
    PostCreate,
    PostListQuery,
    PostPage,
    PostRead,
    PostSlugSuggestInput,
    PostStatus,
    PostStatusUpdate,
    PostSummary,
    PostTarget,
    PostType,
    PostTypeUpdate,
    PostUpdate,
    SlugSuggestion,
    TagFeaturedUpdate,
    TaxonomyCreate,
    TaxonomyDelete,
    TaxonomyImpact,
    TaxonomyPage,
    TaxonomyRead,
    TaxonomySlugSuggestInput,
    TaxonomySortUpdate,
    TaxonomyUpdate,
)
from app.domains.blog.slug import SlugTarget, build_slug_candidates, pick_unique_slug, slug_lookup_prefix
from app.services.security_events import AuditCoordinator

T = TypeVar("T")


def _to_taxonomy_read(row: TaxonomyModel) -> TaxonomyRead:
    """显式将分类或标签 ORM 转为管理端响应 DTO，区分分类配色与标签推荐字段。"""
    color_theme = CategoryColorTheme(row.color_theme) if isinstance(row, Category) and row.color_theme else None
    is_featured = row.is_featured if isinstance(row, Tag) else None
    return TaxonomyRead(
        id=row.id,
        name=row.name,
        slug=row.slug,
        color_theme=color_theme,
        sort_order=row.sort_order,
        is_featured=is_featured,
        revision=row.revision,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


class BlogService:
    def __init__(
        self,
        *,
        session: AsyncSession,
        session_factory: async_sessionmaker[AsyncSession],
        settings: Settings,
        metadata: RequestMetadata,
        actor_id: uuid.UUID,
        via_open_api: bool = False,
    ) -> None:
        self._repository = BlogRepository(session)
        self._pages = PageRepository(session)
        self._assets = AssetRepository(session)
        self._settings = settings
        self._actor_id = actor_id
        self._via_open_api = via_open_api
        self._audit_coordinator = AuditCoordinator(
            session=session, session_factory=session_factory, actor_id=actor_id, metadata=metadata
        )

    async def _database(self, operation: Callable[[], Awaitable[T]]) -> T:
        try:
            return await operation()
        except IntegrityError as exc:
            constraint = getattr(getattr(exc.orig, "__cause__", None), "constraint_name", None)
            if constraint in {"uq_pages_slug", "page_redirects_pkey"}:
                raise AppException(
                    status_code=409, code=ErrorCode.BLOG_IDENTITY_CONFLICT, message="页面地址已被占用"
                ) from exc
            if constraint in {
                "uq_posts_slug",
                "uq_categories_name",
                "uq_categories_slug",
                "uq_tags_name",
                "uq_tags_slug",
                "taxonomy_addresses_pkey",
            }:
                raise AppException(
                    status_code=409,
                    code=ErrorCode.BLOG_IDENTITY_CONFLICT,
                    message="名称或网址标识已被占用；回收站文章仍占用原网址",
                ) from exc
            raise AppException(
                status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="内容服务暂时不可用，请刷新后核对操作结果"
            ) from exc
        except SQLAlchemyError as exc:
            raise AppException(
                status_code=503, code=ErrorCode.SERVICE_UNAVAILABLE, message="内容服务暂时不可用，请刷新后核对操作结果"
            ) from exc

    async def _write(
        self,
        action: str,
        target_type: str,
        target_id: uuid.UUID | None,
        fields: dict[str, object],
        operation: Callable[[], Awaitable[T]],
    ) -> T:
        async def locked_operation() -> T:
            await self._repository.lock_content()
            return await operation()

        audit_fields = {**fields, "via": "open_api"} if self._via_open_api else fields
        return await self._database(
            lambda: self._audit_coordinator.execute(
                action=action,
                target_type=target_type,
                target_id=target_id,
                changed_fields=audit_fields,
                operation=locked_operation,
            )
        )

    async def list_pages(self, query: PageQuery) -> PageList:
        async def operation() -> PageList:
            rows, total = await self._pages.list_pages(
                page=query.page,
                page_size=query.page_size,
                q=query.q.strip(),
                status=query.status,
                deleted=query.deleted,
            )
            return PageList.create(
                items=[PageSummary.model_validate(row) for row in rows],
                total=total,
                page=query.page,
                page_size=query.page_size,
            )

        return await self._database(operation)

    async def _page(self, page_id: uuid.UUID, revision: int | None = None) -> Page:
        rows = await self._pages.pages([page_id], lock=revision is not None)
        if not rows or rows[0].deleted_at is not None:
            raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="单页面不存在或已移入回收站")
        if revision is not None:
            require_revision(rows[0].revision, revision)
        return rows[0]

    async def get_page(self, page_id: uuid.UUID) -> PageRead:
        return PageRead.model_validate(await self._database(lambda: self._page(page_id)))

    async def _fragment(self, payload: PagePreviewInput) -> PageFragment:
        fragment = await asyncio.to_thread(
            render_page, payload.html_content, upload_base_url=self._settings.upload_base_url
        )
        if fragment.headings + int(payload.show_title) > 1:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="页面只能有一个一级标题，请检查自动标题开关及 h1 标签",
            )
        return fragment

    async def _page_images(self, fragment: PageFragment, page_id: uuid.UUID | None = None) -> set[uuid.UUID]:
        images = await self._assets.get_by_urls(sorted(fragment.images))
        current = {asset.id for asset in images}
        if page_id is not None:
            old = await self._pages.asset_ids(page_id)
            locked = await self._assets.get_many(sorted(current | old), for_update=True)
            images = [asset for asset in locked if asset.id in current]
        if {a.url for a in images} != fragment.images or any(
            a.scene != "article" or a.uploader_type != "admin" or not a.mime_type.startswith("image/") for a in images
        ):
            raise AppException(
                status_code=422, code=ErrorCode.BLOG_MEDIA_INVALID, message="正文图片不存在或不属于管理员上传的文章图片"
            )
        return current

    async def preview_page(self, payload: PagePreviewInput) -> PagePreview:
        fragment = await self._fragment(payload)
        await self._database(lambda: self._page_images(fragment))
        return PagePreview(html=fragment.html, headings=fragment.headings, summary=fragment.summary)

    async def save_page(self, payload: PageCreate, page_id: uuid.UUID | None = None) -> PageRead:
        fragment = await self._fragment(payload)
        target = page_id or new_uuid7()
        action = "pages:update" if page_id else "pages:create"

        async def operation() -> PageRead:
            if isinstance(payload, PageUpdate):
                row = await self._page(target, payload.revision)
            else:
                row = Page(id=target, revision=0, created_at=datetime.now(UTC))
            owner = await self._pages.owner(payload.slug)
            if owner is not None and owner != target:
                raise AppException(
                    status_code=409,
                    code=ErrorCode.BLOG_IDENTITY_CONFLICT,
                    message="该地址已被其他页面或历史地址占用，包括回收站",
                )
            images = await self._page_images(fragment, target)
            row.slug = payload.slug
            row.title = payload.title
            row.keywords = payload.keywords
            row.description = payload.description
            row.status = payload.status.value
            row.show_title = payload.show_title
            row.html_content = payload.html_content
            row.rendered_html = fragment.html
            row.generated_summary = fragment.summary
            row.revision += 1
            row.updated_at = datetime.now(UTC)
            await self._pages.save(row, register=owner is None, images=images)
            return PageRead.model_validate(row)

        return await self._write(
            action, "page", target, {"status": payload.status.value, "slug": payload.slug}, operation
        )

    async def change_page_status(self, page_id: uuid.UUID, payload: PostStatusUpdate) -> PageSummary:
        async def operation() -> PageSummary:
            row = await self._page(page_id, payload.revision)
            row.status = payload.status.value
            row.updated_at = datetime.now(UTC)
            row.revision += 1
            return PageSummary.model_validate(row)

        return await self._write("pages:update", "page", page_id, {"status": payload.status.value}, operation)

    async def page_lifecycle(self, payload: PageChange, *, restore: bool) -> BlogBatchResult:
        expected = {item.id: item.revision for item in payload.targets}

        async def operation() -> BlogBatchResult:
            rows = await self._pages.pages(sorted(expected))
            if len(rows) != len(expected):
                raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="一个或多个页面不存在")
            for row in rows:
                require_revision(row.revision, expected[row.id])
                if (row.deleted_at is not None) != restore:
                    raise AppException(
                        status_code=409, code=ErrorCode.STATE_CONFLICT, message="页面状态已变化，请刷新列表"
                    )
            now = datetime.now(UTC)
            for row in rows:
                row.deleted_at = None if restore else now
                row.deleted_by_id = None if restore else self._actor_id
                row.deleted_by_type = None if restore else "admin"
                if restore:
                    row.status = "hidden"
                row.revision += 1
                row.updated_at = now
            return BlogBatchResult(completed_count=len(rows), target_ids=[r.id for r in rows])

        return await self._write(
            "pages:restore" if restore else "pages:delete",
            "page_batch",
            None,
            {"page_ids": [str(i) for i in expected]},
            operation,
        )

    async def preview(self, markdown: str, *, title: str = "", post_id: uuid.UUID | None = None) -> MarkdownPreview:
        rendered = await self._render(markdown, include_summary=True)
        sizes = await self._database(lambda: self._assets.image_sizes(rendered.image_paths))
        warnings = await self._database(
            lambda: self._repository.publication_warnings(title, post_id, rendered.post_links)
        )
        return MarkdownPreview(html=rendered.with_dimensions(sizes), summary=rendered.summary, warnings=warnings)

    async def suggest_post_slug(self, payload: PostSlugSuggestInput) -> SlugSuggestion:
        return await self._resolve_slug(payload.title, target="posts")

    async def suggest_taxonomy_slug(self, kind: TaxonomyName, payload: TaxonomySlugSuggestInput) -> SlugSuggestion:
        return await self._resolve_slug(payload.name, target=kind, exclude_id=payload.exclude_id)

    async def _resolve_slug(
        self, source: str, *, target: SlugTarget, exclude_id: uuid.UUID | None = None
    ) -> SlugSuggestion:
        """在线程池中完成分词与拼音提炼，再通过单次数据库查重输出当下唯一网址标识。"""
        candidates = await asyncio.to_thread(build_slug_candidates, source, target=target)
        if not candidates:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="无法从当前内容提取有效英文或拼音标识，请手动输入",
            )
        prefix = slug_lookup_prefix(candidates[0], target=target)

        async def operation() -> SlugSuggestion:
            taken = await self._repository.existing_slugs(
                target, exact_candidates=candidates, prefix=prefix, exclude_id=exclude_id
            )
            slug, deduplicated = pick_unique_slug(candidates, taken, target=target)
            return SlugSuggestion(slug=slug, deduplicated=deduplicated)

        return await self._database(operation)

    async def _render(self, markdown: str, *, include_summary: bool = False) -> RenderedMarkdown:
        return await asyncio.to_thread(
            render_markdown, markdown, upload_base_url=self._settings.upload_base_url, include_summary=include_summary
        )

    async def list_posts(self, query: PostListQuery) -> PostPage:
        async def operation() -> PostPage:
            start, until = publication_range(query.published_from, query.published_to)
            rows, total = await self._repository.list_posts(
                page=query.page,
                page_size=query.page_size,
                deleted=query.deleted,
                status=query.status,
                post_type=query.post_type.value if query.post_type else None,
                category_id=query.category_id,
                tag_id=query.tag_id,
                published_from=start,
                published_until=until,
            )
            details = await self._present(rows)
            return PostPage.create(
                items=[PostSummary(**item.model_dump(exclude={"markdown", "content_updated_at"})) for item in details],
                page=query.page,
                page_size=query.page_size,
                total=total,
            )

        return await self._database(operation)

    async def get_post(self, post_id: uuid.UUID) -> PostRead:
        async def operation() -> PostRead:
            return (await self._present([await self._require_post(post_id)]))[0]

        return await self._database(operation)

    async def _require_post(self, post_id: uuid.UUID, *, lock: bool = False) -> Post:
        post = await self._repository.get_post(post_id, lock=lock)
        if post is None:
            raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="文章不存在")
        return post

    async def _present(self, posts: list[Post]) -> list[PostRead]:
        categories = await self._repository.taxonomy(
            "categories", list({post.category_id for post in posts if post.category_id})
        )
        category_map = {item.id: _to_taxonomy_read(item) for item in categories}
        tags = await self._repository.tags_for_posts([post.id for post in posts])
        covers = await self._assets.get_many(list({post.cover_asset_id for post in posts if post.cover_asset_id}))
        cover_map = {asset.id: asset.url for asset in covers}
        return [
            PostRead(
                content_updated_at=post.content_updated_at,
                id=post.id,
                title=post.title,
                slug=post.slug,
                summary=post.summary,
                markdown=post.markdown,
                status=PostStatus(post.status),
                post_type=PostType(post.post_type),
                category=category_map.get(post.category_id) if post.category_id else None,
                tags=[_to_taxonomy_read(tag) for tag in tags.get(post.id, [])],
                cover_asset_id=post.cover_asset_id,
                cover_url=cover_map.get(post.cover_asset_id) if post.cover_asset_id else None,
                published_at=post.published_at,
                updated_at=post.updated_at,
                deleted_at=post.deleted_at,
                revision=post.revision,
            )
            for post in posts
        ]

    async def _validate_content(
        self, payload: PostContent, rendered: RenderedMarkdown, *, post_id: uuid.UUID | None = None
    ) -> list[uuid.UUID]:
        if payload.category_id and not await self._repository.taxonomy("categories", [payload.category_id], lock=True):
            raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="分类已不存在，请重新选择")
        tags = await self._repository.taxonomy("tags", payload.tag_ids, lock=True)
        if len(tags) != len(payload.tag_ids):
            raise AppException(
                status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="一个或多个标签已不存在，请重新选择"
            )
        paths = set(rendered.image_paths)
        images = await self._assets.get_by_urls(sorted(paths))
        if {image.url for image in images} != paths:
            raise AppException(
                status_code=422, code=ErrorCode.BLOG_MEDIA_INVALID, message="正文引用了不存在或已删除的图片"
            )
        current = {image.id for image in images}
        if payload.cover_asset_id:
            current.add(payload.cover_asset_id)
        old = set(await self._repository.asset_ids(post_id)) if post_id else set()
        # Keep old and new asset locks until the article and references commit.
        locked = await self._assets.get_many(sorted(current | old), for_update=True)
        if {asset.id for asset in locked} != current | old:
            raise AppException(status_code=422, code=ErrorCode.BLOG_MEDIA_INVALID, message="图片已被删除，请重新上传")
        if any(
            asset.id in current
            and (asset.scene != "article" or asset.uploader_type != "admin" or not asset.mime_type.startswith("image/"))
            for asset in locked
        ):
            raise AppException(
                status_code=422, code=ErrorCode.BLOG_MEDIA_INVALID, message="正文和封面只能使用管理员上传的文章图片"
            )
        return sorted(current)

    async def create_post(self, payload: PostCreate) -> PostRead:
        rendered = await self._render(payload.markdown, include_summary=not payload.summary.strip())
        post_id = new_uuid7()

        async def operation() -> PostRead:
            assets = await self._validate_content(payload, rendered)
            now = datetime.now(UTC)
            post = Post(
                id=post_id,
                content_updated_at=now,
                slug=payload.slug,
                title=payload.title,
                summary=payload.summary,
                generated_summary=rendered.summary or None,
                markdown=payload.markdown,
                category_id=payload.category_id,
                cover_asset_id=payload.cover_asset_id,
                status="public",
                post_type=payload.post_type.value,
                revision=1,
                published_at=now,
                created_at=now,
                updated_at=now,
            )
            self._repository.add(post)
            await self._repository.flush()
            await self._repository.replace_tags(post.id, payload.tag_ids)
            await self._repository.replace_assets(post.id, assets)
            await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write(
            "posts:create",
            "post",
            post_id,
            {"published": True, "post_type": payload.post_type.value},
            operation,
        )

    async def update_post(self, post_id: uuid.UUID, payload: PostUpdate) -> PostRead:
        rendered = await self._render(payload.markdown, include_summary=not payload.summary.strip())

        async def operation() -> PostRead:
            post = await self._require_post(post_id, lock=True)
            require_lifecycle(is_deleted=post.deleted_at is not None, expect_deleted=False)
            require_revision(post.revision, payload.revision)
            assets = await self._validate_content(payload, rendered, post_id=post.id)
            changed = any(
                getattr(post, key) != getattr(payload, key)
                for key in ("title", "summary", "markdown", "cover_asset_id")
            )
            if changed:
                post.content_updated_at = datetime.now(UTC)
            for field in ("title", "summary", "markdown", "category_id", "cover_asset_id"):
                setattr(post, field, getattr(payload, field))
            post.generated_summary = rendered.summary or None
            post.post_type = payload.post_type.value
            post.revision += 1
            post.updated_at = datetime.now(UTC)
            await self._repository.replace_tags(post.id, payload.tag_ids)
            await self._repository.replace_assets(post.id, assets)
            await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write(
            "posts:update",
            "post",
            post_id,
            {
                "fields": [
                    "title",
                    "summary",
                    "markdown",
                    "category_id",
                    "tag_ids",
                    "cover_asset_id",
                    "post_type",
                ]
            },
            operation,
        )

    async def update_status(self, post_id: uuid.UUID, payload: PostStatusUpdate) -> PostRead:
        async def operation() -> PostRead:
            post = await self._require_post(post_id, lock=True)
            require_lifecycle(is_deleted=post.deleted_at is not None, expect_deleted=False)
            require_revision(post.revision, payload.revision)
            post.status = payload.status.value
            post.revision += 1
            post.updated_at = datetime.now(UTC)
            await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write("posts:update", "post", post_id, {"status": payload.status.value}, operation)

    async def update_post_type(self, post_id: uuid.UUID, payload: PostTypeUpdate) -> PostRead:
        """单独切换文章展示类型，不限制置顶与推荐数量。"""

        async def operation() -> PostRead:
            post = await self._require_post(post_id, lock=True)
            require_lifecycle(is_deleted=post.deleted_at is not None, expect_deleted=False)
            require_revision(post.revision, payload.revision)
            post.post_type = payload.post_type.value
            post.revision += 1
            post.updated_at = datetime.now(UTC)
            await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write("posts:update", "post", post_id, {"post_type": payload.post_type.value}, operation)

    async def change_lifecycle(self, payload: PostBatch, *, action: Literal["delete", "restore"]) -> BlogBatchResult:
        expected = {target.id: target.revision for target in payload.targets}

        async def operation() -> BlogBatchResult:
            posts = await self._repository.posts_by_ids(sorted(expected), lock=True)
            if len(posts) != len(expected):
                raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="一个或多个文章不存在")
            now = datetime.now(UTC)
            for post in posts:
                require_revision(post.revision, expected[post.id])
                require_lifecycle(is_deleted=post.deleted_at is not None, expect_deleted=action == "restore")
            for post in posts:
                post.deleted_at = now if action == "delete" else None
                post.deleted_by_id = self._actor_id if action == "delete" else None
                post.deleted_by_type = "admin" if action == "delete" else None
                if action == "restore":
                    post.status = "hidden"
                    post.deletion_reason = None
                post.updated_at = now
                post.revision += 1
            return BlogBatchResult(completed_count=len(posts), target_ids=[post.id for post in posts])

        return await self._write(
            f"posts:{action}", "post_batch", None, {"post_ids": [str(id_) for id_ in expected]}, operation
        )

    async def change_one_lifecycle(
        self, post_id: uuid.UUID, revision: int, *, action: Literal["delete", "restore"]
    ) -> BlogBatchResult:
        return await self.change_lifecycle(
            PostBatch(targets=[PostTarget(id=post_id, revision=revision)]), action=action
        )

    async def list_taxonomy(
        self,
        kind: TaxonomyName,
        *,
        page: int,
        page_size: int,
        is_featured: bool | None = None,
    ) -> TaxonomyPage:
        async def operation() -> TaxonomyPage:
            rows, total = await self._repository.list_taxonomy(
                kind, page=page, page_size=page_size, is_featured=is_featured
            )
            return TaxonomyPage.create(
                items=[_to_taxonomy_read(row) for row in rows], page=page, page_size=page_size, total=total
            )

        return await self._database(operation)

    async def _claim_taxonomy_address(self, kind: TaxonomyName, row: TaxonomyModel, payload: TaxonomyCreate) -> None:
        if not await self._repository.claim_address(kind, payload.slug, row.id):
            raise AppException(
                status_code=409, code=ErrorCode.BLOG_IDENTITY_CONFLICT, message="该网址或历史地址已被占用"
            )

    async def create_taxonomy(self, kind: TaxonomyName, payload: TaxonomyCreate) -> TaxonomyRead:
        if kind == "tags" and payload.color_theme is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="标签不支持单独配置配色主题",
            )
        if kind == "categories" and payload.is_featured is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="分类不支持首页推荐设置",
            )
        id_ = new_uuid7()

        async def operation() -> TaxonomyRead:
            if kind == "categories":
                row: TaxonomyModel = Category(
                    id=id_,
                    name=payload.name,
                    slug=payload.slug,
                    color_theme=payload.color_theme.value if payload.color_theme else None,
                    sort_order=payload.sort_order,
                    revision=1,
                )
            else:
                row = Tag(
                    id=id_,
                    name=payload.name,
                    slug=payload.slug,
                    sort_order=payload.sort_order,
                    is_featured=bool(payload.is_featured),
                    revision=1,
                )
            await self._claim_taxonomy_address(kind, row, payload)
            self._repository.add(row)
            await self._repository.flush()
            return _to_taxonomy_read(row)

        return await self._write(f"{kind}:create", kind, id_, {"created": True}, operation)

    async def update_taxonomy(self, kind: TaxonomyName, id_: uuid.UUID, payload: TaxonomyUpdate) -> TaxonomyRead:
        if kind == "tags" and payload.color_theme is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="标签不支持单独配置配色主题",
            )
        if kind == "categories" and payload.is_featured is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="分类不支持首页推荐设置",
            )

        async def operation() -> TaxonomyRead:
            rows = await self._require_taxonomy(kind, [id_], lock=True)
            row = rows[0]
            require_revision(row.revision, payload.revision)
            await self._claim_taxonomy_address(kind, row, payload)
            row.name, row.slug, row.sort_order = payload.name, payload.slug, payload.sort_order
            if isinstance(row, Category):
                row.color_theme = payload.color_theme.value if payload.color_theme else None
            elif payload.is_featured is not None:
                row.is_featured = payload.is_featured
            row.revision += 1
            row.updated_at = datetime.now(UTC)
            await self._repository.flush()
            return _to_taxonomy_read(row)

        fields = (
            ["name", "slug", "color_theme", "sort_order"]
            if kind == "categories"
            else ["name", "slug", "sort_order", "is_featured"]
        )
        return await self._write(f"{kind}:update", kind, id_, {"fields": fields}, operation)

    async def update_taxonomy_sort(
        self, kind: TaxonomyName, id_: uuid.UUID, payload: TaxonomySortUpdate
    ) -> TaxonomyRead:
        """单独更新分类或标签排序值，遵循写锁、revision 校验与审计记录。"""

        async def operation() -> TaxonomyRead:
            rows = await self._require_taxonomy(kind, [id_], lock=True)
            row = rows[0]
            require_revision(row.revision, payload.revision)
            row.sort_order = payload.sort_order
            row.revision += 1
            row.updated_at = datetime.now(UTC)
            await self._repository.flush()
            return _to_taxonomy_read(row)

        return await self._write(f"{kind}:update", kind, id_, {"sort_order": payload.sort_order}, operation)

    async def update_tag_featured(self, id_: uuid.UUID, payload: TagFeaturedUpdate) -> TaxonomyRead:
        """单独切换标签首页推荐状态，遵循写锁、revision 校验与审计记录。"""

        async def operation() -> TaxonomyRead:
            rows = await self._require_taxonomy("tags", [id_], lock=True)
            row = rows[0]
            require_revision(row.revision, payload.revision)
            if isinstance(row, Tag):
                row.is_featured = payload.is_featured
            row.revision += 1
            row.updated_at = datetime.now(UTC)
            await self._repository.flush()
            return _to_taxonomy_read(row)

        return await self._write("tags:update", "tags", id_, {"is_featured": payload.is_featured}, operation)

    async def _require_taxonomy(
        self, kind: TaxonomyName, ids: list[uuid.UUID], *, lock: bool = False
    ) -> list[TaxonomyModel]:
        rows = await self._repository.taxonomy(kind, ids, lock=lock)
        if len(rows) != len(ids):
            raise AppException(status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="一个或多个分类或标签已不存在")
        return rows

    async def _impact(self, kind: TaxonomyName, ids: list[uuid.UUID]) -> TaxonomyImpact:
        rows = await self._require_taxonomy(kind, ids)
        affected = await self._repository.affected_posts(kind, ids)
        digest = confirmation_digest(
            {
                "kind": kind,
                "targets": [(str(row.id), row.revision) for row in rows],
                "posts": [(str(post.id), post.revision) for post in affected],
            }
        )
        return TaxonomyImpact(
            targets=[_to_taxonomy_read(row) for row in rows],
            affected_posts=len(affected),
            confirmation=digest,
        )

    async def deletion_impact(self, kind: TaxonomyName, ids: list[uuid.UUID]) -> TaxonomyImpact:
        return await self._database(lambda: self._impact(kind, ids))

    async def delete_taxonomy(self, kind: TaxonomyName, payload: TaxonomyDelete) -> BlogBatchResult:
        async def operation() -> BlogBatchResult:
            await self._require_taxonomy(kind, payload.target_ids, lock=True)
            impact = await self._impact(kind, payload.target_ids)
            if not hmac.compare_digest(impact.confirmation, payload.confirmation):
                raise AppException(
                    status_code=412,
                    code=ErrorCode.BLOG_DELETE_IMPACT_CHANGED,
                    message="删除目标或受影响文章已变化，请取消并重新预览后确认",
                )
            affected = await self._repository.affected_posts(kind, payload.target_ids)
            now = datetime.now(UTC)
            for post in affected:
                if kind == "categories":
                    post.category_id = None
                post.revision += 1
                post.updated_at = now
            await self._repository.delete_taxonomy(kind, payload.target_ids)
            return BlogBatchResult(completed_count=len(payload.target_ids), target_ids=payload.target_ids)

        return await self._write(
            f"{kind}:delete", f"{kind}_batch", None, {"target_ids": [str(id_) for id_ in payload.target_ids]}, operation
        )

    async def _allocate_unique_slug_in_lock(
        self,
        source: str,
        *,
        target: SlugTarget,
        fallback_id: uuid.UUID,
        extra_taken: set[str] | None = None,
        exclude_id: uuid.UUID | None = None,
    ) -> str:
        """在持有博客内容写锁的事务内按标题或名称提炼并选定唯一网址标识。"""
        candidates = await asyncio.to_thread(build_slug_candidates, source, target=target)
        if not candidates:
            fallback_prefix = "post" if target == "posts" else ("cat" if target == "categories" else "tag")
            candidates = [f"{fallback_prefix}-{fallback_id.hex[-8:]}"]
        prefix = slug_lookup_prefix(candidates[0], target=target)
        taken = await self._repository.existing_slugs(
            target,
            exact_candidates=candidates,
            prefix=prefix,
            exclude_id=exclude_id,
        )
        if extra_taken:
            taken.update(extra_taken)
        slug, _ = pick_unique_slug(candidates, taken, target=target)
        return slug

    @staticmethod
    def _validate_open_taxonomy_kind(kind: TaxonomyName, payload: OpenTaxonomyWrite) -> None:
        if kind == "tags" and payload.color_theme is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="标签不支持单独配置配色主题",
            )
        if kind == "categories" and payload.is_featured is not None:
            raise AppException(
                status_code=422,
                code=ErrorCode.VALIDATION_ERROR,
                message="分类不支持首页推荐设置",
            )

    async def open_list_posts(self, query: OpenPostListQuery) -> PostPage:
        """面向外部开放接口分页查询文章或回收站，支持按 slug 精确反查。"""

        async def operation() -> PostPage:
            start, until = publication_range(query.published_from, query.published_to)
            rows, total = await self._repository.list_posts(
                page=query.page,
                page_size=query.page_size,
                deleted=query.deleted,
                status=query.status,
                post_type=query.post_type.value if query.post_type else None,
                category_id=query.category_id,
                tag_id=query.tag_id,
                published_from=start,
                published_until=until,
                slug=query.slug,
            )
            details = await self._present(rows)
            return PostPage.create(
                items=[PostSummary(**item.model_dump(exclude={"markdown", "content_updated_at"})) for item in details],
                page=query.page,
                page_size=query.page_size,
                total=total,
            )

        return await self._database(operation)

    async def open_create_post(self, payload: OpenPostCreate) -> PostRead:
        """通过开放接口创建文章：支持可选自动生成 slug 与指定初始公开或隐藏状态。"""
        rendered = await self._render(payload.markdown, include_summary=not payload.summary.strip())
        post_id = new_uuid7()

        async def operation() -> PostRead:
            resolved_slug = payload.slug or await self._allocate_unique_slug_in_lock(
                payload.title,
                target="posts",
                fallback_id=post_id,
            )
            assets = await self._validate_content(payload, rendered)
            now = datetime.now(UTC)
            post = Post(
                id=post_id,
                content_updated_at=now,
                slug=resolved_slug,
                title=payload.title,
                summary=payload.summary,
                generated_summary=rendered.summary or None,
                markdown=payload.markdown,
                category_id=payload.category_id,
                cover_asset_id=payload.cover_asset_id,
                status=payload.status.value,
                post_type=payload.post_type.value,
                revision=1,
                published_at=now,
                created_at=now,
                updated_at=now,
            )
            self._repository.add(post)
            await self._repository.flush()
            await self._repository.replace_tags(post.id, payload.tag_ids)
            await self._repository.replace_assets(post.id, assets)
            await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write(
            "posts:create",
            "post",
            post_id,
            {"status": payload.status.value, "post_type": payload.post_type.value},
            operation,
        )

    async def open_update_post(self, post_id: uuid.UUID, payload: OpenPostUpdate) -> PostRead:
        """以外部内容创建中心为唯一权威直接覆盖更新文章，免传修订号并自增 revision。"""
        rendered = await self._render(payload.markdown, include_summary=not payload.summary.strip())

        async def operation() -> PostRead:
            post = await self._require_post(post_id, lock=True)
            assets = await self._validate_content(payload, rendered, post_id=post.id)
            now = datetime.now(UTC)
            # 若目标此前在后台被移入回收站，按外部权威覆盖语义自动清除软删除状态
            if post.deleted_at is not None:
                post.deleted_at = None
                post.deleted_by_id = None
                post.deleted_by_type = None
                post.deletion_reason = None
            changed = any(
                getattr(post, key) != getattr(payload, key)
                for key in ("title", "summary", "markdown", "cover_asset_id")
            )
            if changed:
                post.content_updated_at = now
            for field in ("title", "summary", "markdown", "category_id", "cover_asset_id"):
                setattr(post, field, getattr(payload, field))
            if payload.status is not None:
                post.status = payload.status.value
            post.generated_summary = rendered.summary or None
            post.post_type = payload.post_type.value
            post.revision += 1
            post.updated_at = now
            await self._repository.replace_tags(post.id, payload.tag_ids)
            await self._repository.replace_assets(post.id, assets)
            await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write(
            "posts:update",
            "post",
            post_id,
            {
                "fields": [
                    "title",
                    "summary",
                    "markdown",
                    "category_id",
                    "tag_ids",
                    "cover_asset_id",
                    "post_type",
                    *(["status"] if payload.status is not None else []),
                ]
            },
            operation,
        )

    async def open_update_post_status(self, post_id: uuid.UUID, payload: OpenPostStatusUpdate) -> PostRead:
        """通过开放接口权威切换未删除文章的公开或隐藏状态。"""

        async def operation() -> PostRead:
            post = await self._require_post(post_id, lock=True)
            if post.deleted_at is not None:
                raise AppException(
                    status_code=409,
                    code=ErrorCode.STATE_CONFLICT,
                    message="文章当前位于回收站，请先调用恢复接口或全量覆盖更新",
                )
            if post.status != payload.status.value:
                post.status = payload.status.value
                post.revision += 1
                post.updated_at = datetime.now(UTC)
                await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write("posts:update", "post", post_id, {"status": payload.status.value}, operation)

    async def open_delete_post(self, post_id: uuid.UUID) -> BlogBatchResult:
        """通过开放接口将文章移入回收站（软删除）；已在回收站时幂等返回成功。"""

        async def operation() -> BlogBatchResult:
            post = await self._require_post(post_id, lock=True)
            if post.deleted_at is None:
                now = datetime.now(UTC)
                post.deleted_at = now
                post.deleted_by_id = self._actor_id
                post.deleted_by_type = "admin"
                post.updated_at = now
                post.revision += 1
                await self._repository.flush()
            return BlogBatchResult(completed_count=1, target_ids=[post.id])

        return await self._write("posts:delete", "post", post_id, {"post_ids": [str(post_id)]}, operation)

    async def open_restore_post(self, post_id: uuid.UUID, payload: OpenPostRestoreInput) -> PostRead:
        """通过开放接口从回收站恢复文章；若已处于正常状态则幂等对齐目标公开状态。"""

        async def operation() -> PostRead:
            post = await self._require_post(post_id, lock=True)
            if post.deleted_at is not None or post.status != payload.status.value:
                now = datetime.now(UTC)
                post.deleted_at = None
                post.deleted_by_id = None
                post.deleted_by_type = None
                post.deletion_reason = None
                post.status = payload.status.value
                post.updated_at = now
                post.revision += 1
                await self._repository.flush()
            return (await self._present([post]))[0]

        return await self._write("posts:restore", "post", post_id, {"status": payload.status.value}, operation)

    async def open_create_taxonomy(self, kind: TaxonomyName, payload: OpenTaxonomyWrite) -> TaxonomyRead:
        """通过开放接口创建分类或标签，支持留空自动生成唯一网址标识。"""
        self._validate_open_taxonomy_kind(kind, payload)
        id_ = new_uuid7()

        async def operation() -> TaxonomyRead:
            resolved_slug = payload.slug or await self._allocate_unique_slug_in_lock(
                payload.name,
                target=kind,
                fallback_id=id_,
            )
            if kind == "categories":
                row: TaxonomyModel = Category(
                    id=id_,
                    name=payload.name,
                    slug=resolved_slug,
                    color_theme=payload.color_theme.value if payload.color_theme else None,
                    sort_order=payload.sort_order,
                    revision=1,
                )
            else:
                row = Tag(
                    id=id_,
                    name=payload.name,
                    slug=resolved_slug,
                    sort_order=payload.sort_order,
                    is_featured=bool(payload.is_featured),
                    revision=1,
                )
            if not await self._repository.claim_address(kind, resolved_slug, row.id):
                raise AppException(
                    status_code=409,
                    code=ErrorCode.BLOG_IDENTITY_CONFLICT,
                    message="该网址或历史地址已被占用",
                )
            self._repository.add(row)
            await self._repository.flush()
            return _to_taxonomy_read(row)

        return await self._write(f"{kind}:create", kind, id_, {"created": True}, operation)

    async def open_update_taxonomy(
        self,
        kind: TaxonomyName,
        id_: uuid.UUID,
        payload: OpenTaxonomyWrite,
    ) -> TaxonomyRead:
        """通过开放接口权威覆盖更新分类或标签，免传修订号并保留历史地址跳转。"""
        self._validate_open_taxonomy_kind(kind, payload)

        async def operation() -> TaxonomyRead:
            rows = await self._require_taxonomy(kind, [id_], lock=True)
            row = rows[0]
            target_slug = payload.slug or row.slug
            if not await self._repository.claim_address(kind, target_slug, row.id):
                raise AppException(
                    status_code=409,
                    code=ErrorCode.BLOG_IDENTITY_CONFLICT,
                    message="该网址或历史地址已被占用",
                )
            row.name = payload.name
            row.slug = target_slug
            row.sort_order = payload.sort_order
            if isinstance(row, Category):
                row.color_theme = payload.color_theme.value if payload.color_theme else None
            elif payload.is_featured is not None:
                row.is_featured = payload.is_featured
            row.revision += 1
            row.updated_at = datetime.now(UTC)
            await self._repository.flush()
            return _to_taxonomy_read(row)

        fields = (
            ["name", "slug", "color_theme", "sort_order"]
            if kind == "categories"
            else ["name", "slug", "sort_order", "is_featured"]
        )
        return await self._write(f"{kind}:update", kind, id_, {"fields": fields}, operation)

    async def open_delete_taxonomy(self, kind: TaxonomyName, id_: uuid.UUID) -> BlogBatchResult:
        """通过开放接口在单步写锁事务内解除文章关联并删除分类或标签。"""

        async def operation() -> BlogBatchResult:
            await self._require_taxonomy(kind, [id_], lock=True)
            affected = await self._repository.affected_posts(kind, [id_])
            now = datetime.now(UTC)
            for post in affected:
                if kind == "categories":
                    post.category_id = None
                post.revision += 1
                post.updated_at = now
            await self._repository.delete_taxonomy(kind, [id_])
            return BlogBatchResult(completed_count=1, target_ids=[id_])

        return await self._write(f"{kind}:delete", kind, id_, {"target_ids": [str(id_)]}, operation)

    async def open_ensure_tags(self, payload: OpenTagsEnsureInput) -> list[TaxonomyRead]:
        """按名称批量匹配已有标签，自动创建缺失标签并按输入顺序返回完整标签列表。"""

        async def operation() -> list[TaxonomyRead]:
            existing = await self._repository.tags_by_names(payload.names, lock=True)
            by_name: dict[str, Tag] = {row.name: row for row in existing}
            allocated_slugs: set[str] = set()
            created_any = False
            for name in payload.names:
                if name in by_name:
                    continue
                tag_id = new_uuid7()
                resolved_slug = await self._allocate_unique_slug_in_lock(
                    name,
                    target="tags",
                    fallback_id=tag_id,
                    extra_taken=allocated_slugs,
                )
                allocated_slugs.add(resolved_slug)
                tag = Tag(
                    id=tag_id,
                    name=name,
                    slug=resolved_slug,
                    sort_order=0,
                    is_featured=False,
                    revision=1,
                )
                if not await self._repository.claim_address("tags", resolved_slug, tag.id):
                    raise AppException(
                        status_code=409,
                        code=ErrorCode.BLOG_IDENTITY_CONFLICT,
                        message="标签网址标识发生冲突，请重试",
                    )
                self._repository.add(tag)
                by_name[name] = tag
                created_any = True
            if created_any:
                await self._repository.flush()
            return [_to_taxonomy_read(by_name[name]) for name in payload.names]

        return await self._write("tags:create", "tags_batch", None, {"names_count": len(payload.names)}, operation)
