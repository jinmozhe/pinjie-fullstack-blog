"""为博客分类和标签表增加排序值字段，并为标签表增加首页推荐标记、检查约束与排序索引。

Revision ID: 20261217_02
Revises: 20261217_01
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261217_02"
down_revision: str | None = "20261217_01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CATEGORY_SORT_CHECK = "ck_categories_sort_order"
_TAG_SORT_CHECK = "ck_tags_sort_order"
_SORT_CHECK_SQL = "sort_order >= -9999 AND sort_order <= 9999"
_CATEGORY_SORT_INDEX = "ix_categories_sort_order"
_TAG_SORT_INDEX = "ix_tags_sort_order"
_TAG_FEATURED_INDEX = "ix_tags_featured_sort"


def upgrade() -> None:
    op.add_column(
        "categories",
        sa.Column(
            "sort_order",
            sa.Integer(),
            nullable=False,
            server_default="0",
            comment="排序值，数字越小越靠前",
        ),
    )
    op.create_check_constraint(_CATEGORY_SORT_CHECK, "categories", _SORT_CHECK_SQL)
    op.create_index(_CATEGORY_SORT_INDEX, "categories", ["sort_order", "name", "id"])

    op.add_column(
        "tags",
        sa.Column(
            "sort_order",
            sa.Integer(),
            nullable=False,
            server_default="0",
            comment="排序值，数字越小越靠前",
        ),
    )
    op.add_column(
        "tags",
        sa.Column(
            "is_featured",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
            comment="是否推荐到公开站首页展示",
        ),
    )
    op.create_check_constraint(_TAG_SORT_CHECK, "tags", _SORT_CHECK_SQL)
    op.create_index(_TAG_SORT_INDEX, "tags", ["sort_order", "name", "id"])
    op.create_index(_TAG_FEATURED_INDEX, "tags", ["is_featured", "sort_order", "name", "id"])


def downgrade() -> None:
    op.drop_index(_TAG_FEATURED_INDEX, table_name="tags")
    op.drop_index(_TAG_SORT_INDEX, table_name="tags")
    op.drop_constraint(_TAG_SORT_CHECK, "tags", type_="check")
    op.drop_column("tags", "is_featured")
    op.drop_column("tags", "sort_order")

    op.drop_index(_CATEGORY_SORT_INDEX, table_name="categories")
    op.drop_constraint(_CATEGORY_SORT_CHECK, "categories", type_="check")
    op.drop_column("categories", "sort_order")
