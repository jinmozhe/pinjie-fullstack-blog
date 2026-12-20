from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.dependencies import get_public_blog_service
from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.domains.blog.page_schemas import PageLocation, PublicPage
from app.domains.blog.public_schemas import (
    PublicHomePage,
    PublicPostNeighbor,
    PublicPostPage,
    PublicPostRead,
    PublicPostSummary,
    PublicTaxonomy,
    PublicTaxonomyCount,
    PublicTaxonomyPage,
)
from app.domains.blog.schemas import CategoryColorTheme, PostType
from app.main import create_app
from app.services.public_blog import PublicBlogService


@pytest.fixture
def public_app():
    app = create_app(Settings.model_construct())
    service = AsyncMock(spec=PublicBlogService)
    app.dependency_overrides[get_public_blog_service] = lambda: service
    return app, service


async def test_single_page_is_public_only_at_current_address(public_app):
    app, service = public_app
    service.public_page.return_value = PublicPage(
        slug="new-about",
        title="关于",
        keywords=[],
        description="简介",
        show_title=False,
        rendered_html="<p>简介</p>",
        updated_at=datetime.now(UTC),
    )
    service.page_location.return_value = PageLocation(slug="new-about")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/pages/new-about")
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        assert "html_content" not in response.json()["data"]
        assert (await client.get("/api/v1/blog/page-location?slug=about")).json()["data"] == {"slug": "new-about"}
        service.public_page.side_effect = AppException(
            status_code=404, code=ErrorCode.BLOG_NOT_FOUND, message="页面不存在"
        )
        assert (await client.get("/api/v1/blog/pages/hidden")).status_code == 404


async def test_taxonomy_location_only_exposes_current_slug_and_forwards_series_flag(public_app):
    app, service = public_app
    service.taxonomy_location.return_value = PageLocation(slug="current")
    root = "/api/v1/blog/taxonomy-location"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        result = await client.get(f"{root}/tags/previous?series=true")
        assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
        assert result.json()["data"] == {"slug": "current"}
        service.taxonomy_location.assert_awaited_once_with("tags", "previous", True)
        assert (await client.get(f"{root}/posts/previous")).status_code == 422


