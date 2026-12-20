"""博客当前内容及其关联，不保存历史正文。"""

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .base import Base, SoftDeleteMixin, TimestampMixin, UUIDPrimaryKeyMixin


class CoverGeneration(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "cover_generations"
    __table_args__ = (
        UniqueConstraint("actor_id", "operation_id", name="uq_cover_generations_operation"),
        CheckConstraint("state IN ('pending', 'unknown', 'succeeded')", name="ck_cover_generations_state"),
        {"comment": "封面生图操作确认记录，不保存正文或提示词"},
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(comment="发起管理员")
    operation_id: Mapped[uuid.UUID] = mapped_column(comment="单次操作标识")
    state: Mapped[str] = mapped_column(String(16), comment="本地确认状态")
    deadline: Mapped[datetime] = mapped_column(DateTime(timezone=True), comment="超期未确认视为结果未知")
    model: Mapped[str] = mapped_column(String(120), comment="请求模型")
    size: Mapped[str] = mapped_column(String(32), comment="请求尺寸")
    cropped: Mapped[bool | None] = mapped_column(comment="是否执行裁切")
    asset_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("assets.id", ondelete="SET NULL"), comment="结果资产")


class TaxonomyAddress(Base):
    __tablename__ = "taxonomy_addresses"
    __table_args__ = (
        CheckConstraint("kind IN ('categories', 'tags')", name="ck_taxonomy_addresses_kind"),
        {"comment": "分类和标签永久地址登记，删除目标后继续保留原归属"},
    )
    kind: Mapped[str] = mapped_column(String(12), primary_key=True, comment="分类或标签")
    slug: Mapped[str] = mapped_column(String(120), primary_key=True, comment="当前或历史标识")
    owner_id: Mapped[uuid.UUID] = mapped_column(comment="原始对象编号，删除后不释放地址")


class SearchFields:
    seo: Mapped[dict[str, object]] = mapped_column(JSONB, default=dict, server_default="{}", comment="搜索与分享设置")


class TopicFields(SearchFields):
    share_asset_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("assets.id", ondelete="RESTRICT"), comment="主题分享图片引用"
    )


class Category(TopicFields, UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "categories"
    __table_args__ = (
        UniqueConstraint("name", name="uq_categories_name"),
        UniqueConstraint("slug", name="uq_categories_slug"),
        CheckConstraint("jsonb_typeof(seo) = 'object'", name="ck_categories_seo"),
        CheckConstraint("revision > 0", name="ck_categories_revision"),
        CheckConstraint("sort_order >= -9999 AND sort_order <= 9999", name="ck_categories_sort_order"),
        CheckConstraint(
            "color_theme IS NULL OR color_theme IN ('ink_blue', 'terracotta', 'jade_teal', 'amber_ochre', 'moss_olive', 'rose_clay')",
            name="ck_categories_color_theme",
        ),
        Index("ix_categories_sort_order", "sort_order", "name", "id"),
        {"comment": "博客文章分类，每篇文章最多一个分类"},
    )
    name: Mapped[str] = mapped_column(String(80), comment="分类名称")
    slug: Mapped[str] = mapped_column(String(120), comment="分类唯一标识")
    color_theme: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
        default=None,
        comment="预设分类配色主题标识，为空时由公开站按默认规则回退",
    )
    sort_order: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default="0",
        comment="排序值，数字越小越靠前",
    )
    revision: Mapped[int] = mapped_column(Integer, default=1, comment="并发修改校验号")


class Tag(TopicFields, UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "tags"
    __table_args__ = (
        UniqueConstraint("name", name="uq_tags_name"),
        UniqueConstraint("slug", name="uq_tags_slug"),
        CheckConstraint("jsonb_typeof(seo) = 'object'", name="ck_tags_seo"),
        CheckConstraint("revision > 0", name="ck_tags_revision"),
        CheckConstraint("sort_order >= -9999 AND sort_order <= 9999", name="ck_tags_sort_order"),
        Index("ix_tags_sort_order", "sort_order", "name", "id"),
        Index("ix_tags_featured_sort", "is_featured", "sort_order", "name", "id"),
        {"comment": "博客文章标签"},
    )
    name: Mapped[str] = mapped_column(String(80), comment="标签名称")
    slug: Mapped[str] = mapped_column(String(120), comment="标签唯一标识")
    sort_order: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default="0",
        comment="排序值，数字越小越靠前",
    )
    is_featured: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        server_default=false(),
        comment="是否推荐到公开站首页展示",
    )
    revision: Mapped[int] = mapped_column(Integer, default=1, comment="并发修改校验号")


class Post(SearchFields, UUIDPrimaryKeyMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "posts"
    __table_args__ = (
        UniqueConstraint("slug", name="uq_posts_slug"),
        CheckConstraint("jsonb_typeof(seo) = 'object'", name="ck_posts_seo"),
        CheckConstraint("status IN ('public', 'hidden')", name="ck_posts_status"),
        CheckConstraint("post_type IN ('normal', 'pinned', 'recommended')", name="ck_posts_post_type"),
        CheckConstraint("revision > 0", name="ck_posts_revision"),
        Index("ix_posts_reading", "deleted_at", "status", "published_at", "id"),
        Index("ix_posts_type_reading", "deleted_at", "status", "post_type", "published_at", "id"),
        Index("ix_posts_category", "category_id"),
        {"comment": "博客当前文章，软删除与公开状态独立"},
    )
    title: Mapped[str] = mapped_column(String(200), comment="文章标题")
    slug: Mapped[str] = mapped_column(String(120), comment="首次发布后固定且回收站继续占用的网址标识")
    summary: Mapped[str] = mapped_column(String(500), default="", comment="可选文章摘要")
    generated_summary: Mapped[str | None] = mapped_column(String(200), comment="未填写人工摘要时生成的公开摘要")
    markdown: Mapped[str] = mapped_column(Text, comment="Markdown 当前正文，不保留历史版本")
    status: Mapped[str] = mapped_column(String(16), default="public", comment="public 公开或 hidden 隐藏")
    post_type: Mapped[str] = mapped_column(
        String(16),
        default="normal",
        server_default="normal",
        comment="文章类型：normal 普通、pinned 置顶、recommended 推荐",
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT"), nullable=True, comment="可空分类"
    )
    cover_asset_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("assets.id", ondelete="RESTRICT"), nullable=True, comment="可空封面资产，删除前必须解除引用"
    )
    published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), comment="服务端生成的首次发布时间，UTC")
    content_updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), comment="文章内容最后实质修改时间，UTC"
    )
    revision: Mapped[int] = mapped_column(Integer, default=1, comment="并发修改校验号，不代表历史版本")


class PostTag(Base):
    __tablename__ = "post_tags"
    __table_args__ = (Index("ix_post_tags_tag", "tag_id"), {"comment": "文章与标签关联，覆盖回收站文章"})
    post_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("posts.id", ondelete="RESTRICT"), primary_key=True)
    tag_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tags.id", ondelete="RESTRICT"), primary_key=True)


class PostAsset(Base):
    __tablename__ = "post_assets"
    __table_args__ = (Index("ix_post_assets_asset", "asset_id"), {"comment": "正文与封面资产引用，隐藏及软删除仍保留"})
    post_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("posts.id", ondelete="RESTRICT"), primary_key=True)
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="RESTRICT"), primary_key=True)
