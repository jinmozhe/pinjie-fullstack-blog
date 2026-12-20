from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query, Response

from app.api.dependencies import PublicBlogServiceDependency
from app.core.context import current_request_id
from app.core.response import ResponseModel, success_response

from .page_schemas import PageDirectory, PageLocation, PublicPage
from .public_schemas import (
    PublicHomePage,
    PublicHomeQuery,
    PublicPostPage,
    PublicPostQuery,
    PublicPostRead,
    PublicPostSummary,
    PublicTaxonomyCount,
    PublicTaxonomyPage,
)
from .schemas import Slug, TaxonomyKind


def no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(
    prefix="/blog",
    tags=["公开博客"],
    dependencies=[Depends(no_store)],
    responses={
        404: {"description": "内容不存在或不可公开访问"},
        422: {"description": "查询参数无效"},
        503: {"description": "文章服务暂时不可用"},
    },
)
PublicSlug = Annotated[str, Path(min_length=1, max_length=120, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]


@router.get("/pages", response_model=ResponseModel[PageDirectory], summary="公开单页面站点地图分片")
async def page_directory(
    service: PublicBlogServiceDependency, page: Annotated[int, Query(ge=1, le=1000000)] = 1
) -> ResponseModel[PageDirectory]:
    return success_response(data=await service.page_directory(page), request_id=current_request_id())


@router.get(
    "/page-location", response_model=ResponseModel[PageLocation], summary="解析公开历史网址，省略标识时定位关于页"
)
async def page_location(service: PublicBlogServiceDependency, slug: Slug | None = None) -> ResponseModel[PageLocation]:
    return success_response(data=await service.page_location(slug), request_id=current_request_id())


@router.get("/pages/{slug}", response_model=ResponseModel[PublicPage], summary="读取公开单页面")
async def public_page(service: PublicBlogServiceDependency, slug: PublicSlug) -> ResponseModel[PublicPage]:
    return success_response(data=await service.public_page(slug), request_id=current_request_id())


@router.get(
    "/taxonomy-location/{kind}/{slug}",
    response_model=ResponseModel[PageLocation],
    summary="解析分类、标签与专题的历史地址",
)
async def taxonomy_location(
    kind: TaxonomyKind, slug: PublicSlug, service: PublicBlogServiceDependency, series: bool = False
) -> ResponseModel[PageLocation]:
    return success_response(
        data=await service.taxonomy_location(kind.value, slug, series), request_id=current_request_id()
    )


@router.get("/home", response_model=ResponseModel[PublicHomePage], summary="读取首页置顶大图、推荐文章与普通最新文章")
async def public_home(
    service: PublicBlogServiceDependency, query: Annotated[PublicHomeQuery, Query()]
) -> ResponseModel[PublicHomePage]:
    return success_response(data=await service.home(query), request_id=current_request_id())


@router.get("/posts", response_model=ResponseModel[PublicPostPage], summary="分页读取或搜索公开文章标题和摘要")
async def public_posts(
    service: PublicBlogServiceDependency, query: Annotated[PublicPostQuery, Query()]
) -> ResponseModel[PublicPostPage]:
    return success_response(data=await service.list_posts(query), request_id=current_request_id())


@router.get("/posts/{slug}", response_model=ResponseModel[PublicPostRead], summary="读取公开文章与安全渲染正文")
async def public_post(slug: PublicSlug, service: PublicBlogServiceDependency) -> ResponseModel[PublicPostRead]:
    return success_response(data=await service.get_post(slug), request_id=current_request_id())


@router.get(
    "/taxonomy/{kind}",
    response_model=ResponseModel[PublicTaxonomyPage],
    summary="分页读取公开分类或标签",
)
async def public_taxonomies(
    kind: TaxonomyKind,
    service: PublicBlogServiceDependency,
    page: Annotated[int, Query(ge=1, le=1000000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
    category: Annotated[
        Slug | None,
        Query(description="仅 kind=tags 时生效：按指定分类标识聚合相关标签并按分类内公开文章数倒序返回"),
    ] = None,
    featured_only: Annotated[bool, Query(description="仅标签列表可用，仅返回有公开文章的首页推荐标签")] = False,
    include_empty: Annotated[
        bool,
        Query(description="仅 kind=categories 时生效：是否包含尚无公开文章的后台分类，默认仅返回有公开文章的分类"),
    ] = False,
) -> ResponseModel[PublicTaxonomyPage]:
    return success_response(
        data=await service.list_taxonomy(
            kind.value,
            page=page,
            page_size=page_size,
            category=category,
            include_empty=include_empty,
            featured_only=featured_only,
        ),
        request_id=current_request_id(),
    )


@router.get(
    "/taxonomy/{kind}/{slug}",
    response_model=ResponseModel[PublicTaxonomyCount],
    summary="读取公开分类或标签名称与文章数量",
)
async def public_taxonomy(
    kind: TaxonomyKind, slug: PublicSlug, service: PublicBlogServiceDependency
) -> ResponseModel[PublicTaxonomyCount]:
    return success_response(data=await service.get_taxonomy(kind.value, slug), request_id=current_request_id())


@router.get(
    "/taxonomy/categories/{slug}/recommendations",
    response_model=ResponseModel[list[PublicPostSummary]],
    summary="按分类读取按周轮换的跨栏推荐公开文章",
)
async def public_category_recommendations(
    slug: PublicSlug,
    service: PublicBlogServiceDependency,
    limit: Annotated[int, Query(ge=1, le=12, description="跨栏推荐返回篇数，默认 6 篇")] = 6,
) -> ResponseModel[list[PublicPostSummary]]:
    return success_response(
        data=await service.list_category_recommendations(slug, limit=limit),
        request_id=current_request_id(),
    )
