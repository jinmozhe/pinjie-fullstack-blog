"""独立单页面、地址和图片引用，仅初始化关于页。"""

from datetime import UTC, datetime
from html import escape

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op
from app.core.identifiers import new_uuid7
from app.domains.blog.page_html import render_page

revision = "20261220_01"
down_revision = "20261219_02"
branch_labels = None
depends_on = None


def _category_color(slug: str, name: str, theme: str | None) -> str:
    """将原关于页的分类配色固定在首次生成的 HTML 中。"""
    colors = {
        "ink_blue": "#2B5876",
        "terracotta": "#B5472F",
        "jade_teal": "#1F7A70",
        "amber_ochre": "#9E6324",
        "moss_olive": "#557034",
        "rose_clay": "#94435E",
    }
    if theme in colors:
        return colors[theme]
    target = f"{slug} {name}".lower()
    for key, terms in (
        ("terracotta", ("biz", "side", "副业", "独立", "商业")),
        ("jade_teal", ("life", "note", "生活", "随笔", "阅读")),
        ("ink_blue", ("ai", "tech", "dev", "技术")),
    ):
        if any(term in target for term in terms):
            return colors[key]
    number = 0
    for char in slug:
        number = (number * 31 + ord(char)) & 0xFFFFFFFF
    return colors[("ink_blue", "terracotta", "jade_teal")[number % 3]]


