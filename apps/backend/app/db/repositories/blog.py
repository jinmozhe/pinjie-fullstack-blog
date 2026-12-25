import uuid
from datetime import datetime
from typing import Literal, cast

from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.db.models import Category, CoverGeneration, Post, PostAsset, PostTag, Tag
from app.db.models.blog import TaxonomyAddress

TaxonomyModel = Category | Tag
TaxonomyName = Literal["categories", "tags"]
SlugTargetName = Literal["posts", "categories", "tags"]


def _escape_like(value: str) -> str:
    """转义 LIKE 通配符，防止下划线或百分号被数据库当作模糊匹配。"""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class BlogRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def reserve_generation(
        self, actor_id: uuid.UUID, operation_id: uuid.UUID, *, deadline: datetime, model: str, size: str
    ) -> uuid.UUID | None:
        statement = (
            insert(CoverGeneration)
            .values(
                actor_id=actor_id, operation_id=operation_id, deadline=deadline, state="pending", model=model, size=size
            )
            .on_conflict_do_nothing(constraint="uq_cover_generations_operation")
            .returning(CoverGeneration.id)
        )
        return (await self.session.execute(statement)).scalar_one_or_none()

    async def generation(
        self, actor_id: uuid.UUID, operation_id: uuid.UUID, *, lock: bool = False
    ) -> CoverGeneration | None:
        query = select(CoverGeneration).where(
            CoverGeneration.actor_id == actor_id, CoverGeneration.operation_id == operation_id
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        return (await self.session.scalars(query)).one_or_none()

    async def lock_content(self) -> None:
        # A single writer owns taxonomy membership and post revision changes.
        # Asset writers use their own row locks and never wait on this lock.
        await self.session.execute(select(func.set_config("lock_timeout", "5000", True)))
        await self.session.execute(select(func.pg_advisory_xact_lock(20260909, 1)))

    def add(self, entity: Post | Category | Tag) -> None:
        self.session.add(entity)

    async def flush(self) -> None:
        await self.session.flush()

    async def get_post(self, post_id: uuid.UUID, *, lock: bool = False) -> Post | None:
        query = select(Post).where(Post.id == post_id).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        return (await self.session.scalars(query)).one_or_none()

    async def posts_by_ids(self, ids: list[uuid.UUID], *, lock: bool = False) -> list[Post]:
        query = select(Post).where(Post.id.in_(ids)).order_by(Post.id).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        return list(await self.session.scalars(query))

    async def list_posts(
        self,
        *,
        page: int,
        page_size: int,
        deleted: bool,
        status: str | None,
        post_type: str | None = None,
        category_id: uuid.UUID | None,
        tag_id: uuid.UUID | None,
        published_from: datetime | None,
        published_until: datetime | None,
        slug: str | None = None,
    ) -> tuple[list[Post], int]:
        filters: list[ColumnElement[bool]] = [Post.deleted_at.is_not(None) if deleted else Post.deleted_at.is_(None)]
        if status:
            filters.append(Post.status == status)
        if post_type:
            filters.append(Post.post_type == post_type)
        if category_id:
            filters.append(Post.category_id == category_id)
        if tag_id:
            filters.append(Post.id.in_(select(PostTag.post_id).where(PostTag.tag_id == tag_id)))
        if slug:
            filters.append(Post.slug == slug)
        if published_from:
            filters.append(Post.published_at >= published_from)
        if published_until:
            filters.append(Post.published_at < published_until)
        total = await self.session.scalar(select(func.count()).select_from(Post).where(*filters))
        posts = await self.session.scalars(
            select(Post)
            .where(*filters)
            .order_by(Post.published_at.desc(), Post.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return list(posts), int(total or 0)

    async def taxonomy(self, kind: TaxonomyName, ids: list[uuid.UUID], *, lock: bool = False) -> list[TaxonomyModel]:
        model: type[Category] | type[Tag] = Category if kind == "categories" else Tag
        query = select(model).where(model.id.in_(ids)).order_by(model.id).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        # SQLAlchemy widens the selected union to Base; model is restricted above.
        return [cast(TaxonomyModel, row) for row in await self.session.scalars(query)]

    async def tags_by_names(self, names: list[str], *, lock: bool = False) -> list[Tag]:
        """按精确名称集合批量读取现有标签，供开放接口按名称对齐使用。"""
        if not names:
            return []
        query = select(Tag).where(Tag.name.in_(names)).order_by(Tag.id).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        return list(await self.session.scalars(query))

    async def list_taxonomy(
        self,
        kind: TaxonomyName,
        *,
        page: int,
        page_size: int,
        is_featured: bool | None = None,
    ) -> tuple[list[TaxonomyModel], int]:
        model: type[Category] | type[Tag] = Category if kind == "categories" else Tag
        filters: list[ColumnElement[bool]] = []
        if kind == "tags" and is_featured is not None:
            filters.append(Tag.is_featured.is_(is_featured))
        total = await self.session.scalar(select(func.count()).select_from(model).where(*filters))
        rows = await self.session.scalars(
            select(model)
            .where(*filters)
            .order_by(model.sort_order.asc(), model.name.asc(), model.id.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return [cast(TaxonomyModel, row) for row in rows], int(total or 0)

    async def tags_for_posts(self, ids: list[uuid.UUID]) -> dict[uuid.UUID, list[Tag]]:
        rows = await self.session.execute(
            select(PostTag.post_id, Tag)
            .join(Tag, Tag.id == PostTag.tag_id)
            .where(PostTag.post_id.in_(ids))
            .order_by(Tag.sort_order.asc(), Tag.name.asc(), Tag.id.asc())
        )
        result: dict[uuid.UUID, list[Tag]] = {}
        for post_id, tag in rows:
            result.setdefault(post_id, []).append(tag)
        return result

    async def asset_ids(self, post_id: uuid.UUID) -> list[uuid.UUID]:
        return list(await self.session.scalars(select(PostAsset.asset_id).where(PostAsset.post_id == post_id)))

    async def replace_tags(self, post_id: uuid.UUID, tag_ids: list[uuid.UUID]) -> None:
        await self.session.execute(delete(PostTag).where(PostTag.post_id == post_id))
        self.session.add_all(PostTag(post_id=post_id, tag_id=tag_id) for tag_id in tag_ids)

    async def replace_assets(self, post_id: uuid.UUID, asset_ids: list[uuid.UUID]) -> None:
        await self.session.execute(delete(PostAsset).where(PostAsset.post_id == post_id))
        self.session.add_all(PostAsset(post_id=post_id, asset_id=asset_id) for asset_id in asset_ids)

    async def affected_posts(self, kind: TaxonomyName, ids: list[uuid.UUID]) -> list[Post]:
        predicate = (
            Post.category_id.in_(ids)
            if kind == "categories"
            else Post.id.in_(select(PostTag.post_id).where(PostTag.tag_id.in_(ids)))
        )
        return list(
            await self.session.scalars(
                select(Post).where(predicate).order_by(Post.id).execution_options(populate_existing=True)
            )
        )

    async def delete_taxonomy(self, kind: TaxonomyName, ids: list[uuid.UUID]) -> None:
        if kind == "tags":
            await self.session.execute(delete(PostTag).where(PostTag.tag_id.in_(ids)))
        await self.session.flush()
        model = Category if kind == "categories" else Tag
        await self.session.execute(delete(model).where(model.id.in_(ids)))

    async def claim_address(self, kind: TaxonomyName, slug: str, owner: uuid.UUID) -> bool:
        address = await self.session.get(TaxonomyAddress, (kind, slug))
        if address is not None:
            return address.owner_id == owner
        self.session.add(TaxonomyAddress(kind=kind, slug=slug, owner_id=owner))
        return True

    async def publication_warnings(self, title: str, post_id: uuid.UUID | None, links: frozenset[str]) -> list[str]:
        warnings = []
        if title and await self.session.scalar(
            select(Post.id).where(Post.title == title, Post.deleted_at.is_(None), Post.id != post_id).limit(1)
        ):
            warnings.append("已有同名文章，请核对标题。")
        if links:
            existing = set(
                await self.session.scalars(
                    select(Post.slug).where(Post.slug.in_(links), Post.status == "public", Post.deleted_at.is_(None))
                )
            )
            if missing := links - existing:
                warnings.append("找不到公开文章，请核对链接：" + "、".join(sorted(missing)[:10]))
        return warnings

    async def existing_slugs(
        self,
        target: SlugTargetName,
        *,
        exact_candidates: list[str],
        prefix: str,
        exclude_id: uuid.UUID | None = None,
    ) -> set[str]:
        """查找候选或递增后缀冲突，覆盖回收站文章及分类标签历史地址。"""
        model: type[Post] | type[Category] | type[Tag] = (
            Post if target == "posts" else Category if target == "categories" else Tag
        )
        pattern = f"{_escape_like(prefix)}%"
        condition = or_(model.slug.in_(exact_candidates), model.slug.like(pattern, escape="\\"))
        query = select(model.slug).where(condition)
        if exclude_id is not None:
            query = query.where(model.id != exclude_id)
        taken = set(await self.session.scalars(query))
        if target != "posts":
            history = select(TaxonomyAddress.slug).where(
                TaxonomyAddress.kind == target,
                or_(TaxonomyAddress.slug.in_(exact_candidates), TaxonomyAddress.slug.like(pattern, escape="\\")),
            )
            if exclude_id is not None:
                history = history.where(TaxonomyAddress.owner_id != exclude_id)
            taken.update(await self.session.scalars(history))
        return taken
