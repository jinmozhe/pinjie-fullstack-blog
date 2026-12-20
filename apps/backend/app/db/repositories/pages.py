import uuid

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer
from sqlalchemy.sql.elements import ColumnElement

from app.db.models import Page, PageAddress, PageAsset


class PageRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_pages(
        self, *, page: int, page_size: int, deleted: bool = False, status: str | None = None, q: str = ""
    ) -> tuple[list[Page], int]:
        filters: list[ColumnElement[bool]] = [Page.deleted_at.is_not(None) if deleted else Page.deleted_at.is_(None)]
        if status:
            filters.append(Page.status == status)
        if q:
            filters.append(or_(Page.title.icontains(q, autoescape=True), Page.slug.icontains(q, autoescape=True)))
        count = (await self.session.scalars(select(func.count()).select_from(Page).where(*filters))).one()
        query = (
            select(Page)
            .where(*filters)
            .options(defer(Page.html_content), defer(Page.rendered_html))
            .order_by(Page.updated_at.desc(), Page.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return list(await self.session.scalars(query)), count

    async def pages(self, ids: list[uuid.UUID], *, lock: bool = True) -> list[Page]:
        query = select(Page).where(Page.id.in_(ids)).order_by(Page.id).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        return list(await self.session.scalars(query))

    async def public_page(self, slug: str) -> Page | None:
        return (
            await self.session.scalars(
                select(Page)
                .options(defer(Page.html_content))
                .where(Page.status == "public", Page.deleted_at.is_(None), Page.slug == slug)
            )
        ).one_or_none()

    async def location(self, slug: str | None) -> str | None:
        query = select(Page.slug).where(Page.status == "public", Page.deleted_at.is_(None))
        if slug is None:
            query = query.where(Page.slot == "about")
        else:
            query = query.join(PageAddress, PageAddress.page_id == Page.id).where(PageAddress.slug == slug)
        return (await self.session.scalars(query)).one_or_none()

    async def owner(self, slug: str) -> uuid.UUID | None:
        return (await self.session.scalars(select(PageAddress.page_id).where(PageAddress.slug == slug))).one_or_none()

    async def asset_ids(self, page_id: uuid.UUID) -> set[uuid.UUID]:
        return set(await self.session.scalars(select(PageAsset.asset_id).where(PageAsset.page_id == page_id)))

    async def save(self, row: Page, *, register: bool, images: set[uuid.UUID]) -> None:
        self.session.add(row)
        await self.session.flush()
        if register:
            self.session.add(PageAddress(slug=row.slug, page_id=row.id))
        await self.session.execute(delete(PageAsset).where(PageAsset.page_id == row.id))
        self.session.add_all(PageAsset(page_id=row.id, asset_id=i) for i in sorted(images))
        await self.session.flush()
