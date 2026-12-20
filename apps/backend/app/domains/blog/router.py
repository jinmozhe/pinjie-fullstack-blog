import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.api.dependencies import (
    AdminSystemSettingsServiceDependency,
    AIImageServiceDependency,
    BlogServiceDependency,
    require_admin_csrf,
    require_any_permission,
    require_permission,
)
from app.core.context import current_request_id
from app.core.response import ResponseModel, success_response
from app.domains.admin.permissions import PermissionCode
from app.domains.settings.schemas import BlogCoverAIOptionsRead

from .page_schemas import (
    PageChange,
    PageCreate,
    PageList,
    PagePreview,
    PagePreviewInput,
    PageQuery,
    PageRead,
    PageSummary,
    PageUpdate,
)
from .schemas import (
    BlogBatchResult,
    CoverGenerateInput,
    CoverGenerateResult,
    CoverGenerationStatus,
    MarkdownPreview,
    MarkdownPreviewInput,
    PostBatch,
    PostCreate,
    PostListQuery,
    PostPage,
    PostRead,
    PostSlugSuggestInput,
    PostStatusUpdate,
    PostTypeUpdate,
    PostUpdate,
    RevisionInput,
    SlugSuggestion,
    TagFeaturedUpdate,
    TaxonomyCreate,
    TaxonomyDelete,
    TaxonomyImpact,
    TaxonomyPage,
    TaxonomyRead,
    TaxonomySlugSuggestInput,
    TaxonomySortUpdate,
    TaxonomyTargets,
    TaxonomyUpdate,
)


def no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(
    prefix="/admin/blog",
    tags=["博客管理"],
    dependencies=[Depends(no_store)],
    responses={
        401: {"description": "需要管理员认证"},
        403: {"description": "权限或 CSRF 校验失败"},
        404: {"description": "目标不存在"},
        409: {"description": "标识或状态冲突"},
        412: {"description": "修订号或删除影响已变化"},
        503: {"description": "内容服务暂时不可用"},
    },
)


@router.get(
    "/pages",
    response_model=ResponseModel[PageList],
    summary="单页面列表与回收站",
    dependencies=[Depends(require_permission(PermissionCode.PAGES_READ))],
)
async def list_pages(service: BlogServiceDependency, query: Annotated[PageQuery, Query()]) -> ResponseModel[PageList]:
    return success_response(data=await service.list_pages(query), request_id=current_request_id())


@router.post(
    "/pages",
    response_model=ResponseModel[PageRead],
    status_code=201,
    summary="新建单页面",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.PAGES_CREATE))],
)
async def create_page(service: BlogServiceDependency, payload: PageCreate) -> ResponseModel[PageRead]:
    return success_response(data=await service.save_page(payload), request_id=current_request_id())


@router.post(
    "/pages/preview",
    response_model=ResponseModel[PagePreview],
    summary="预览单页面正文",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.PAGES_READ))],
)
async def preview_page(service: BlogServiceDependency, payload: PagePreviewInput) -> ResponseModel[PagePreview]:
    return success_response(data=await service.preview_page(payload), request_id=current_request_id())


@router.post(
    "/pages/delete-batch",
    response_model=ResponseModel[BlogBatchResult],
    summary="移入单页面回收站",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.PAGES_DELETE))],
)
async def delete_pages(service: BlogServiceDependency, payload: PageChange) -> ResponseModel[BlogBatchResult]:
    return success_response(data=await service.page_lifecycle(payload, restore=False), request_id=current_request_id())


@router.post(
    "/pages/restore-batch",
    response_model=ResponseModel[BlogBatchResult],
    summary="恢复单页面并保持隐藏",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.PAGES_RESTORE))],
)
async def restore_pages(service: BlogServiceDependency, payload: PageChange) -> ResponseModel[BlogBatchResult]:
    return success_response(data=await service.page_lifecycle(payload, restore=True), request_id=current_request_id())


@router.get(
    "/pages/{page_id}",
    response_model=ResponseModel[PageRead],
    summary="读取单页面源码",
    dependencies=[Depends(require_permission(PermissionCode.PAGES_READ))],
)
async def get_page(service: BlogServiceDependency, page_id: uuid.UUID) -> ResponseModel[PageRead]:
    return success_response(data=await service.get_page(page_id), request_id=current_request_id())


@router.put(
    "/pages/{page_id}",
    response_model=ResponseModel[PageRead],
    summary="保存单页面及图片引用",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.PAGES_UPDATE))],
)
async def update_page(
    service: BlogServiceDependency, page_id: uuid.UUID, payload: PageUpdate
) -> ResponseModel[PageRead]:
    return success_response(data=await service.save_page(payload, page_id), request_id=current_request_id())


