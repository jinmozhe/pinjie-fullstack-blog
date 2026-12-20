"""仅在明确授权的独立 PostgreSQL 测试环境运行。"""

import asyncio
import base64
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from PIL import Image
from sqlalchemy import delete, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import Settings
from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException
from app.core.identifiers import new_uuid7
from app.core.request_metadata import RequestMetadata
from app.core.security import encrypt_secret
from app.db.models import (
    Admin,
    Asset,
    AuditEvent,
    Category,
    CoverGeneration,
    Page,
    PageAddress,
    PageAsset,
    Post,
    PostAsset,
    PostTag,
    Tag,
)
from app.db.models.blog import TaxonomyAddress
from app.db.repositories import SystemSettingRepository
from app.db.repositories.asset import AssetRepository
from app.domains.blog.page_schemas import PageChange, PageCreate, PageUpdate
from app.domains.blog.public_schemas import PublicPostQuery
from app.domains.blog.schemas import (
    ArticleSearch,
    CoverGenerateInput,
    PostBatch,
    PostCreate,
    PostStatusUpdate,
    PostTarget,
    PostTypeUpdate,
    PostUpdate,
    TaxonomyCreate,
    TaxonomyDelete,
    TaxonomyUpdate,
    TopicSearch,
)
from app.domains.settings.schemas import AISettingValue
from app.services.ai_images import AIImageService
from app.services.assets import AssetService
from app.services.blog import BlogService
from app.services.public_blog import PublicBlogService
from app.services.storage import LocalStorageProvider


@pytest.fixture
async def blog_database(tmp_path):
    value = os.getenv("TEST_DATABASE_URL")
    if not value:
        pytest.fail("需要显式配置独立 TEST_DATABASE_URL")
    url = make_url(value)
    if (
        not url.database
        or not url.database.endswith("_test")
        or url.host not in {"localhost", "127.0.0.1", "::1", "postgres"}
    ):
        pytest.fail("博客集成测试只允许指定主机的独立 _test 数据库")
    engine = create_async_engine(value)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    actor = new_uuid7()
    suffix = actor.hex
    async with factory() as session:
        session.add(
            Admin(
                id=actor, username=f"blog-{suffix}", password_hash="unused-test-hash", is_active=True, is_superuser=True
            )
        )
        await session.commit()
    metadata = RequestMetadata(str(new_uuid7()), str(new_uuid7()), "127.0.0.1", "blog-test", "test")
    settings = Settings.model_construct(upload_local_root=tmp_path)

    @asynccontextmanager
    async def service():
        async with factory() as session:
            yield BlogService(
                session=session, session_factory=factory, settings=settings, metadata=metadata, actor_id=actor
            )

    try:
        yield SimpleNamespace(
            service=service,
            factory=factory,
            suffix=suffix,
            actor=actor,
            settings=settings,
            metadata=metadata,
            storage=LocalStorageProvider(tmp_path, io_concurrency=2),
        )
    finally:
        async with factory() as session:
            post_ids = select(Post.id).where(Post.slug.like(f"test-{suffix}-%"))
            page_ids = select(Page.id).where(Page.slug.like(f"test-{suffix}-%"))
            await session.execute(delete(PageAsset).where(PageAsset.page_id.in_(page_ids)))
            await session.execute(delete(PageAddress).where(PageAddress.page_id.in_(page_ids)))
            await session.execute(delete(Page).where(Page.id.in_(page_ids)))
            await session.execute(delete(PostTag).where(PostTag.post_id.in_(post_ids)))
            await session.execute(delete(PostAsset).where(PostAsset.post_id.in_(post_ids)))
            await session.execute(delete(Post).where(Post.id.in_(post_ids)))
            await session.execute(delete(TaxonomyAddress).where(TaxonomyAddress.slug.like(f"test-{suffix}-%")))
            for model in (Category, Tag):
                await session.execute(delete(model).where(model.slug.like(f"test-{suffix}-%")))
            await session.execute(delete(CoverGeneration).where(CoverGeneration.actor_id == actor))
            await session.execute(delete(Asset).where(Asset.uploader_id == actor))
            await session.execute(delete(AuditEvent).where(AuditEvent.actor_id == actor))
            await session.execute(delete(Admin).where(Admin.id == actor))
            await session.commit()
        await engine.dispose()


