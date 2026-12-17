"""为博客文章表增加文章类型字段（普通、置顶、推荐）、取值约束与读取索引。

Revision ID: 20261217_01
Revises: 20261216_02
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261217_01"
down_revision: str | None = "20261216_02"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_POST_TYPE_CONSTRAINT = "ck_posts_post_type"
_POST_TYPE_CHECK_SQL = "post_type IN ('normal', 'pinned', 'recommended')"
_POST_TYPE_INDEX = "ix_posts_type_reading"


def upgrade() -> None:
    op.add_column(
        "posts",
        sa.Column(
            "post_type",
            sa.String(length=16),
            nullable=False,
            server_default="normal",
            comment="文章类型：normal 普通、pinned 置顶、recommended 推荐",
        ),
    )
    op.create_check_constraint(_POST_TYPE_CONSTRAINT, "posts", _POST_TYPE_CHECK_SQL)
    op.create_index(
        _POST_TYPE_INDEX,
        "posts",
        ["deleted_at", "status", "post_type", "published_at", "id"],
    )


def downgrade() -> None:
    op.drop_index(_POST_TYPE_INDEX, table_name="posts")
    op.drop_constraint(_POST_TYPE_CONSTRAINT, "posts", type_="check")
    op.drop_column("posts", "post_type")
