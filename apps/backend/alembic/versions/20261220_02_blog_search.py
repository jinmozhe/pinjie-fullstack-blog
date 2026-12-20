"""内容修改时间、搜索设置及分类标签历史网址。"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "20261220_02"
down_revision = "20261220_01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    db = op.get_bind()
    if db.scalar(sa.text("SELECT count(*) FROM page_redirects WHERE slug IN ('archives', 'series')")):
        raise RuntimeError("历史单页面地址与归档或专题冲突，请先评审地址迁移方案")
    op.add_column("assets", sa.Column("width", sa.Integer(), comment="转码后主图像素宽度"))
    op.add_column("assets", sa.Column("height", sa.Integer(), comment="转码后主图像素高度"))
    op.create_table(
        "taxonomy_addresses",
        sa.Column("kind", sa.String(12), primary_key=True, comment="分类或标签"),
        sa.Column("slug", sa.String(120), primary_key=True, comment="当前或历史标识"),
        sa.Column("owner_id", sa.Uuid(), nullable=False, comment="原始对象编号，删除后不释放地址"),
        sa.CheckConstraint("kind IN ('categories', 'tags')", name="ck_taxonomy_addresses_kind"),
        comment="分类和标签永久地址登记，删除目标后继续保留原归属",
    )
    for name in ("categories", "tags", "posts"):
        op.add_column(name, sa.Column("seo", JSONB(), nullable=False, server_default="{}", comment="搜索与分享设置"))
        op.create_check_constraint(f"ck_{name}_seo", name, "jsonb_typeof(seo) = 'object'")
        if name != "posts":
            op.add_column(
                name,
                sa.Column(
                    "share_asset_id",
                    sa.Uuid(),
                    sa.ForeignKey("assets.id", ondelete="RESTRICT"),
                    comment="主题分享图片引用",
                ),
            )
            table = sa.table(name, sa.column("slug"), sa.column("id"))
            addresses = sa.table("taxonomy_addresses", sa.column("kind"), sa.column("slug"), sa.column("owner_id"))
            db.execute(
                addresses.insert().from_select(
                    ["kind", "slug", "owner_id"], sa.select(sa.literal(name), table.c.slug, table.c.id)
                )
            )
    op.add_column(
        "posts", sa.Column("content_updated_at", sa.DateTime(timezone=True), comment="文章内容最后实质修改时间，UTC")
    )
    # 历史库无内容版本，只能保留迁移前的公开时间，不能把升级日期当成修订日期。
    db.execute(sa.text("UPDATE posts SET content_updated_at = updated_at"))
    op.alter_column("posts", "content_updated_at", nullable=False, server_default=sa.func.now())


def downgrade() -> None:
    raise RuntimeError("自动降级会丢失历史地址和编辑数据，请前向修复或使用经过核验的备份")