@pytest.mark.integration
async def test_independent_page_history_visibility_and_image_lifecycle(blog_database):
    db = blog_database
    first = f"test-{db.suffix}-about"
    second = f"test-{db.suffix}-profile"
    key = f"article/{db.suffix}.webp"
    image_id = new_uuid7()
    async with db.factory() as session:
        session.add(
            Asset(
                id=image_id,
                uploader_type="admin",
                uploader_id=db.actor,
                storage_driver="local",
                file_key=key,
                original_name="photo.webp",
                mime_type="image/webp",
                file_size=10,
                file_hash=db.suffix * 2,
                url=f"/static/uploads/{key}",
                scene="article",
            )
        )
        await session.commit()
    data = PageCreate(
        title="页面",
        slug=first,
        status="public",
        html_content=f'<h1>自定义</h1><img src="/static/uploads/{key}" alt="">',
    )
    async with db.service() as service:
        original = await service.save_page(data)
        update = PageUpdate(**{**data.model_dump(), "slug": second}, revision=original.revision)
        current = await service.save_page(update, original.id)
        with pytest.raises(AppException) as stale:
            await service.save_page(update, original.id)
        assert stale.value.status_code == 412
        with pytest.raises(AppException) as occupied:
            await service.save_page(data)
        assert occupied.value.status_code == 409
    async with db.factory() as session:
        public = PublicBlogService(session=session, settings=db.settings)
        assert (await public.page_location(first)).slug == second
        assert (await public.public_page(second)).description == "自定义"
        assert await AssetRepository(session).is_referenced_by_article(image_id)
    async with db.service() as service:
        await service.page_lifecycle(
            PageChange(targets=[PostTarget(id=current.id, revision=current.revision)]), restore=False
        )
    async with db.factory() as session:
        public = PublicBlogService(session=session, settings=db.settings)
        assert (await public.page_location(first)).slug is None
        with pytest.raises(AppException) as missing:
            await public.public_page(second)
        assert missing.value.status_code == 404
        assert await AssetRepository(session).is_referenced_by_article(image_id)
    async with db.service() as service:
        await service.page_lifecycle(
            PageChange(targets=[PostTarget(id=current.id, revision=current.revision + 1)]), restore=True
        )
        restored = await service.get_page(current.id)
        assert restored.status == "hidden"
        await service.save_page(
            PageUpdate(
                title="新标题", slug=second, status="hidden", html_content="<p>新内容</p>", revision=restored.revision
            ),
            current.id,
        )
    async with db.factory() as session:
        assert not await AssetRepository(session).is_referenced_by_article(image_id)