@router.patch(
    "/pages/{page_id}/status",
    response_model=ResponseModel[PageSummary],
    summary="切换单页面公开状态",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.PAGES_UPDATE))],
)
async def change_page_status(
    service: BlogServiceDependency, page_id: uuid.UUID, payload: PostStatusUpdate
) -> ResponseModel[PageSummary]:
    return success_response(data=await service.change_page_status(page_id, payload), request_id=current_request_id())


@router.get(
    "/posts",
    response_model=ResponseModel[PostPage],
    summary="分页查看文章或回收站",
    dependencies=[Depends(require_permission(PermissionCode.POSTS_READ))],
)
async def list_posts(
    service: BlogServiceDependency, query: Annotated[PostListQuery, Query()]
) -> ResponseModel[PostPage]:
    return success_response(data=await service.list_posts(query), request_id=current_request_id())


@router.post(
    "/posts",
    response_model=ResponseModel[PostRead],
    status_code=201,
    summary="创建并发布文章",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_CREATE))],
)
async def create_post(payload: PostCreate, service: BlogServiceDependency) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.create_post(payload), request_id=current_request_id(), message="文章已发布"
    )


@router.post(
    "/preview",
    response_model=ResponseModel[MarkdownPreview],
    summary="预览 Markdown，不保存草稿",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_READ))],
)
async def preview_markdown(
    payload: MarkdownPreviewInput, service: BlogServiceDependency
) -> ResponseModel[MarkdownPreview]:
    return success_response(
        data=await service.preview(payload.markdown, title=payload.title, post_id=payload.post_id),
        request_id=current_request_id(),
    )


@router.post(
    "/posts/slug-suggest",
    response_model=ResponseModel[SlugSuggestion],
    summary="按文章标题提炼关键词并生成当前唯一网址标识",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_CREATE))],
)
async def suggest_post_slug(
    payload: PostSlugSuggestInput, service: BlogServiceDependency
) -> ResponseModel[SlugSuggestion]:
    return success_response(data=await service.suggest_post_slug(payload), request_id=current_request_id())


@router.get(
    "/cover/ai-options",
    response_model=ResponseModel[BlogCoverAIOptionsRead],
    summary="获取文章编辑器所需的 AI 封面生成选项与风格预设",
    dependencies=[Depends(require_any_permission(PermissionCode.POSTS_CREATE, PermissionCode.POSTS_UPDATE))],
)
async def get_cover_ai_options(
    service: AdminSystemSettingsServiceDependency,
) -> ResponseModel[BlogCoverAIOptionsRead]:
    return success_response(data=await service.blog_cover_ai_options(), request_id=current_request_id())


@router.get(
    "/cover/generations/{operation_id}",
    response_model=ResponseModel[CoverGenerationStatus],
    summary="核对当前管理员的一次封面生成结果，不会发出生图请求",
    dependencies=[Depends(require_any_permission(PermissionCode.POSTS_CREATE, PermissionCode.POSTS_UPDATE))],
)
async def get_cover_generation(
    operation_id: uuid.UUID, service: AIImageServiceDependency
) -> ResponseModel[CoverGenerationStatus]:
    return success_response(data=await service.generation_status(operation_id), request_id=current_request_id())


@router.post(
    "/cover/generate",
    responses={502: {"description": "上游调用异常，请核对操作结果"}, 504: {"description": "上游超时，结果未知"}},
    response_model=ResponseModel[CoverGenerateResult],
    summary="结合文章内容与提示词模板调用第三方 AI 生成封面图并入库资产",
    dependencies=[
        Depends(require_admin_csrf),
        Depends(require_any_permission(PermissionCode.POSTS_CREATE, PermissionCode.POSTS_UPDATE)),
    ],
)
async def generate_blog_cover(
    payload: CoverGenerateInput,
    service: AIImageServiceDependency,
) -> ResponseModel[CoverGenerateResult]:
    return success_response(
        data=await service.generate_blog_cover(payload),
        request_id=current_request_id(),
        message="封面图已生成并入库",
    )


@router.post(
    "/posts/delete-batch",
    response_model=ResponseModel[BlogBatchResult],
    summary="批量将文章移入回收站",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_DELETE))],
)
async def delete_posts(payload: PostBatch, service: BlogServiceDependency) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.change_lifecycle(payload, action="delete"),
        request_id=current_request_id(),
        message="文章已移入回收站",
    )


@router.post(
    "/posts/restore-batch",
    response_model=ResponseModel[BlogBatchResult],
    summary="批量恢复文章并保持隐藏",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_RESTORE))],
)
async def restore_posts(payload: PostBatch, service: BlogServiceDependency) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.change_lifecycle(payload, action="restore"),
        request_id=current_request_id(),
        message="文章已恢复为隐藏",
    )


