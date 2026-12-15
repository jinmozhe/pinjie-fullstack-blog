"""为资产表增加 WebP 缩略图元数据列。

Revision ID: 20261215_01
Revises: 20260909_01
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261215_01"
down_revision: str | None = "20260909_01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "assets",
        sa.Column("thumb_file_key", sa.String(length=500), nullable=True, comment="缩略图存储相对文件键"),
    )
    op.add_column(
        "assets",
        sa.Column("thumb_url", sa.String(length=1000), nullable=True, comment="缩略图公开访问 URL 或站内路径"),
    )
    op.add_column(
        "assets",
        sa.Column("thumb_file_size", sa.BigInteger(), nullable=True, comment="缩略图文件字节数"),
    )
    op.create_unique_constraint("uq_assets_thumb_file_key", "assets", ["thumb_file_key"])
    op.create_check_constraint(
        "ck_assets_thumb_file_size_positive",
        "assets",
        "thumb_file_size IS NULL OR thumb_file_size > 0",
    )


def downgrade() -> None:
    op.drop_constraint("ck_assets_thumb_file_size_positive", "assets", type_="check")
    op.drop_constraint("uq_assets_thumb_file_key", "assets", type_="unique")
    op.drop_column("assets", "thumb_file_size")
    op.drop_column("assets", "thumb_url")
    op.drop_column("assets", "thumb_file_key")
