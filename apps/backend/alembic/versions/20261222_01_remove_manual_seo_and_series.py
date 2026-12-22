"""移除文章、分类与标签的手动 SEO 扩展及主题分享图列。"""

from alembic import op

revision = "20261222_01"
down_revision = "20261220_02"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("posts", "categories", "tags"):
        op.drop_constraint(f"ck_{name}_seo", name, type_="check")
        op.drop_column(name, "seo")
    for name in ("categories", "tags"):
        op.drop_column(name, "share_asset_id")


def downgrade() -> None:
    raise RuntimeError("自动降级无法恢复已删除的手动 SEO 与分享图列，请前向修复或使用经过核验的备份")