@pytest.mark.integration
async def test_cover_generation_confirmation_and_deduplication(blog_database, monkeypatch):
    db = blog_database
    key = new_uuid7().hex
    db.settings.settings_encryption_key = key
    db.settings.ai_allow_private_network = True
    config = AISettingValue(
        enabled=True,
        base_url="https://127.0.0.1/v1",
        api_key_ciphertext=encrypt_secret(new_uuid7().hex, key),
        image_model="test-image",
    )
    monkeypatch.setattr(
        SystemSettingRepository, "get", AsyncMock(return_value=SimpleNamespace(setting_value=config.model_dump()))
    )
    image = BytesIO()
    Image.new("RGB", (940, 400), "blue").save(image, "PNG")
    calls = 0
    started = asyncio.Event()
    release = asyncio.Event()

    async def upstream(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            started.set()
            await asyncio.wait_for(release.wait(), timeout=10)
            raise httpx.ReadTimeout("test", request=request)
        return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(image.getvalue()).decode()}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as http, db.factory() as session:
        service = AIImageService(
            session=session,
            session_factory=db.factory,
            settings=db.settings,
            metadata=db.metadata,
            storage=db.storage,
            actor_id=db.actor,
            http_client=http,
        )
        first = CoverGenerateInput(title="超时")
        pending = asyncio.create_task(service.generate_blog_cover(first))
        try:
            await asyncio.wait_for(started.wait(), timeout=5)
            async with db.factory() as concurrent:
                other = AIImageService(
                    session=concurrent,
                    session_factory=db.factory,
                    settings=db.settings,
                    metadata=db.metadata,
                    storage=db.storage,
                    actor_id=db.actor,
                    http_client=http,
                )
                assert (await other.generation_status(first.operation_id)).state == "pending"
                with pytest.raises(AppException) as conflict:
                    await other.generate_blog_cover(first)
                assert conflict.value.status_code == 409
        finally:
            release.set()
            await asyncio.gather(pending, return_exceptions=True)
        with pytest.raises(AppException) as timeout:
            await pending
        assert timeout.value.status_code == 504
        assert (await service.generation_status(first.operation_id)).state == "unknown"
        with pytest.raises(AppException) as duplicate:
            await service.generate_blog_cover(first)
        assert duplicate.value.status_code == 409
        assert calls == 1
        second = CoverGenerateInput(title="生成")
        result = await service.generate_blog_cover(second)
        status = await service.generation_status(second.operation_id)
        assert status.state == "succeeded" and status.asset == result.asset
        assert result.asset.mime_type == "image/webp"
        with pytest.raises(AppException) as repeated:
            await service.generate_blog_cover(second)
        assert repeated.value.status_code == 409
        assert calls == 2
        reused = await service.generate_blog_cover(CoverGenerateInput(title="相同图片"))
        assert reused.asset.id == result.asset.id
        async with db.factory() as reader:
            events = list(await reader.scalars(select(AuditEvent).where(AuditEvent.actor_id == db.actor)))
            assert sorted(event.result for event in events) == ["failed", "succeeded", "succeeded"]
            for event in events:
                if event.result == "succeeded":
                    assert event.changed_fields["asset_id"] == str(result.asset.id)


@pytest.mark.integration
async def test_lifecycle_and_taxonomy_transactions_cover_recycle_bin(blog_database):
    db = blog_database
    async with db.service() as service:
        category = await service.create_taxonomy(
            "categories", TaxonomyCreate(name=f"分类{db.suffix}", slug=f"test-{db.suffix}-category")
        )
        tag = await service.create_taxonomy(
            "tags", TaxonomyCreate(name=f"标签{db.suffix}", slug=f"test-{db.suffix}-tag")
        )
        other = await service.create_taxonomy(
            "tags", TaxonomyCreate(name=f"其他{db.suffix}", slug=f"test-{db.suffix}-other")
        )
        post = await service.create_post(
            PostCreate(
                title="标题",
                slug=f"test-{db.suffix}-post",
                markdown="正文",
                category_id=category.id,
                tag_ids=[tag.id, other.id],
            )
        )
        first_published = post.published_at
        post = await service.update_status(post.id, PostStatusUpdate(revision=post.revision, status="hidden"))
        post = await service.update_post(
            post.id,
            PostUpdate(
                title="编辑后",
                markdown="新正文",
                category_id=category.id,
                tag_ids=[tag.id, other.id],
                revision=post.revision,
            ),
        )
        assert post.status == "hidden" and post.published_at == first_published
        impact = await service.deletion_impact("categories", [category.id])
        await service.change_lifecycle(
            PostBatch(targets=[PostTarget(id=post.id, revision=post.revision)]), action="delete"
        )
        with pytest.raises(AppException) as stale:
            await service.delete_taxonomy(
                "categories", TaxonomyDelete(target_ids=[category.id], confirmation=impact.confirmation)
            )
        assert stale.value.code == ErrorCode.BLOG_DELETE_IMPACT_CHANGED
        impact = await service.deletion_impact("categories", [category.id])
        assert impact.affected_posts == 1
        await service.delete_taxonomy(
            "categories", TaxonomyDelete(target_ids=[category.id], confirmation=impact.confirmation)
        )
        tag_impact = await service.deletion_impact("tags", [tag.id])
        await service.delete_taxonomy("tags", TaxonomyDelete(target_ids=[tag.id], confirmation=tag_impact.confirmation))
        deleted = await service.get_post(post.id)
        assert deleted.category is None
        assert [item.id for item in deleted.tags] == [other.id]
        await service.change_one_lifecycle(post.id, deleted.revision, action="restore")
        restored = await service.get_post(post.id)
        assert restored.status == "hidden" and restored.deleted_at is None
        assert restored.published_at == first_published and restored.markdown == "新正文"


