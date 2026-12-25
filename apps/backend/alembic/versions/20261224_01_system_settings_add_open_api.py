"""为系统设置表初始化外部开放接口配置分组。

Revision ID: 20261224_01
Revises: 20261222_01
Create Date: 2026-12-24
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261224_01"
down_revision: str | None = "20261222_01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# 固定系统设置主键，沿用 UUID v7 编码规范以便跨环境幂等对账
_OPEN_API_SETTING_ID = "0198f8a0-0000-7000-8000-000000000004"


def upgrade() -> None:
    settings = sa.table(
        "system_settings",
        sa.column("id", sa.Uuid()),
        sa.column("setting_group", sa.String()),
        sa.column("setting_value", postgresql.JSONB()),
        sa.column("revision", sa.Integer()),
        sa.column("updated_by", sa.Uuid()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    now = datetime.now(UTC)
    op.bulk_insert(
        settings,
        [
            {
                "id": uuid.UUID(_OPEN_API_SETTING_ID),
                "setting_group": "open_api",
                "setting_value": {
                    "enabled": False,
                    "key_digest": None,
                    "key_hint": None,
                    "owner_admin_id": None,
                    "allowed_image_hosts": [],
                    "rate_limit_per_minute": 120,
                },
                "revision": 1,
                "updated_by": None,
                "created_at": now,
                "updated_at": now,
            }
        ],
    )


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM system_settings WHERE setting_group = 'open_api'"))
