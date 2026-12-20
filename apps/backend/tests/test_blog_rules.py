from datetime import UTC, date, datetime

import pytest
from pydantic import ValidationError

from app.core.exceptions import AppException
from app.core.identifiers import new_uuid7
from app.core.payload_sanitizer import is_sensitive_route
from app.domains.blog.rules import publication_range, render_markdown, require_revision
from app.domains.blog.schemas import (
    ArticleSearch,
    CategoryColorTheme,
    PostBatch,
    PostCreate,
    PostListQuery,
    PostSlugSuggestInput,
    PostTarget,
    PostType,
    PostTypeUpdate,
    PostUpdate,
    TagFeaturedUpdate,
    TaxonomyCreate,
    TaxonomySlugSuggestInput,
    TaxonomySortUpdate,
)
from app.domains.blog.slug import build_slug_candidates, pick_unique_slug, slug_lookup_prefix


def test_public_search_settings_and_image_dimensions() -> None:
    for url in ("javascript:alert(1)", "https://user:secret@example.org"):
        with pytest.raises(ValidationError):
            ArticleSearch.model_validate({"references": [{"label": "文档", "url": url}]})
    with pytest.raises(ValidationError):
        ArticleSearch(share_image="https://example.org/image.webp")
    path = "/static/uploads/article/example.webp"
    result = render_markdown(f"![说明]({path}) [章节](/posts/chapter#part)", upload_base_url="/static/uploads")
    assert result.post_links == {"chapter"}
    assert 'width="800" height="400"' in result.with_dimensions({path: (800, 400)})
    assert result.with_dimensions({}) == result.html
    caption = render_markdown(f'![说明]({path} "<标注>")', upload_base_url="/static/uploads")
    assert "<figcaption>&lt;标注&gt;</figcaption>" in caption.html


def test_generated_summary_keeps_prose_and_discards_non_body_content() -> None:
    article = (
        "# 标题\n\n次标题\n===\n\n```python\nprint('隐藏代码')\n```\n\n    缩进代码\n\n"
        "用 **Python** 写[服务](https://example.org)，使用 `uv`。\n第二行。\n\n"
        "![图注][pic]\n\n[pic]: /static/uploads/article/a.webp\n\n- 结论。"
    )
    rendered = render_markdown(article, upload_base_url="/static/uploads", include_summary=True)
    assert rendered.summary == "用 Python 写服务，使用 uv。 第二行。 结论。"
    assert rendered.image_paths == frozenset({"/static/uploads/article/a.webp"})
    assert render_markdown(article, upload_base_url="/static/uploads").summary == ""


@pytest.mark.parametrize(
    ("markdown", "expected"),
    [
        ("# 标题\n\n```js\nconst a = 1;\n```", ""),
        ("文" * 200, "文" * 200),
        ("文" * 201, "文" * 199 + "…"),
        ("文" * 150 + "。最后一句！”" + "文" * 60, "文" * 150 + "。最后一句！”"),
        ("文" * 199 + "。" + "文" * 20, "文" * 199 + "。"),
        ("文" * 200 + "\n\n下一段", "文" * 199 + "…"),
    ],
)
def test_generated_summary_boundaries(markdown: str, expected: str) -> None:
    assert render_markdown(markdown, upload_base_url="/static/uploads", include_summary=True).summary == expected


def test_body_headings_preserve_one_page_title() -> None:
    html = render_markdown("# 标题\n\n副标题\n===\n\n### 小节", upload_base_url="/static/uploads").html
    assert "<h1" not in html
    assert html.count("<h2>") == html.count("</h2>") == 2
    assert "<h3>小节</h3>" in html


def test_fixed_anchor_preserves_inline_formatting_and_literal_examples() -> None:
    html = render_markdown(
        "## **部署** {#deploy}\n\n### 更新 {#deploy}\n\n## `示例 {#deploy}`",
        upload_base_url="/static/uploads",
    ).html
    assert '<h2 id="section-deploy"><strong>部署</strong></h2>' in html
    assert '<h3 id="section-deploy-2">更新</h3>' in html
    assert "<code>示例 {#deploy}</code>" in html


