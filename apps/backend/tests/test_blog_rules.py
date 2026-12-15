from datetime import UTC, date, datetime

import pytest
from pydantic import ValidationError

from app.core.exceptions import AppException
from app.core.identifiers import new_uuid7
from app.core.payload_sanitizer import is_sensitive_route
from app.domains.blog.rules import publication_range, render_markdown, require_revision
from app.domains.blog.schemas import (
    PostBatch,
    PostCreate,
    PostListQuery,
    PostSlugSuggestInput,
    PostTarget,
    PostUpdate,
    TaxonomySlugSuggestInput,
)
from app.domains.blog.slug import build_slug_candidates, pick_unique_slug, slug_lookup_prefix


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
