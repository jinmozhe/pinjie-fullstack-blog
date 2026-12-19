"""持久化封面生成操作，防止同一请求重复扣费。"""

import sqlalchemy as sa

from alembic import op

revision: str = "20261219_01"
down_revision: str | None = "20261217_02"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "cover_generations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=False, comment="发起管理员"),
        sa.Column("operation_id", sa.Uuid(), nullable=False, comment="单次操作标识"),
        sa.Column("state", sa.String(16), nullable=False, comment="本地确认状态"),
        sa.Column("deadline", sa.DateTime(timezone=True), nullable=False, comment="超期未确认视为结果未知"),
        sa.Column("model", sa.String(120), nullable=False, comment="请求模型"),
        sa.Column("size", sa.String(32), nullable=False, comment="请求尺寸"),
        sa.Column("cropped", sa.Boolean(), nullable=True, comment="是否执行裁切"),
        sa.Column("asset_id", sa.Uuid(), sa.ForeignKey("assets.id", ondelete="SET NULL"), comment="结果资产"),
        sa.UniqueConstraint("actor_id", "operation_id", name="uq_cover_generations_operation"),
        sa.CheckConstraint("state IN ('pending', 'unknown', 'succeeded')", name="ck_cover_generations_state"),
        comment="封面生图操作确认记录，不保存正文或提示词",
    )


def downgrade() -> None:
    raise RuntimeError("保留生图核对记录，请使用前向修复或经授权的备份恢复")