def test_markdown_escapes_html_and_rejects_executable_links() -> None:
    rendered = render_markdown(
        "<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n[x](data:text/html,hello)",
        upload_base_url="/static/uploads",
    )
    assert "<script>" not in rendered.html
    assert "&lt;script&gt;" in rendered.html
    assert 'href="javascript:' not in rendered.html
    assert 'href="data:' not in rendered.html


def test_markdown_collects_reference_images_but_not_code_examples() -> None:
    rendered = render_markdown(
        "![示例][photo]\n\n[photo]: /static/uploads/article/one.png\n\n```text\n![ignored](/static/uploads/article/two.png)\n```",
        upload_base_url="/static/uploads",
    )
    assert rendered.image_paths == frozenset({"/static/uploads/article/one.png"})
    assert '<img src="/static/uploads/article/one.png"' in rendered.html
    assert 'loading="lazy"' in rendered.html
    assert 'decoding="async"' in rendered.html
    assert "<pre><code" in rendered.html


@pytest.mark.parametrize(
    "source",
    [
        "https://example.com/a.png",
        "/static/uploads/avatar/a.png",
        "/static/uploads/article/../a.png",
        "/static/uploads/article/a.png?x=1",
    ],
)
def test_markdown_rejects_uncontrolled_image_paths(source: str) -> None:
    with pytest.raises(AppException):
        render_markdown(f"![image]({source})", upload_base_url="/static/uploads")


def test_beijing_date_filter_includes_local_day_excludes_next_day() -> None:
    start, end = publication_range(date(2026, 9, 9), date(2026, 9, 9))
    assert start == datetime(2026, 9, 8, 16, tzinfo=UTC)
    assert end == datetime(2026, 9, 9, 16, tzinfo=UTC)


def test_extreme_date_is_validation_error() -> None:
    with pytest.raises(AppException) as error:
        publication_range(date.min, None)
    assert error.value.status_code == 422


def test_protocol_relative_image_is_inert_text() -> None:
    rendered = render_markdown("![image](//example.com/a.png)", upload_base_url="/static/uploads")
    assert "<img" not in rendered.html
    assert not rendered.image_paths


def test_blog_rejects_stale_revision_and_unsupported_write_fields() -> None:
    with pytest.raises(AppException) as conflict:
        require_revision(2, 1)
    assert conflict.value.status_code == 412
    with pytest.raises(ValidationError):
        PostUpdate(title="标题", markdown="正文", revision=1, slug="changed")
    with pytest.raises(ValidationError):
        PostCreate(title="标题", markdown="正文", slug="hello", status="hidden")
    with pytest.raises(ValidationError):
        PostListQuery(published_from=date(2026, 9, 10), published_to=date(2026, 9, 9))
    target = PostTarget(id=new_uuid7(), revision=1)
    with pytest.raises(ValidationError):
        PostBatch(targets=[target, target])


def test_blog_content_never_enters_error_body_capture() -> None:
    assert is_sensitive_route("/api/v1/admin/blog/posts/{post_id}")
    assert is_sensitive_route("/api/v1/admin/blog/preview")


def test_post_slug_prefers_semantic_expansion_before_numeric_suffix() -> None:
    candidates = build_slug_candidates("如何用 FastAPI 搭建个人博客的异步架构指南", target="posts")
    assert len(candidates) >= 2
    assert candidates[0].startswith("fastapi-")
    assert "-" in candidates[0]
    first, dedup_first = pick_unique_slug(candidates, set(), target="posts")
    assert first == candidates[0]
    assert dedup_first is False

    # 基础标识冲突时优先选用语义扩展候选。
    expanded, dedup_expanded = pick_unique_slug(candidates, {candidates[0]}, target="posts")
    assert expanded == candidates[1]
    assert dedup_expanded is True

    # 全部语义候选都冲突时回退到 -2/-3 数字递增。
    numbered, dedup_numbered = pick_unique_slug(candidates, set(candidates) | {f"{candidates[0]}-2"}, target="posts")
    assert numbered == f"{candidates[0]}-3"
    assert dedup_numbered is True