@pytest.mark.integration
async def test_concurrent_article_edits_reject_stale_revision(blog_database):
    db = blog_database
    async with db.service() as service:
        post = await service.create_post(
            PostCreate(title="原文", slug=f"test-{db.suffix}-concurrency", markdown="正文")
        )

    async def edit(title):
        async with db.service() as service:
            return await service.update_post(post.id, PostUpdate(title=title, markdown="正文", revision=post.revision))

    results = await asyncio.gather(edit("修改一"), edit("修改二"), return_exceptions=True)
    assert sum(not isinstance(result, BaseException) for result in results) == 1
    assert any(isinstance(result, AppException) and result.status_code == 412 for result in results)


@pytest.mark.integration
async def test_hidden_and_deleted_posts_protect_images_in_single_and_batch_delete(blog_database):
    db = blog_database
    asset_id = new_uuid7()
    key = f"article/{db.suffix}.png"
    now = datetime.now(UTC)
    async with db.factory() as session:
        session.add(
            Asset(
                id=asset_id,
                uploader_type="admin",
                uploader_id=db.actor,
                storage_driver="local",
                file_key=key,
                original_name="image.png",
                mime_type="image/png",
                file_size=10,
                file_hash=db.suffix * 2,
                url=f"/static/uploads/{key}",
                scene="article",
                created_at=now,
                updated_at=now,
            )
        )
        await session.commit()
    async with db.service() as service:
        post = await service.create_post(
            PostCreate(
                title="带图片",
                slug=f"test-{db.suffix}-image",
                markdown=f"![图片](/static/uploads/{key})",
                cover_asset_id=asset_id,
            )
        )
        post = await service.update_status(post.id, PostStatusUpdate(revision=post.revision, status="hidden"))
        for deleted in (False, True):
            if deleted:
                await service.change_one_lifecycle(post.id, post.revision, action="delete")
            async with db.factory() as session:
                assets = AssetService(
                    session=session,
                    session_factory=db.factory,
                    settings=db.settings,
                    storage=db.storage,
                    metadata=db.metadata,
                )
                with pytest.raises(AppException) as single:
                    await assets.delete(asset_id=asset_id, actor_id=db.actor)
                assert single.value.status_code == 409
                with pytest.raises(AppException):
                    await assets.delete_bulk(asset_ids=[asset_id], actor_id=db.actor)
                assert await AssetRepository(session).get(asset_id) is not None


@pytest.mark.integration
async def test_batch_revision_conflict_rolls_back_every_target(blog_database):
    db = blog_database
    async with db.service() as service:
        posts = [
            await service.create_post(PostCreate(title=f"文章{i}", slug=f"test-{db.suffix}-{i}", markdown="正文"))
            for i in range(2)
        ]
        with pytest.raises(AppException):
            await service.change_lifecycle(
                PostBatch(targets=[PostTarget(id=posts[0].id, revision=1), PostTarget(id=posts[1].id, revision=99)]),
                action="delete",
            )
        assert (await service.get_post(posts[0].id)).deleted_at is None
        assert (await service.get_post(posts[1].id)).deleted_at is None


