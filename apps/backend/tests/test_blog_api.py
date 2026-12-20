from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.dependencies import get_blog_service, get_current_admin, get_db_session
from app.core.config import Settings
from app.core.cookies import ADMIN_COOKIES
from app.core.identifiers import new_uuid7
from app.core.security import token_digest
from app.domains.admin.permissions import PERMISSION_CODES
from app.domains.blog.page_schemas import PageList, PagePreview, PageRead, PageSummary
from app.domains.blog.router import router
from app.domains.blog.schemas import BlogBatchResult, MarkdownPreview
from app.main import create_app
from app.services.blog import BlogService

ENDPOINTS = [(method, route.path) for route in router.routes for method in route.methods]


@pytest.mark.parametrize("method,path", ENDPOINTS)
async def test_every_blog_endpoint_rejects_missing_identity_and_missing_permission(method, path):
    settings = Settings.model_construct(
        web_jwt_secret="w" * 40,
        admin_jwt_secret="a" * 40,
        web_token_hmac_key="x" * 40,
        admin_token_hmac_key="y" * 40,
        admin_origins=["http://localhost:3001"],
    )
    app = create_app(settings)
    service = AsyncMock(spec=BlogService)
    app.dependency_overrides[get_blog_service] = lambda: service
    app.dependency_overrides[get_db_session] = lambda: object()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        response = await client.request(method, f"/api/v1{path}", json={})
        assert response.status_code == 401
        app.dependency_overrides[get_current_admin] = lambda: SimpleNamespace(
            permissions=frozenset(), login_session=SimpleNamespace(csrf_digest=token_digest("csrf-test", "y" * 40))
        )
        client.cookies.set(ADMIN_COOKIES.csrf, "csrf-test")
        response = await client.request(
            method,
            f"/api/v1{path}",
            json={},
            headers={"Origin": "http://localhost:3001", "X-CSRF-Token": "csrf-test"},
        )
        assert response.status_code == 403
        assert response.json()["code"] == "PERMISSION_DENIED"


async def test_preview_checks_csrf_and_returns_no_store_html_without_persisting():
    settings = Settings.model_construct(
        web_jwt_secret="w" * 40,
        admin_jwt_secret="a" * 40,
        web_token_hmac_key="x" * 40,
        admin_token_hmac_key="y" * 40,
        admin_origins=["http://localhost:3001"],
    )
    app = create_app(settings)
    service = AsyncMock(spec=BlogService)
    service.preview.return_value = MarkdownPreview(html="<p>内容</p>\n")
    app.dependency_overrides[get_blog_service] = lambda: service
    current = SimpleNamespace(
        permissions=PERMISSION_CODES, login_session=SimpleNamespace(csrf_digest=token_digest("csrf-test", "y" * 40))
    )
    app.dependency_overrides[get_current_admin] = lambda: current
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        client.cookies.set(ADMIN_COOKIES.csrf, "csrf-test")
        response = await client.post("/api/v1/admin/blog/preview", json={"markdown": "内容"})
        assert response.status_code == 403
        response = await client.post(
            "/api/v1/admin/blog/preview",
            json={"markdown": "内容"},
            headers={"Origin": "http://localhost:3001", "X-CSRF-Token": "csrf-test"},
        )
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["data"]["html"] == "<p>内容</p>\n"
        service.create_post.assert_not_awaited()


async def test_page_management_contracts_and_preview_csrf():
    app = create_app(
        Settings.model_construct(
            web_jwt_secret="w" * 40,
            admin_jwt_secret="a" * 40,
            web_token_hmac_key="x" * 40,
            admin_token_hmac_key="y" * 40,
            admin_origins=["http://localhost:3001"],
        )
    )
    service = AsyncMock(spec=BlogService)
    app.dependency_overrides[get_blog_service] = lambda: service
    app.dependency_overrides[get_current_admin] = lambda: SimpleNamespace(
        permissions=PERMISSION_CODES, login_session=SimpleNamespace(csrf_digest=token_digest("csrf-test", "y" * 40))
    )
    page_id = new_uuid7()
    now = datetime.now(UTC)
    summary = PageSummary(
        id=page_id,
        slug="intro",
        title="介绍",
        status="hidden",
        revision=1,
        deleted_at=None,
        created_at=now,
        updated_at=now,
    )
    content = {"slug": "intro", "title": "介绍", "status": "hidden", "html_content": "<p>内容</p>"}
    page = PageRead(
        **summary.model_dump(), description="", keywords=[], show_title=False, html_content=content["html_content"]
    )
    service.list_pages.return_value = PageList.create(items=[summary], page=1, page_size=20, total=1)
    service.get_page.return_value = page
    service.save_page.return_value = page
    service.preview_page.return_value = PagePreview(html=page.html_content, headings=0, summary="内容")
    service.change_page_status.return_value = summary
    service.page_lifecycle.return_value = BlogBatchResult(completed_count=1, target_ids=[page_id])
    root = "/api/v1/admin/blog/pages"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        client.cookies.set(ADMIN_COOKIES.csrf, "csrf-test")
        preview = {"html_content": page.html_content}
        assert (await client.post(root + "/preview", json=preview)).status_code == 403
        client.headers.update({"Origin": "http://localhost:3001", "X-CSRF-Token": "csrf-test"})
        result = await client.post(root + "/preview", json=preview)
        assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
        service.save_page.assert_not_awaited()
        assert (await client.post(root, json=content)).status_code == 201
        assert (await client.get(root)).json()["data"]["total"] == 1
        detail = f"{root}/{page_id}"
        assert (await client.get(detail)).json()["data"]["html_content"] == page.html_content
        assert (await client.put(detail, json={**content, "revision": 1})).status_code == 200
        assert (await client.patch(detail + "/status", json={"revision": 1, "status": "hidden"})).status_code == 200
        for action in ("delete", "restore"):
            target = {"id": str(page_id), "revision": 1}
            path = f"{root}/{action}-batch"
            assert (await client.post(path, json={"targets": [target, target]})).status_code == 422
            assert (await client.post(path, json={"targets": [target]})).json()["data"]["completed_count"] == 1
