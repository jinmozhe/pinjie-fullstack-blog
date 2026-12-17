"""为博客分类表增加预设配色主题字段与取值约束。

Revision ID: 20261216_02
Revises: 20261216_01
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261216_02"
down_revision: str | None = "20261216_01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLOR_THEME_CONSTRAINT = "ck_categories_color_theme"
_COLOR_THEME_CHECK_SQL = (
    "color_theme IS NULL OR color_theme IN "
    "('ink_blue', 'terracotta', 'jade_teal', 'amber_ochre', 'moss_olive', 'rose_clay')"
)


def upgrade() -> None:
    op.add_column(
        "categories",
        sa.Column(
            "color_theme",
            sa.String(length=32),
            nullable=True,
            comment="预设分类配色主题标识，为空时由公开站按默认规则回退",
        ),
    )
    op.create_check_constraint(_COLOR_THEME_CONSTRAINT, "categories", _COLOR_THEME_CHECK_SQL)


def downgrade() -> None:
    op.drop_constraint(_COLOR_THEME_CONSTRAINT, "categories", type_="check")
    op.drop_column("categories", "color_theme")