@router.get(
    "/posts/{post_id}",
    response_model=ResponseModel[PostRead],
    summary="查看文章当前内容",
    dependencies=[Depends(require_permission(PermissionCode.POSTS_READ))],
)
async def get_post(post_id: uuid.UUID, service: BlogServiceDependency) -> ResponseModel[PostRead]:
    return success_response(data=await service.get_post(post_id), request_id=current_request_id())


@router.put(
    "/posts/{post_id}",
    response_model=ResponseModel[PostRead],
    summary="保存文章并立即生效，保持原公开状态",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_UPDATE))],
)
async def update_post(
    post_id: uuid.UUID, payload: PostUpdate, service: BlogServiceDependency
) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.update_post(post_id, payload), request_id=current_request_id(), message="文章已保存"
    )


@router.patch(
    "/posts/{post_id}/status",
    response_model=ResponseModel[PostRead],
    summary="切换公开或隐藏，不重置首次发布时间",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_UPDATE))],
)
async def update_post_status(
    post_id: uuid.UUID, payload: PostStatusUpdate, service: BlogServiceDependency
) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.update_status(post_id, payload), request_id=current_request_id(), message="文章状态已更新"
    )


@router.patch(
    "/posts/{post_id}/type",
    response_model=ResponseModel[PostRead],
    summary="切换文章展示类型（普通、置顶、推荐）",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_UPDATE))],
)
async def update_post_type(
    post_id: uuid.UUID, payload: PostTypeUpdate, service: BlogServiceDependency
) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.update_post_type(post_id, payload),
        request_id=current_request_id(),
        message="文章类型已更新",
    )


@router.delete(
    "/posts/{post_id}",
    response_model=ResponseModel[BlogBatchResult],
    summary="将文章移入回收站",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_DELETE))],
)
async def delete_post(
    post_id: uuid.UUID, revision: Annotated[int, Query(gt=0)], service: BlogServiceDependency
) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.change_one_lifecycle(post_id, revision, action="delete"),
        request_id=current_request_id(),
        message="文章已移入回收站",
    )


@router.post(
    "/posts/{post_id}/restore",
    response_model=ResponseModel[BlogBatchResult],
    summary="恢复文章并保持隐藏",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.POSTS_RESTORE))],
)
async def restore_post(
    post_id: uuid.UUID, payload: RevisionInput, service: BlogServiceDependency
) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.change_one_lifecycle(post_id, payload.revision, action="restore"),
        request_id=current_request_id(),
        message="文章已恢复为隐藏",
    )


@router.get(
    "/categories",
    response_model=ResponseModel[TaxonomyPage],
    summary="分页查看分类",
    dependencies=[Depends(require_permission(PermissionCode.CATEGORIES_READ))],
)
async def list_categories(
    service: BlogServiceDependency,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> ResponseModel[TaxonomyPage]:
    return success_response(
        data=await service.list_taxonomy("categories", page=page, page_size=page_size), request_id=current_request_id()
    )


@router.post(
    "/categories",
    response_model=ResponseModel[TaxonomyRead],
    status_code=201,
    summary="创建分类",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.CATEGORIES_CREATE))],
)
async def create_category(payload: TaxonomyCreate, service: BlogServiceDependency) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.create_taxonomy("categories", payload), request_id=current_request_id(), message="分类已创建"
    )


@router.post(
    "/categories/slug-suggest",
    response_model=ResponseModel[SlugSuggestion],
    summary="按分类名称生成当前唯一网址标识",
    dependencies=[
        Depends(require_admin_csrf),
        Depends(require_any_permission(PermissionCode.CATEGORIES_CREATE, PermissionCode.CATEGORIES_UPDATE)),
    ],
)
async def suggest_category_slug(
    payload: TaxonomySlugSuggestInput, service: BlogServiceDependency
) -> ResponseModel[SlugSuggestion]:
    return success_response(
        data=await service.suggest_taxonomy_slug("categories", payload), request_id=current_request_id()
    )


@router.put(
    "/categories/{target_id}",
    response_model=ResponseModel[TaxonomyRead],
    summary="编辑分类",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.CATEGORIES_UPDATE))],
)
async def update_category(
    target_id: uuid.UUID, payload: TaxonomyUpdate, service: BlogServiceDependency
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.update_taxonomy("categories", target_id, payload),
        request_id=current_request_id(),
        message="分类已保存",
    )


@router.patch(
    "/categories/{target_id}/sort",
    response_model=ResponseModel[TaxonomyRead],
    summary="快捷更新分类排序值",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.CATEGORIES_UPDATE))],
)
async def update_category_sort(
    target_id: uuid.UUID, payload: TaxonomySortUpdate, service: BlogServiceDependency
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.update_taxonomy_sort("categories", target_id, payload),
        request_id=current_request_id(),
        message="分类排序已更新",
    )