@pytest.mark.integration
async def test_content_dates_series_visibility_and_permanent_addresses(blog_database):
    db = blog_database
    base = f"test-{db.suffix}-"
    async with db.service() as service:
        tag = await service.create_taxonomy("tags", TaxonomyCreate(name=base, slug=base + "old"))
        post = await service.create_post(PostCreate(title="章节", slug=base + "one", markdown="正文", tag_ids=[tag.id]))
        pinned = await service.update_post_type(post.id, PostTypeUpdate(post_type="pinned", revision=post.revision))
        assert pinned.content_updated_at == post.published_at
        edited = await service.update_post(
            post.id, PostUpdate(revision=pinned.revision, title="章节", markdown="新正文", tag_ids=[tag.id])
        )
        assert edited.content_updated_at > post.published_at
        metadata = await service.update_post(
            post.id,
            PostUpdate(
                revision=edited.revision,
                title="章节",
                markdown="新正文",
                tag_ids=[tag.id],
                seo=ArticleSearch(title="不同的搜索标题", index_mode="noindex"),
            ),
        )
        assert metadata.content_updated_at == edited.content_updated_at
    async with db.service() as service, pytest.raises(AppException) as bad_selection:
        await service.update_taxonomy(
            "tags",
            tag.id,
            TaxonomyUpdate(
                revision=tag.revision,
                name=tag.name,
                slug=tag.slug,
                seo=TopicSearch(series=True, selections=[base + "missing"]),
            ),
        )
    assert bad_selection.value.status_code == 422
    async with db.service() as service:
        for slug in ("second", "third"):
            tag = await service.update_taxonomy(
                "tags",
                tag.id,
                TaxonomyUpdate(
                    revision=tag.revision,
                    name=tag.name,
                    slug=base + slug,
                    seo=TopicSearch(series=True, selections=[post.slug]),
                ),
            )
    async with db.factory() as session:
        public = PublicBlogService(session=session, settings=db.settings)
        assert (await public.taxonomy_location("tags", base + "old", True)).slug == tag.slug
        chapter = await public.get_post(post.slug)
        assert not chapter.indexable
        assert chapter.series[0].chapters[0].slug == post.slug
        assert chapter.updated_at == edited.content_updated_at
    async with db.service() as service:
        await service.update_status(post.id, PostStatusUpdate(revision=metadata.revision, status="hidden"))
    async with db.factory() as session:
        public = PublicBlogService(session=session, settings=db.settings)
        assert (await public.taxonomy_location("tags", base + "old", False)).slug is None
    async with db.service() as service, pytest.raises(AppException) as caught:
        await service.create_taxonomy("tags", TaxonomyCreate(name=base + "conflict", slug=base + "old"))
    assert caught.value.status_code == 409


@pytest.mark.integration
async def test_generated_summary_tracks_edits_without_replacing_manual_input(blog_database):
    db = blog_database
    slug = f"test-{db.suffix}-summary"
    async with db.service() as service:
        post = await service.create_post(PostCreate(title="标题", slug=slug, markdown="# 标题\n\n首段内容"))
    assert post.summary == ""
    async with db.factory() as session:
        reader = PublicBlogService(session=session, settings=db.settings)
        assert (await reader.get_post(slug)).summary == "首段内容"

    keyword = f"自动摘要{db.suffix}"
    for manual, body, expected in [(" ", keyword, keyword), ("人工", keyword, "人工"), ("", "新摘要", "新摘要")]:
        async with db.service() as service:
            post = await service.update_post(
                post.id, PostUpdate(title="标题", revision=post.revision, summary=manual, markdown=body)
            )
        assert post.summary == manual
        async with db.factory() as session:
            reader = PublicBlogService(session=session, settings=db.settings)
            assert (await reader.get_post(slug)).summary == expected
            results = await reader.list_posts(PublicPostQuery(q=keyword))
            assert [item.slug for item in results.items] == ([slug] if expected == keyword else [])


