import pytest
from pydantic import ValidationError

from app.core.exceptions import AppException
from app.domains.blog.page_html import render_page
from app.domains.blog.page_schemas import PageCreate


def test_page_content_scopes_styles_and_tracks_only_real_images():
    page = render_page("""
    <style>.intro, h1 {color:#2B5876} @media (max-width: 600px) {.intro {display:grid}}</style>
    <section class="intro"><h1>关于</h1><p style="text-align:center">你好！</p>
    <img src="/static/uploads/article/photo.webp" alt="头像">
    <a href="#notes">目录</a><h2 id="notes">记录</h2></section>
    """)
    assert "#single-page-body .sp-intro,#single-page-body h1" in page.html
    assert "#single-page-body .sp-intro{display:grid}" in page.html
    assert 'class="sp-intro"' in page.html
    assert 'href="#sp-notes"' in page.html
    assert page.summary == "关于 你好！ 目录 记录"
    assert page.headings == 1
    assert page.images == {"/static/uploads/article/photo.webp"}


@pytest.mark.parametrize(
    "source",
    [
        "<script></script>",
        "<iframe></iframe>",
        '<p onclick="">内容</p>',
        '<a href="javascript:void(0)">链接</a>',
        '<img src="https://example.org/a.png" alt="">',
        '<p style="background:url(/image)">内容</p>',
        '<style>@import "other.css";</style>',
        "<style>body + nav {color:red}</style>",
        '<p style="position:fixed">内容</p>',
        "<section><p>内容</section>",
    ],
)
def test_page_rejects_unsupported_markup_with_position(source):
    with pytest.raises(AppException, match="第 2 行") as caught:
        render_page("<p>第一行</p>\n" + source)
    assert caught.value.status_code == 422


@pytest.mark.parametrize(
    "slug", ["search", "tags", "login", "static", "api", "a/b", "A", "-about", "about-", "a--b", "rss.xml"]
)
def test_page_paths_cannot_replace_builtin_routes(slug):
    with pytest.raises(ValidationError):
        PageCreate(title="页面", slug=slug, status="public", html_content="<h1>页面</h1>")
