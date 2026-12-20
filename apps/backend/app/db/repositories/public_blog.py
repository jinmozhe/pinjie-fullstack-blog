"""请求时读取公开内容的只读模型，所有入口包含相同的可见性过滤。"""

import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import cast
from zoneinfo import ZoneInfo

from sqlalchemy import String, and_, case, func, literal, or_, select
from sqlalchemy import cast as sa_cast
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer
from sqlalchemy.sql.elements import ColumnElement

from app.db.models import Category, Post, PostTag, Tag
from app.db.models.blog import TaxonomyAddress
from app.db.repositories.blog import TaxonomyModel, TaxonomyName

SHANGHAI_TZ = ZoneInfo("Asia/Shanghai")


def public_post_predicates() -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    return Post.status == "public", Post.deleted_at.is_(None)


def weekly_rotation_seed(category_slug: str, *, now: datetime | None = None) -> str:
    """生成基于北京时间 ISO 周数的确定性轮换种子，确保同分类一周内稳定、跨周自动换新。"""
    current = (now or datetime.now(SHANGHAI_TZ)).astimezone(SHANGHAI_TZ)
    iso = current.isocalendar()
    return f"{category_slug}:{iso.year}-W{iso.week:02d}:"


class PublicBlogRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def old_address(self, kind: TaxonomyName, slug: str) -> str | None:
        model = Category if kind == "categories" else Tag
        rows = await self._session.scalars(
            select(model.slug)
            .join(TaxonomyAddress, TaxonomyAddress.owner_id == model.id)
            .where(TaxonomyAddress.kind == kind, TaxonomyAddress.slug == slug, model.slug != slug)
        )
        return rows.one_or_none()

    async def selected_titles(
        self, kind: TaxonomyName, selections: dict[uuid.UUID, list[str]]
    ) -> dict[tuple[uuid.UUID, str], str]:
        slugs = {slug for items in selections.values() for slug in items}
        if not slugs:
            return {}
        owner_ids = list(selections)
        if kind == "tags":
            tags = (
                select(PostTag.tag_id, Post.slug, Post.title)
                .join(Post, PostTag.post_id == Post.id)
                .where(PostTag.tag_id.in_(owner_ids), *public_post_predicates(), Post.slug.in_(slugs))
            )
            return {(owner, slug): title for owner, slug, title in await self._session.execute(tags)}
        categories = select(Post.category_id, Post.slug, Post.title).where(
            Post.category_id.in_(owner_ids), *public_post_predicates(), Post.slug.in_(slugs)
        )
        return {(owner, slug): title for owner, slug, title in await self._session.execute(categories) if owner}

    async def list_posts(
        self, *, page: int, page_size: int, q: str, category: str | None, tag: str | None
    ) -> tuple[list[Post], int]:
        filters = list(public_post_predicates())
        if q:
            summary = func.coalesce(Post.generated_summary, Post.summary)
            filters.append(or_(Post.title.icontains(q, autoescape=True), summary.icontains(q, autoescape=True)))
        if category:
            filters.append(Post.category_id.in_(select(Category.id).where(Category.slug == category)))
        if tag:
            filters.append(
                Post.id.in_(select(PostTag.post_id).join(Tag, Tag.id == PostTag.tag_id).where(Tag.slug == tag))
            )
        total = int((await self._session.scalars(select(func.count()).select_from(Post).where(*filters))).one())
        rows = await self._session.scalars(
            select(Post)
            .options(defer(Post.markdown))
            .where(*filters)
            .order_by(Post.published_at.desc(), Post.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return list(rows), total

    async def home_posts(self, *, page: int, page_size: int) -> tuple[Post | None, list[Post], list[Post], int]:
        """按文章类型分别读取公开最新 1 篇置顶、最新至多 2 篇推荐及普通文章分页。"""
        base_filters = public_post_predicates()
        pinned = (
            await self._session.scalars(
                select(Post)
                .options(defer(Post.markdown))
                .where(*base_filters, Post.post_type == "pinned")
                .order_by(Post.published_at.desc(), Post.id.desc())
                .limit(1)
            )
        ).one_or_none()
        recommended = list(
            await self._session.scalars(
                select(Post)
                .options(defer(Post.markdown))
                .where(*base_filters, Post.post_type == "recommended")
                .order_by(Post.published_at.desc(), Post.id.desc())
                .limit(2)
            )
        )
        normal_filters = (*base_filters, Post.post_type == "normal")
        total = int((await self._session.scalars(select(func.count()).select_from(Post).where(*normal_filters))).one())
        latest = list(
            await self._session.scalars(
                select(Post)
                .options(defer(Post.markdown))
                .where(*normal_filters)
                .order_by(Post.published_at.desc(), Post.id.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        return pinned, recommended, latest, total

    async def get_post(self, slug: str) -> Post | None:
        return (
            await self._session.scalars(select(Post).where(*public_post_predicates(), Post.slug == slug))
        ).one_or_none()

    async def adjacent_posts(self, post: Post) -> tuple[Post | None, Post | None]:
        """查询同分类内（无分类时回退全站）按首次发布时间紧邻的上一篇（更新）与下一篇（更早）。"""
        filters: list[ColumnElement[bool]] = list(public_post_predicates())
        if post.category_id is not None:
            filters.append(Post.category_id == post.category_id)
        prev_post = (
            await self._session.scalars(
                select(Post)
                .options(defer(Post.markdown))
                .where(
                    *filters,
                    or_(
                        Post.published_at > post.published_at,
                        and_(Post.published_at == post.published_at, Post.id > post.id),
                    ),
                )
                .order_by(Post.published_at.asc(), Post.id.asc())
                .limit(1)
            )
        ).one_or_none()
        next_post = (
            await self._session.scalars(
                select(Post)
                .options(defer(Post.markdown))
                .where(
                    *filters,
                    or_(
                        Post.published_at < post.published_at,
                        and_(Post.published_at == post.published_at, Post.id < post.id),
                    ),
                )
                .order_by(Post.published_at.desc(), Post.id.desc())
                .limit(1)
            )
        ).one_or_none()
        return prev_post, next_post

    async def related_posts(
        self,
        post: Post,
        *,
        limit: int = 3,
        prefer_exclude_ids: Sequence[uuid.UUID] = (),
    ) -> list[Post]:
        """查询相关阅读：优先排除相邻文章（不足时补回），按共同标签数、同分类、发布时间与 ID 倒序取前 limit 篇。"""
        if limit <= 0:
            return []
        tag_ids = list(await self._session.scalars(select(PostTag.tag_id).where(PostTag.post_id == post.id)))
        statement = select(Post).options(defer(Post.markdown)).where(*public_post_predicates(), Post.id != post.id)
        if tag_ids:
            tag_overlap = (
                select(
                    PostTag.post_id.label("post_id"),
                    func.count(PostTag.tag_id).label("shared_tags"),
                )
                .where(PostTag.tag_id.in_(tag_ids))
                .group_by(PostTag.post_id)
                .subquery()
            )
            statement = statement.outerjoin(tag_overlap, tag_overlap.c.post_id == Post.id)
            shared_tags_expr: ColumnElement[int] = func.coalesce(tag_overlap.c.shared_tags, 0)
        else:
            shared_tags_expr = literal(0)

        same_category_expr: ColumnElement[int] = (
            case((Post.category_id == post.category_id, 1), else_=0) if post.category_id is not None else literal(0)
        )
        exclude_ids = tuple(dict.fromkeys(prefer_exclude_ids))
        is_adjacent_expr: ColumnElement[int] = (
            case((Post.id.in_(exclude_ids), 1), else_=0) if exclude_ids else literal(0)
        )
        rows = await self._session.scalars(
            statement.order_by(
                is_adjacent_expr.asc(),
                shared_tags_expr.desc(),
                same_category_expr.desc(),
                Post.published_at.desc(),
                Post.id.desc(),
            ).limit(limit)
        )
        return list(rows)

    async def sidebar_posts(
        self,
        post: Post,
        *,
        limit: int = 6,
        exclude_ids: Sequence[uuid.UUID] = (),
    ) -> list[Post]:
        """查询详情页右侧同类文章：严格排除当前文与本页已展示文章，同分类优先且不区分文章类型，按当前文章 slug 固定哈希排序。"""
        if limit <= 0:
            return []
        excluded = tuple(dict.fromkeys((post.id, *exclude_ids)))
        tag_ids = list(await self._session.scalars(select(PostTag.tag_id).where(PostTag.post_id == post.id)))
        statement = (
            select(Post).options(defer(Post.markdown)).where(*public_post_predicates(), Post.id.notin_(excluded))
        )
        if tag_ids:
            tag_overlap = (
                select(
                    PostTag.post_id.label("post_id"),
                    func.count(PostTag.tag_id).label("shared_tags"),
                )
                .where(PostTag.tag_id.in_(tag_ids))
                .group_by(PostTag.post_id)
                .subquery()
            )
            statement = statement.outerjoin(tag_overlap, tag_overlap.c.post_id == Post.id)
            shared_tags_expr: ColumnElement[int] = func.coalesce(tag_overlap.c.shared_tags, 0)
        else:
            shared_tags_expr = literal(0)

        if post.category_id is not None:
            same_category_expr: ColumnElement[int] = case((Post.category_id == post.category_id, 1), else_=0)
            fallback_shared_tags_expr: ColumnElement[int] = case(
                (Post.category_id == post.category_id, 0),
                else_=shared_tags_expr,
            )
        else:
            same_category_expr = literal(0)
            fallback_shared_tags_expr = shared_tags_expr

        seed_prefix = f"{post.slug}:"
        stable_hash_expr = func.md5(func.concat(literal(seed_prefix), sa_cast(Post.id, String)))

        rows = await self._session.scalars(
            statement.order_by(
                same_category_expr.desc(),
                fallback_shared_tags_expr.desc(),
                stable_hash_expr.asc(),
                Post.id.asc(),
            ).limit(limit)
        )
        return list(rows)

    async def taxonomy(
        self,
        kind: TaxonomyName,
        *,
        page: int,
        page_size: int,
        slug: str | None = None,
        category_slug: str | None = None,
        include_empty: bool = False,
        featured_only: bool = False,
    ) -> tuple[list[tuple[TaxonomyModel, int]], int]:
        model = Category if kind == "categories" else Tag
        if kind == "categories":
            counts = (
                select(Post.category_id.label("taxonomy_id"), func.count().label("post_count"))
                .where(*public_post_predicates())
                .group_by(Post.category_id)
            ).subquery()
        elif category_slug is not None:
            counts = (
                select(PostTag.tag_id.label("taxonomy_id"), func.count().label("post_count"))
                .join(Post, Post.id == PostTag.post_id)
                .join(Category, Category.id == Post.category_id)
                .where(*public_post_predicates(), Category.slug == category_slug)
                .group_by(PostTag.tag_id)
            ).subquery()
        else:
            counts = (
                select(PostTag.tag_id.label("taxonomy_id"), func.count().label("post_count"))
                .join(Post, Post.id == PostTag.post_id)
                .where(*public_post_predicates())
                .group_by(PostTag.tag_id)
            ).subquery()
        if kind == "categories" and include_empty:
            statement = select(model, func.coalesce(counts.c.post_count, 0).label("post_count")).outerjoin(
                counts, model.id == counts.c.taxonomy_id
            )
        else:
            statement = select(model, counts.c.post_count).join(counts, model.id == counts.c.taxonomy_id)
        if slug is not None:
            statement = statement.where(model.slug == slug)
        if featured_only and kind == "tags":
            statement = statement.where(Tag.is_featured.is_(True))
        total = int((await self._session.scalars(select(func.count()).select_from(statement.subquery()))).one())
        ordered = (
            statement.order_by(counts.c.post_count.desc(), model.sort_order.asc(), model.name.asc(), model.id.asc())
            if kind == "tags" and category_slug is not None
            else statement.order_by(model.sort_order.asc(), model.name.asc(), model.id.asc())
        )
        rows = await self._session.execute(ordered.offset((page - 1) * page_size).limit(page_size))
        return [(cast(TaxonomyModel, row[0]), int(row[1])) for row in rows], total

    async def get_category_by_slug(self, slug: str) -> Category | None:
        return (await self._session.scalars(select(Category).where(Category.slug == slug))).one_or_none()

    async def cross_category_recommendations(
        self,
        category: Category,
        *,
        limit: int = 6,
        now: datetime | None = None,
    ) -> list[Post]:
        """按周确定性轮换查询跨栏推荐：排除当前分类，优先普通文章、共同标签跨分类文章与有分类归属文章。"""
        if limit <= 0:
            return []
        category_tag_ids = list(
            await self._session.scalars(
                select(PostTag.tag_id)
                .distinct()
                .join(Post, Post.id == PostTag.post_id)
                .where(*public_post_predicates(), Post.category_id == category.id)
            )
        )
        statement = (
            select(Post)
            .options(defer(Post.markdown))
            .where(*public_post_predicates(), Post.category_id.is_distinct_from(category.id))
        )
        if category_tag_ids:
            tag_overlap = (
                select(
                    PostTag.post_id.label("post_id"),
                    func.count(PostTag.tag_id).label("shared_tags"),
                )
                .where(PostTag.tag_id.in_(category_tag_ids))
                .group_by(PostTag.post_id)
                .subquery()
            )
            statement = statement.outerjoin(tag_overlap, tag_overlap.c.post_id == Post.id)
            shared_tags_expr: ColumnElement[int] = func.coalesce(tag_overlap.c.shared_tags, 0)
        else:
            shared_tags_expr = literal(0)

        is_home_highlighted_expr: ColumnElement[int] = case((Post.post_type == "normal", 0), else_=1)
        has_other_category_expr: ColumnElement[int] = case((Post.category_id.is_not(None), 1), else_=0)
        seed_prefix = weekly_rotation_seed(category.slug, now=now)
        rotation_hash_expr = func.md5(func.concat(literal(seed_prefix), sa_cast(Post.id, String)))

        rows = await self._session.scalars(
            statement.order_by(
                is_home_highlighted_expr.asc(),
                shared_tags_expr.desc(),
                has_other_category_expr.desc(),
                rotation_hash_expr.asc(),
                Post.id.asc(),
            ).limit(limit)
        )
        return list(rows)