@router.post(
    "/categories/delete-impact",
    response_model=ResponseModel[TaxonomyImpact],
    summary="预览分类删除影响，包含回收站文章",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.CATEGORIES_DELETE))],
)
async def category_delete_impact(
    payload: TaxonomyTargets, service: BlogServiceDependency
) -> ResponseModel[TaxonomyImpact]:
    return success_response(
        data=await service.deletion_impact("categories", payload.target_ids), request_id=current_request_id()
    )


@router.post(
    "/categories/delete-batch",
    response_model=ResponseModel[BlogBatchResult],
    summary="删除所选分类并清空文章分类",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.CATEGORIES_DELETE))],
)
async def delete_categories(payload: TaxonomyDelete, service: BlogServiceDependency) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.delete_taxonomy("categories", payload),
        request_id=current_request_id(),
        message="分类已删除，文章已保留",
    )


@router.get(
    "/tags",
    response_model=ResponseModel[TaxonomyPage],
    summary="分页查看标签",
    dependencies=[Depends(require_permission(PermissionCode.TAGS_READ))],
)
async def list_tags(
    service: BlogServiceDependency,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    is_featured: Annotated[bool | None, Query(description="按首页推荐状态筛选")] = None,
) -> ResponseModel[TaxonomyPage]:
    return success_response(
        data=await service.list_taxonomy("tags", page=page, page_size=page_size, is_featured=is_featured),
        request_id=current_request_id(),
    )


@router.post(
    "/tags",
    response_model=ResponseModel[TaxonomyRead],
    status_code=201,
    summary="创建标签",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.TAGS_CREATE))],
)
async def create_tag(payload: TaxonomyCreate, service: BlogServiceDependency) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.create_taxonomy("tags", payload), request_id=current_request_id(), message="标签已创建"
    )


@router.post(
    "/tags/slug-suggest",
    response_model=ResponseModel[SlugSuggestion],
    summary="按标签名称生成当前唯一网址标识",
    dependencies=[
        Depends(require_admin_csrf),
        Depends(require_any_permission(PermissionCode.TAGS_CREATE, PermissionCode.TAGS_UPDATE)),
    ],
)
async def suggest_tag_slug(
    payload: TaxonomySlugSuggestInput, service: BlogServiceDependency
) -> ResponseModel[SlugSuggestion]:
    return success_response(data=await service.suggest_taxonomy_slug("tags", payload), request_id=current_request_id())


@router.put(
    "/tags/{target_id}",
    response_model=ResponseModel[TaxonomyRead],
    summary="编辑标签",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.TAGS_UPDATE))],
)
async def update_tag(
    target_id: uuid.UUID, payload: TaxonomyUpdate, service: BlogServiceDependency
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.update_taxonomy("tags", target_id, payload),
        request_id=current_request_id(),
        message="标签已保存",
    )


@router.patch(
    "/tags/{target_id}/sort",
    response_model=ResponseModel[TaxonomyRead],
    summary="快捷更新标签排序值",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.TAGS_UPDATE))],
)
async def update_tag_sort(
    target_id: uuid.UUID, payload: TaxonomySortUpdate, service: BlogServiceDependency
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.update_taxonomy_sort("tags", target_id, payload),
        request_id=current_request_id(),
        message="标签排序已更新",
    )


@router.patch(
    "/tags/{target_id}/featured",
    response_model=ResponseModel[TaxonomyRead],
    summary="快捷切换标签首页推荐状态",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.TAGS_UPDATE))],
)
async def update_tag_featured(
    target_id: uuid.UUID, payload: TagFeaturedUpdate, service: BlogServiceDependency
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.update_tag_featured(target_id, payload),
        request_id=current_request_id(),
        message="标签推荐状态已更新",
    )


@router.post(
    "/tags/delete-impact",
    response_model=ResponseModel[TaxonomyImpact],
    summary="预览标签删除影响，文章去重计数",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.TAGS_DELETE))],
)
async def tag_delete_impact(payload: TaxonomyTargets, service: BlogServiceDependency) -> ResponseModel[TaxonomyImpact]:
    return success_response(
        data=await service.deletion_impact("tags", payload.target_ids), request_id=current_request_id()
    )


@router.post(
    "/tags/delete-batch",
    response_model=ResponseModel[BlogBatchResult],
    summary="删除所选标签并保留文章及其他标签",
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.TAGS_DELETE))],
)
async def delete_tags(payload: TaxonomyDelete, service: BlogServiceDependency) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.delete_taxonomy("tags", payload),
        request_id=current_request_id(),
        message="标签已删除，文章及其他标签已保留",
    )