def upgrade() -> None:
    if op.get_context().as_sql:
        raise RuntimeError("关于页迁移需要读取现有公开数据，请使用在线迁移")
    pages = op.create_table(
        "pages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slot", sa.String(16), comment="仅初始化的关于页占用导航位置"),
        sa.Column("slug", sa.String(120), nullable=False, comment="当前地址"),
        sa.Column("title", sa.String(200), nullable=False, comment="页面标题"),
        sa.Column("keywords", JSONB(), nullable=False, comment="页面关键词"),
        sa.Column("description", sa.String(500), nullable=False, comment="手填简述"),
        sa.Column("generated_summary", sa.String(200), nullable=False, comment="正文摘要"),
        sa.Column("show_title", sa.Boolean(), nullable=False, comment="自动显示标题"),
        sa.Column("html_content", sa.Text(), nullable=False, comment="管理员 HTML 源码"),
        sa.Column("rendered_html", sa.Text(), nullable=False, comment="受控展示片段"),
        sa.Column("status", sa.String(16), nullable=False, comment="公开或隐藏"),
        sa.Column("revision", sa.Integer(), nullable=False, comment="并发写入版本"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), comment="软删除时间，非空表示已进入回收站"),
        sa.Column("deleted_by_id", sa.Uuid(), comment="执行软删除的主体 ID"),
        sa.Column("deleted_by_type", sa.String(16), comment="执行软删除的主体类型"),
        sa.Column("deletion_reason", sa.String(100), comment="软删除原因，可为空"),
        sa.UniqueConstraint("slug", name="uq_pages_slug"),
        sa.UniqueConstraint("slot", name="uq_pages_slot"),
        sa.CheckConstraint("slot IS NULL OR slot = 'about'", name="ck_pages_slot"),
        sa.CheckConstraint("revision > 0", name="ck_pages_revision"),
        sa.CheckConstraint("status IN ('public','hidden')", name="ck_pages_status"),
        sa.CheckConstraint("jsonb_typeof(keywords) = 'array'", name="ck_pages_keywords"),
        comment="独立单页面",
    )
    op.create_index("ix_pages_deleted_at", "pages", ["deleted_at"])
    routes = op.create_table(
        "page_redirects",
        sa.Column("slug", sa.String(120), primary_key=True),
        sa.Column("page_id", sa.Uuid(), sa.ForeignKey("pages.id", ondelete="RESTRICT"), nullable=False),
        comment="当前与历史地址统一占用，按页面 ID 直达当前地址",
    )
    op.create_table(
        "page_assets",
        sa.Column("page_id", sa.Uuid(), sa.ForeignKey("pages.id", ondelete="RESTRICT"), primary_key=True),
        sa.Column("asset_id", sa.Uuid(), sa.ForeignKey("assets.id", ondelete="RESTRICT"), primary_key=True),
        comment="单页面正文图片引用",
    )
    op.create_index("ix_page_assets_asset", "page_assets", ["asset_id"])
    conn = op.get_bind()
    settings = sa.table(
        "system_settings",
        sa.column("setting_group"),
        sa.column("setting_value", JSONB()),
        sa.column("revision"),
        sa.column("updated_at"),
    )
    site = conn.execute(
        sa.select(settings.c.setting_value).where(settings.c.setting_group == "site").with_for_update()
    ).scalar_one()
    author = site.pop("author", None)
    # 旧配置未设置作者时使用默认署名。显式留空必须继续隐藏整组资料。
    name = author["name"].strip() if author is not None else "近墨者"
    shown = author if name and author else {}
    site["byline"] = name if author is not None and name != site["name"] else None
    bio = shown.get("bio") or site["description"] or "记录工程实践、独立开发思考与慢下来的日常。"
    categories = conn.execute(
        sa.text("""
        SELECT c.name,c.slug,c.color_theme,count(p.id) AS amount FROM categories c
        LEFT JOIN posts p ON p.category_id=c.id AND p.status='public' AND p.deleted_at IS NULL
        GROUP BY c.id ORDER BY c.sort_order,c.name,c.id LIMIT 3
    """)
    ).all()
    tags = conn.execute(
        sa.text("""
        SELECT t.name,t.slug FROM tags t WHERE EXISTS (
            SELECT 1 FROM post_tags pt JOIN posts p ON p.id=pt.post_id
            WHERE pt.tag_id=t.id AND p.status='public' AND p.deleted_at IS NULL)
        ORDER BY t.sort_order,t.name,t.id LIMIT 15
    """)
    ).all()
    html = [
        """<style>
.intro {display:flex; align-items:center; gap:24px}
.intro h1 {margin:0 0 12px}
.intro p {max-width:640px; margin:0; font-size:16px; line-height:1.7; color:#4A5663}
.seal {display:grid; place-items:center; width:80px; height:80px; flex-shrink:0; border-radius:50%; background:#E4EDF3; color:#2B5876; font-size:34px; font-weight:700}
.topics {display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:32px}
.topics h3 {margin:14px 0 8px}
.topics a {color:#16212B; text-decoration:none}
.topics p {font-size:14px; color:#4A5663; margin:0}
.columns {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:48px}
.labels {display:flex; flex-wrap:wrap; gap:10px}
.labels a {border-radius:24px; background:#EDF1F5; color:#4A5663; padding:6px 14px; font-size:13px; text-decoration:none}
.links a {display:flex; justify-content:space-between; padding:12px 0; border-top:1px solid #E6EBF0; text-decoration:none}
.links span {color:#667180; font-size:13px}
a:hover {text-decoration:underline}
h2 {font-size:14px; color:#667180; margin:56px 0 18px}
@media (max-width:767px) {
  .intro {flex-direction:column; align-items:flex-start}
  .topics, .columns {grid-template-columns:1fr; gap:12px}
}
</style>
<section class="intro">
  <div class="seal">墨</div>
  <div>""",
        f"    <h1>{escape(name or site['name'])}</h1>",
        f"    <p>{escape(bio)}</p>",
    ]
    if shown.get("expertise"):
        html.append(f"    <p>专业领域包括{escape(shown['expertise'])}</p>")
    html.append("  </div>\n</section>")
    if categories:
        html.append('<h2>写作方向</h2>\n<div class="topics">')
        for item in categories:
            color = _category_color(item.slug, item.name, item.color_theme)
            html.append(
                f'  <section><div style="background:{color};width:36px;height:3px"></div><h3><a href="/categories/{escape(item.slug)}">{escape(item.name)}</a></h3><p>当前收录 {item.amount} 篇公开文章。</p></section>'
            )
        html.append("</div>")
    html.append('<div class="columns">\n  <section><h2>常写主题</h2>\n    <div class="labels">')
    html.extend(f'      <a href="/tags/{escape(item.slug)}">{escape(item.name)}</a>' for item in tags)
    if not tags:
        html.append("      <p>随着文章发布持续积累。</p>")
    html.append("""    </div>
  </section>
  <section class="links">
    <h2>浏览与订阅</h2>
    <a href="/">全部文章<span>首页与最新列表</span></a>
    <a href="/tags">标签归档<span>按主题索引文章</span></a>
    <a href="/rss.xml">RSS 订阅<span>订阅全站文章更新</span></a>
  </section>
</div>""")
    source = "\n".join(html)
    fragment = render_page(source)
    now = datetime.now(UTC)
    page_id = new_uuid7()
    conn.execute(
        pages.insert().values(
            id=page_id,
            slug="about",
            slot="about",
            title="关于",
            keywords=[],
            description=bio,
            html_content=source,
            rendered_html=fragment.html,
            generated_summary=fragment.summary,
            show_title=False,
            status="public",
            revision=1,
            created_at=now,
            updated_at=now,
        )
    )
    conn.execute(routes.insert().values(slug="about", page_id=page_id))
    conn.execute(
        settings.update()
        .where(settings.c.setting_group == "site")
        .values(setting_value=site, revision=settings.c.revision + 1, updated_at=now)
    )


def downgrade() -> None:
    raise RuntimeError("禁止自动丢弃单页面和历史地址，请前向修复或恢复迁移前备份")
