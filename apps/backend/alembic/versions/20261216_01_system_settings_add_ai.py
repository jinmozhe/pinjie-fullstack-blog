"""为系统设置表初始化第三方 AI 生图配置分组。

Revision ID: 20261216_01
Revises: 20261215_01
Create Date: 2026-12-16
"""

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261216_01"
down_revision: str | None = "20261215_01"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_AI_SETTING_ID = "0198f8a0-0000-7000-8000-000000000003"
_DEFAULT_PROMPT_TEMPLATE = """请阅读下方文章信息，提炼核心主题为一个简洁、高辨识度的单一视觉隐喻，为“近墨者”博客生成一张封面插画。

【视觉风格】
{{style}}

【构图与尺寸规则】
1. 满画幅横向宽屏构图，画面铺满边缘，不要画框、圆角或白边。
2. 核心主体严格集中在画面正中 1:1 正方形安全区内，四周保留充足、干净的背景留白，适配 2.35:1 封面大图与居中裁切。
3. 造型克制，只保留 1 个核心视觉焦点与少量辅助元素。

【品牌配色方案】
1. 根据文章分类只选一组主色，严禁混用多个分类色：
   - AI 与技术（或无匹配分类时默认）：主色墨青蓝 #2B5876，深色 #1F4560，浅淡渐变背景 #DCE7EF 到 #F4F7FA。
   - 副业笔记：主色砖红 #B5472F，深色 #9C3A25，浅淡渐变背景 #F6EBE7 到 #FAF7F5。
   - 生活记录：主色青绿 #1F7A70，深色 #17625A，浅淡渐变背景 #DDEFEC 到 #F5F9F9。
2. 通用辅助色：冷白 #FBFCFD、浅灰蓝 #D5DDE5 / #9DB2C2 / #B9CBDA、深墨点缀 #16212B。
3. 画面 75% 以上保持浅色留白，主色克制点缀。

【严格禁用】
禁止出现任何汉字、英文字母、数字、代码字符、Logo、水印或 Emoji；禁止写实照片、复杂拼贴、粗黑描边、纯黑 #000000、紫色、霓虹色或高饱和炫彩渐变。

【文章信息】
分类：{{category}}
标题：{{title}}
摘要：{{summary}}
正文节选：{{content}}"""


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
                "id": uuid.UUID(_AI_SETTING_ID),
                "setting_group": "ai",
                "setting_value": {
                    "enabled": False,
                    "base_url": "",
                    "api_key_ciphertext": None,
                    "api_key_hint": None,
                    "image_model": "",
                    "image_size": "1504x640",
                    "image_quality": "medium",
                    "crop_to_cover_ratio": True,
                    "content_max_chars": 1200,
                    "style_preset": "minimal_geometric",
                    "custom_style_prompt": "",
                    "prompt_template": _DEFAULT_PROMPT_TEMPLATE,
                },
                "revision": 1,
                "updated_by": None,
                "created_at": now,
                "updated_at": now,
            }
        ],
    )


def downgrade() -> None:
    op.execute(sa.text("DELETE FROM system_settings WHERE setting_group = 'ai'"))
