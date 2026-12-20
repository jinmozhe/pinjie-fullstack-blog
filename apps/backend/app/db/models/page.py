import uuid

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, SoftDeleteMixin, TimestampMixin, UUIDPrimaryKeyMixin


class Page(UUIDPrimaryKeyMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "pages"
    __table_args__ = (
        UniqueConstraint("slug", name="uq_pages_slug"),
        UniqueConstraint("slot", name="uq_pages_slot"),
        CheckConstraint("slot IS NULL OR slot = 'about'", name="ck_pages_slot"),
        CheckConstraint("revision > 0", name="ck_pages_revision"),
        CheckConstraint("status IN ('public','hidden')", name="ck_pages_status"),
        CheckConstraint("jsonb_typeof(keywords) = 'array'", name="ck_pages_keywords"),
        {"comment": "独立单页面"},
    )
    slot: Mapped[str | None] = mapped_column(String(16), comment="仅初始化的关于页占用导航位置")
    slug: Mapped[str] = mapped_column(String(120), comment="当前地址")
    title: Mapped[str] = mapped_column(String(200), comment="页面标题")
    keywords: Mapped[list[str]] = mapped_column(JSONB, comment="页面关键词")
    description: Mapped[str] = mapped_column(String(500), comment="手填简述")
    generated_summary: Mapped[str] = mapped_column(String(200), comment="正文摘要")
    show_title: Mapped[bool] = mapped_column(Boolean, comment="自动显示标题")
    html_content: Mapped[str] = mapped_column(Text, comment="管理员 HTML 源码")
    rendered_html: Mapped[str] = mapped_column(Text, comment="受控展示片段")
    status: Mapped[str] = mapped_column(String(16), comment="公开或隐藏")
    revision: Mapped[int] = mapped_column(comment="并发写入版本")


class PageAddress(Base):
    __tablename__ = "page_redirects"
    __table_args__ = ({"comment": "当前与历史地址统一占用，按页面 ID 直达当前地址"},)
    slug: Mapped[str] = mapped_column(String(120), primary_key=True)
    page_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pages.id", ondelete="RESTRICT"))


class PageAsset(Base):
    __tablename__ = "page_assets"
    __table_args__ = (Index("ix_page_assets_asset", "asset_id"), {"comment": "单页面正文图片引用"})
    page_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pages.id", ondelete="RESTRICT"), primary_key=True)
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="RESTRICT"), primary_key=True)