@pytest.mark.integration
async def test_public_reading_search_taxonomy_and_lifecycle_visibility(blog_database):
    db = blog_database
    async with db.service() as service:
        category = await service.create_taxonomy(
            "categories", TaxonomyCreate(name=f"公开分类{db.suffix}", slug=f"test-{db.suffix}-public")
        )
        tag = await service.create_taxonomy(
            "tags", TaxonomyCreate(name=f"公开标签{db.suffix}", slug=f"test-{db.suffix}-tag")
        )
        post = await service.create_post(
            PostCreate(
                title="Literal 100%_",
                summary="FastAPI 摘要",
                markdown="# 正文\n\n正文独有关键词",
                slug=f"test-{db.suffix}-public-post",
                category_id=category.id,
                tag_ids=[tag.id],
            )
        )
        decoy = await service.create_post(
            PostCreate(
                title="Literal 100xy", markdown="其他正文", slug=f"test-{db.suffix}-decoy", category_id=category.id
            )
        )
    async with db.factory() as session:
        reader = PublicBlogService(session=session, settings=db.settings)
        result = await reader.list_posts(PublicPostQuery(q="100%_", category=category.slug))
        assert [item.slug for item in result.items] == [post.slug]
        assert (await reader.list_posts(PublicPostQuery(q="fastapi", category=category.slug))).total == 1
        assert (await reader.list_posts(PublicPostQuery(q="正文独有关键词", category=category.slug))).total == 0
        assert (await reader.get_taxonomy("categories", category.slug)).post_count == 2
        assert (await reader.get_taxonomy("tags", tag.slug)).post_count == 1
        assert "正文独有关键词" in (await reader.get_post(post.slug)).html
        paged = await reader.list_posts(PublicPostQuery(category=category.slug, page_size=1, page=2))
        assert paged.total == 2 and len(paged.items) == 1
    async with db.service() as service:
        await service.update_status(post.id, PostStatusUpdate(revision=post.revision, status="hidden"))
        await service.change_lifecycle(
            PostBatch(targets=[PostTarget(id=decoy.id, revision=decoy.revision)]), action="delete"
        )
    async with db.factory() as session:
        reader = PublicBlogService(session=session, settings=db.settings)
        assert (await reader.list_posts(PublicPostQuery(category=category.slug))).total == 0
        for slug in (post.slug, decoy.slug, "missing-post"):
            with pytest.raises(AppException) as error:
                await reader.get_post(slug)
            assert error.value.status_code == 404
        empty_category = await reader.get_taxonomy("categories", category.slug)
        assert empty_category.slug == category.slug and empty_category.post_count == 0
        all_categories = await reader.list_taxonomy("categories", page=1, page_size=100, include_empty=True)
        assert any(item.slug == category.slug and item.post_count == 0 for item in all_categories.items)
        non_empty_categories = await reader.list_taxonomy("categories", page=1, page_size=100, include_empty=False)
        assert all(item.slug != category.slug for item in non_empty_categories.items)
        with pytest.raises(AppException) as missing_category:
            await reader.get_taxonomy("categories", f"missing-{db.suffix}")
        assert missing_category.value.status_code == 404
        with pytest.raises(AppException) as missing_reco:
            await reader.list_category_recommendations(f"missing-{db.suffix}", limit=6)
        assert missing_reco.value.status_code == 404
        with pytest.raises(AppException) as empty_tag:
            await reader.get_taxonomy("tags", tag.slug)
        assert empty_tag.value.status_code == 404