async def test_public_post_is_anonymous_and_excludes_management_fields(public_app):
    app, service = public_app
    now = datetime.now(UTC)
    related = PublicPostSummary(
        title="相关文章",
        slug="related-post",
        summary="相关摘要",
        category=PublicTaxonomy(name="读书笔记", slug="reading", color_theme=CategoryColorTheme.AMBER_OCHRE),
        tags=[],
        cover_url=None,
        cover_thumb_url=None,
        published_at=now,
        updated_at=now,
    )
    service.get_post.return_value = PublicPostRead(
        title="公开文章",
        slug="public-post",
        summary="摘要",
        category=PublicTaxonomy(name="读书笔记", slug="reading", color_theme=CategoryColorTheme.AMBER_OCHRE),
        tags=[],
        cover_url="/static/uploads/article/20261215/cover.webp",
        cover_thumb_url="/static/uploads/article/20261215/cover_thumb.webp",
        published_at=now,
        updated_at=now,
        html="<p>安全正文</p>",
        prev_post=PublicPostNeighbor(title="较新相邻文章", slug="newer-post"),
        next_post=PublicPostNeighbor(title="较早相邻文章", slug="older-post"),
        related_posts=[related],
        sidebar_posts=[PublicPostNeighbor(title="同类长尾文章", slug="same-category-post")],
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/posts/public-post")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    data = response.json()["data"]
    assert data["html"] == "<p>安全正文</p>"
    assert data["category"]["color_theme"] == "amber_ochre"
    assert data["cover_thumb_url"] == "/static/uploads/article/20261215/cover_thumb.webp"
    assert data["prev_post"] == {"title": "较新相邻文章", "slug": "newer-post"}
    assert data["next_post"] == {"title": "较早相邻文章", "slug": "older-post"}
    assert [item["slug"] for item in data["related_posts"]] == ["related-post"]
    assert data["sidebar_posts"] == [{"title": "同类长尾文章", "slug": "same-category-post"}]
    assert not {"markdown", "revision", "deleted_at", "status", "cover_asset_id", "id"} & data.keys()


@pytest.mark.parametrize("status,code", [(404, ErrorCode.NOT_FOUND), (503, ErrorCode.SERVICE_UNAVAILABLE)])
async def test_public_failures_keep_error_status_and_no_store(public_app, status, code):
    app, service = public_app
    service.get_post.side_effect = AppException(status_code=status, code=code, message="内容不可用")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/posts/missing")
    assert response.status_code == status
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["code"] == code
    assert "data" not in response.json()


async def test_search_passes_trimmed_query_and_validates_bounds(public_app):
    app, service = public_app
    service.list_posts.return_value = PublicPostPage.create(items=[], page=1, page_size=12, total=0)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/posts", params={"q": "  100%_  "})
        assert response.status_code == 200
        assert service.list_posts.call_args.args[0].q == "100%_"
        for params in ({"page": 0}, {"page_size": 101}, {"q": "字" * 101}, {"status": "hidden"}):
            response = await client.get("/api/v1/blog/posts", params=params)
            assert response.status_code == 422
            assert response.headers["cache-control"] == "no-store"


async def test_public_home_returns_pinned_recommended_and_normal_latest(public_app):
    app, service = public_app
    now = datetime.now(UTC)
    pinned = PublicPostSummary(
        title="置顶文章",
        slug="pinned-post",
        summary="置顶摘要",
        post_type=PostType.PINNED,
        category=None,
        tags=[],
        cover_url=None,
        published_at=now,
        updated_at=now,
    )
    recommended = PublicPostSummary(
        title="推荐文章",
        slug="recommended-post",
        summary="推荐摘要",
        post_type=PostType.RECOMMENDED,
        category=None,
        tags=[],
        cover_url=None,
        published_at=now,
        updated_at=now,
    )
    latest = PublicPostSummary(
        title="普通最新文章",
        slug="normal-post",
        summary="普通摘要",
        post_type=PostType.NORMAL,
        category=None,
        tags=[],
        cover_url=None,
        published_at=now,
        updated_at=now,
    )
    service.home.return_value = PublicHomePage(
        pinned=pinned,
        recommended=[recommended],
        latest=PublicPostPage.create(items=[latest], page=1, page_size=9, total=1),
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/home")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert service.home.call_args.args[0].page_size == 9
        data = response.json()["data"]
        assert data["pinned"]["slug"] == "pinned-post"
        assert data["pinned"]["post_type"] == "pinned"
        assert [item["slug"] for item in data["recommended"]] == ["recommended-post"]
        assert [item["slug"] for item in data["latest"]["items"]] == ["normal-post"]
        for params in ({"page": 0}, {"page_size": 101}, {"post_type": "pinned"}):
            bad = await client.get("/api/v1/blog/home", params=params)
            assert bad.status_code == 422
            assert bad.headers["cache-control"] == "no-store"


async def test_public_taxonomy_exposes_sort_order_and_tag_featured_flag(public_app):
    app, service = public_app
    service.list_taxonomy.return_value = PublicTaxonomyPage.create(
        items=[
            PublicTaxonomyCount(name="FastAPI", slug="fastapi", sort_order=1, is_featured=True, post_count=3),
            PublicTaxonomyCount(name="Next.js", slug="nextjs", sort_order=2, is_featured=False, post_count=2),
        ],
        page=1,
        page_size=100,
        total=2,
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/taxonomy/tags")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    items = response.json()["data"]["items"]
    assert items[0]["sort_order"] == 1
    assert items[0]["is_featured"] is True
    assert items[1]["sort_order"] == 2
    assert items[1]["is_featured"] is False


async def test_public_taxonomy_passes_category_filter_and_validates_slug(public_app):
    app, service = public_app
    service.list_taxonomy.return_value = PublicTaxonomyPage.create(
        items=[PublicTaxonomyCount(name="FastAPI", slug="fastapi", sort_order=0, is_featured=False, post_count=4)],
        page=1,
        page_size=12,
        total=1,
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/taxonomy/tags", params={"category": "ai-tech", "page_size": 12})
        assert response.status_code == 200
        assert service.list_taxonomy.call_args.kwargs == {
            "page": 1,
            "page_size": 12,
            "category": "ai-tech",
            "include_empty": False,
            "featured_only": False,
        }
        featured = await client.get("/api/v1/blog/taxonomy/tags", params={"featured_only": "true"})
        assert featured.status_code == 200
        assert service.list_taxonomy.call_args.kwargs["featured_only"] is True
        bad = await client.get("/api/v1/blog/taxonomy/tags", params={"category": "Bad_Slug"})
        assert bad.status_code == 422
        assert bad.headers["cache-control"] == "no-store"


async def test_public_categories_supports_include_empty_and_zero_post_count(public_app):
    app, service = public_app
    service.list_taxonomy.return_value = PublicTaxonomyPage.create(
        items=[
            PublicTaxonomyCount(name="技术随笔", slug="tech", sort_order=1, is_featured=None, post_count=2),
            PublicTaxonomyCount(name="待开坑栏目", slug="upcoming", sort_order=2, is_featured=None, post_count=0),
        ],
        page=1,
        page_size=100,
        total=2,
    )
    service.get_taxonomy.return_value = PublicTaxonomyCount(
        name="待开坑栏目", slug="upcoming", sort_order=2, is_featured=None, post_count=0
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        list_resp = await client.get("/api/v1/blog/taxonomy/categories", params={"include_empty": "true"})
        assert list_resp.status_code == 200
        assert service.list_taxonomy.call_args.kwargs == {
            "page": 1,
            "page_size": 100,
            "category": None,
            "include_empty": True,
            "featured_only": False,
        }
        items = list_resp.json()["data"]["items"]
        assert [(item["slug"], item["post_count"]) for item in items] == [("tech", 2), ("upcoming", 0)]

        detail_resp = await client.get("/api/v1/blog/taxonomy/categories/upcoming")
        assert detail_resp.status_code == 200
        assert detail_resp.json()["data"]["post_count"] == 0


async def test_public_category_recommendations_validates_limit_and_returns_summaries(public_app):
    app, service = public_app
    now = datetime.now(UTC)
    service.list_category_recommendations.return_value = [
        PublicPostSummary(
            title="跨栏推荐文章",
            slug="cross-post-1",
            summary="来自其他分类的相关文章",
            post_type=PostType.NORMAL,
            category=PublicTaxonomy(name="副业笔记", slug="side-project", color_theme=CategoryColorTheme.TERRACOTTA),
            tags=[PublicTaxonomy(name="AI", slug="ai")],
            cover_url=None,
            cover_thumb_url=None,
            published_at=now,
            updated_at=now,
        )
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.get("/api/v1/blog/taxonomy/categories/ai-tech/recommendations")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert service.list_category_recommendations.call_args.args == ("ai-tech",)
        assert service.list_category_recommendations.call_args.kwargs == {"limit": 6}
        assert [item["slug"] for item in response.json()["data"]] == ["cross-post-1"]

        custom = await client.get(
            "/api/v1/blog/taxonomy/categories/ai-tech/recommendations",
            params={"limit": 4},
        )
        assert custom.status_code == 200
        assert service.list_category_recommendations.call_args.kwargs == {"limit": 4}

        for params in ({"limit": 0}, {"limit": 13}):
            bad = await client.get("/api/v1/blog/taxonomy/categories/ai-tech/recommendations", params=params)
            assert bad.status_code == 422
            assert bad.headers["cache-control"] == "no-store"