def test_taxonomy_slug_avoids_hyphen_unless_present_in_source() -> None:
    cat_candidates = build_slug_candidates("技术随笔", target="categories")
    assert cat_candidates == ["jishusuibi"]
    cat_dedup, is_dedup = pick_unique_slug(cat_candidates, {"jishusuibi"}, target="categories")
    assert cat_dedup == "jishusuibi2"
    assert is_dedup is True

    # 名称本身带连字符时保留原始连字符。
    hyphen_candidates = build_slug_candidates("front-end", target="tags")
    assert hyphen_candidates[0] == "front-end"
    hyphen_dedup, _ = pick_unique_slug(hyphen_candidates, {"front-end"}, target="tags")
    assert hyphen_dedup == "front-end-2"

    # 以数字结尾时使用 -2 避免拼接产生数字歧义。
    web3_candidates = build_slug_candidates("Web3", target="tags")
    assert web3_candidates == ["web3"]
    web3_dedup, _ = pick_unique_slug(web3_candidates, {"web3"}, target="tags")
    assert web3_dedup == "web3-2"

    assert slug_lookup_prefix("fastapi-yibu", target="posts") == "fastapi-yibu-"
    assert slug_lookup_prefix("jishusuibi", target="categories") == "jishusuibi"
    assert build_slug_candidates("！！！？？", target="posts") == []
    with pytest.raises(ValidationError):
        PostSlugSuggestInput(title="   ")
    with pytest.raises(ValidationError):
        TaxonomySlugSuggestInput(name="   ")


def test_category_color_theme_only_accepts_six_registered_presets() -> None:
    assert [item.value for item in CategoryColorTheme] == [
        "ink_blue",
        "terracotta",
        "jade_teal",
        "amber_ochre",
        "moss_olive",
        "rose_clay",
    ]
    created = TaxonomyCreate(name="读书笔记", slug="reading", color_theme=CategoryColorTheme.AMBER_OCHRE)
    assert created.color_theme is CategoryColorTheme.AMBER_OCHRE
    with pytest.raises(ValidationError):
        TaxonomyCreate(name="读书笔记", slug="reading", color_theme="neon_purple")  # type: ignore[arg-type]


def test_post_type_defaults_to_normal_and_rejects_unknown_values() -> None:
    assert [item.value for item in PostType] == ["normal", "pinned", "recommended"]
    default_post = PostCreate(title="默认文章", markdown="正文", slug="default-post")
    assert default_post.post_type is PostType.NORMAL
    pinned_post = PostCreate(title="置顶文章", markdown="正文", slug="pinned-post", post_type=PostType.PINNED)
    assert pinned_post.post_type is PostType.PINNED
    filtered = PostListQuery(post_type=PostType.RECOMMENDED)
    assert filtered.post_type is PostType.RECOMMENDED
    updated = PostTypeUpdate(revision=2, post_type=PostType.RECOMMENDED)
    assert updated.post_type is PostType.RECOMMENDED
    with pytest.raises(ValidationError):
        PostTypeUpdate(revision=1, post_type="featured")  # type: ignore[arg-type]


def test_taxonomy_sort_order_and_tag_featured_validation() -> None:
    default_taxonomy = TaxonomyCreate(name="工程实践", slug="engineering")
    assert default_taxonomy.sort_order == 0
    assert default_taxonomy.is_featured is None

    featured_tag = TaxonomyCreate(name="FastAPI", slug="fastapi", sort_order=-10, is_featured=True)
    assert featured_tag.sort_order == -10
    assert featured_tag.is_featured is True

    sort_patch = TaxonomySortUpdate(revision=2, sort_order=5)
    assert sort_patch.sort_order == 5

    featured_patch = TagFeaturedUpdate(revision=2, is_featured=False)
    assert featured_patch.is_featured is False

    for bad_sort in (-10000, 10000, "10", True):
        with pytest.raises(ValidationError):
            TaxonomySortUpdate(revision=1, sort_order=bad_sort)  # type: ignore[arg-type]

    with pytest.raises(ValidationError):
        TagFeaturedUpdate(revision=1, is_featured="yes")  # type: ignore[arg-type]