@pytest.mark.integration
async def test_cross_category_recommendations_prioritize_shared_tags_and_exclude_current(blog_database):
    db = blog_database
    async with db.service() as service:
        cat_a = await service.create_taxonomy(
            "categories", TaxonomyCreate(name=f"分类A{db.suffix}", slug=f"test-{db.suffix}-cat-a")
        )
        cat_b = await service.create_taxonomy(
            "categories", TaxonomyCreate(name=f"分类B{db.suffix}", slug=f"test-{db.suffix}-cat-b")
        )
        shared_tag = await service.create_taxonomy(
            "tags", TaxonomyCreate(name=f"共用标签{db.suffix}", slug=f"test-{db.suffix}-shared")
        )
        await service.create_post(
            PostCreate(
                title="本分类文章",
                slug=f"test-{db.suffix}-self-post",
                markdown="正文",
                category_id=cat_a.id,
                tag_ids=[shared_tag.id],
            )
        )
        matched_other = await service.create_post(
            PostCreate(
                title="跨栏同标签普通文章",
                slug=f"test-{db.suffix}-cross-matched",
                markdown="正文",
                category_id=cat_b.id,
                tag_ids=[shared_tag.id],
            )
        )
        unmatched_other = await service.create_post(
            PostCreate(
                title="跨栏无同标签普通文章",
                slug=f"test-{db.suffix}-cross-plain",
                markdown="正文",
                category_id=cat_b.id,
            )
        )
        highlighted_other = await service.create_post(
            PostCreate(
                title="跨栏首页推荐文章",
                slug=f"test-{db.suffix}-cross-rec",
                markdown="正文",
                post_type="recommended",
                category_id=cat_b.id,
                tag_ids=[shared_tag.id],
            )
        )
    async with db.factory() as session:
        reader = PublicBlogService(session=session, settings=db.settings)
        items = await reader.list_category_recommendations(cat_a.slug, limit=6)
        slugs = [item.slug for item in items]
        assert f"test-{db.suffix}-self-post" not in slugs
        assert slugs.index(matched_other.slug) < slugs.index(unmatched_other.slug)
        assert slugs.index(unmatched_other.slug) < slugs.index(highlighted_other.slug)


@pytest.mark.integration
async def test_article_detail_sidebar_posts_exclude_page_items_and_prioritize_same_category(blog_database):
    db = blog_database
    async with db.service() as service:
        cat_a = await service.create_taxonomy(
            "categories", TaxonomyCreate(name=f"同类A{db.suffix}", slug=f"test-{db.suffix}-same-a")
        )
        cat_b = await service.create_taxonomy(
            "categories", TaxonomyCreate(name=f"异类B{db.suffix}", slug=f"test-{db.suffix}-other-b")
        )
        created_same = []
        for idx in range(8):
            created_same.append(
                await service.create_post(
                    PostCreate(
                        title=f"同类文章{idx}",
                        slug=f"test-{db.suffix}-same-{idx}",
                        markdown="正文",
                        post_type="recommended" if idx == 0 else "normal",
                        category_id=cat_a.id,
                    )
                )
            )
        other_post = await service.create_post(
            PostCreate(
                title="其他分类补位文章",
                slug=f"test-{db.suffix}-other-post",
                markdown="正文",
                category_id=cat_b.id,
            )
        )
    target = created_same[4]
    async with db.factory() as session:
        reader = PublicBlogService(session=session, settings=db.settings)
        detail = await reader.get_post(target.slug)
        occupied = {target.slug}
        if detail.prev_post:
            occupied.add(detail.prev_post.slug)
        if detail.next_post:
            occupied.add(detail.next_post.slug)
        occupied.update(item.slug for item in detail.related_posts)
        sidebar_slugs = [item.slug for item in detail.sidebar_posts]
        assert len(sidebar_slugs) <= 6
        assert occupied.isdisjoint(sidebar_slugs)
        same_slugs = {item.slug for item in created_same}
        remaining_same = same_slugs - occupied
        assert remaining_same.issubset(sidebar_slugs)
        if len(remaining_same) < 6:
            assert other_post.slug in sidebar_slugs
