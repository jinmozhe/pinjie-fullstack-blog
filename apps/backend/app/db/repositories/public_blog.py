"""请求时读取公开内容的只读模型，所有入口包含相同的可见性过滤。"""

import uuid
from collections.abc import Sequence
from typing import cast

from sqlalchemy import and_, case, func, literal, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer
from sqlalchemy.sql.elements import ColumnElement

from app.db.models import Category, Post, PostTag, Tag
from app.db.repositories.blog import TaxonomyModel, TaxonomyName


def public_post_predicates() -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    return Post.status == "public", Post.deleted_at.is_(None)


class PublicBlogRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_posts(
        self, *, page: int, page_size: int, q: str, category: str | None, tag: str | None
    ) -> tuple[list[Post], int]:
        filters = list(public_post_predicates())
        if q:
            filters.append(or_(Post.title.icontains(q, autoescape=True), Post.summary.icontains(q, autoescape=True)))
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

    async def taxonomy(
        self,
        kind: TaxonomyName,
        *,
        page: int,
        page_size: int,
        slug: str | None = None,
        category_slug: str | None = None,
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
        statement = select(model, counts.c.post_count).join(counts, model.id == counts.c.taxonomy_id)
        if slug is not None:
            statement = statement.where(model.slug == slug)
        total = int((await self._session.scalars(select(func.count()).select_from(statement.subquery()))).one())
        ordered = (
            statement.order_by(counts.c.post_count.desc(), model.sort_order.asc(), model.name.asc(), model.id.asc())
            if kind == "tags" and category_slug is not None
            else statement.order_by(model.sort_order.asc(), model.name.asc(), model.id.asc())
        )
        rows = await self._session.execute(ordered.offset((page - 1) * page_size).limit(page_size))
        return [(cast(TaxonomyModel, row[0]), int(row[1])) for row in rows], total
