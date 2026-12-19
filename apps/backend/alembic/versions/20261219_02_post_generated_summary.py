"""为未填写摘要的文章补齐公开摘要，保留人工输入、修订号和时间。"""

import sqlalchemy as sa

from alembic import op
from app.domains.blog.rules import extract_summary, markdown_parser

revision: str = "20261219_02"
down_revision: str | None = "20261219_01"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if op.get_context().as_sql:
        raise RuntimeError("历史文章摘要需要读取原文，请在已核对的目标库执行在线迁移")
    op.add_column(
        "posts", sa.Column("generated_summary", sa.String(200), nullable=True, comment="未填写人工摘要时生成的公开摘要")
    )
    posts = sa.table(
        "posts",
        sa.column("id", sa.Uuid()),
        sa.column("summary", sa.String(500)),
        sa.column("markdown", sa.Text()),
        sa.column("generated_summary", sa.String(200)),
    )
    connection = op.get_bind()
    parser = markdown_parser()
    # 仅使用迁移声明的列，避免 ORM 的 updated_at 自动更新。限制每批载入的正文数量。
    last_id = None
    while True:
        query = sa.select(posts.c.id, posts.c.summary, posts.c.markdown).order_by(posts.c.id).limit(25)
        if last_id is not None:
            query = query.where(posts.c.id > last_id)
        rows = connection.execute(query).all()
        if not rows:
            break
        for row in rows:
            if row.summary.strip():
                continue
            summary = extract_summary(parser.parse(row.markdown))
            if summary:
                connection.execute(posts.update().where(posts.c.id == row.id).values(generated_summary=summary))
        last_id = rows[-1].id


def downgrade() -> None:
    raise RuntimeError("保留文章与已生成的摘要，请使用前向修复或经授权的备份恢复")
