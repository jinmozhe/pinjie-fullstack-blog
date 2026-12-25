"""面向外部内容创建中心的文章、分类与标签权威同步开放路由。"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Query, Response

from app.api.dependencies import OpenBlogServiceDependency
from app.core.context import current_request_id
from app.core.response import ResponseModel, success_response

from .open_schemas import (
    OpenPostCreate,
    OpenPostListQuery,
    OpenPostRestoreInput,
    OpenPostStatusUpdate,
    OpenPostUpdate,
    OpenTagsEnsureInput,
    OpenTaxonomyWrite,
)
from .schemas import BlogBatchResult, PostPage, PostRead, TaxonomyPage, TaxonomyRead


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(
    prefix="/open/blog",
    tags=["开放接口"],
    dependencies=[Depends(_no_store)],
    responses={
        401: {"description": "缺少开放接口密钥或密钥无效"},
        403: {"description": "外部开放接口未启用或关联管理员已停用"},
        404: {"description": "目标文章、分类或标签不存在"},
        409: {"description": "名称、网址标识或资源状态冲突"},
        422: {"description": "输入参数或正文受控图片路径校验失败"},
        429: {"description": "超过开放接口每分钟请求速率上限"},
        503: {"description": "内容服务暂时不可用"},
    },
)


@router.get(
    "/posts",
    response_model=ResponseModel[PostPage],
    summary="分页查询文章或回收站（开放接口）",
)
async def open_list_posts(
    service: OpenBlogServiceDependency,
    query: Annotated[OpenPostListQuery, Query()],
) -> ResponseModel[PostPage]:
    return success_response(data=await service.open_list_posts(query), request_id=current_request_id())


@router.post(
    "/posts",
    response_model=ResponseModel[PostRead],
    status_code=201,
    summary="创建文章并返回本站 post_id（开放接口）",
)
async def open_create_post(
    payload: OpenPostCreate,
    service: OpenBlogServiceDependency,
) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.open_create_post(payload),
        request_id=current_request_id(),
        message="文章已创建",
    )


@router.get(
    "/posts/{post_id}",
    response_model=ResponseModel[PostRead],
    summary="获取单篇文章详情（开放接口）",
)
async def open_get_post(
    post_id: uuid.UUID,
    service: OpenBlogServiceDependency,
) -> ResponseModel[PostRead]:
    return success_response(data=await service.get_post(post_id), request_id=current_request_id())


@router.put(
    "/posts/{post_id}",
    response_model=ResponseModel[PostRead],
    summary="权威覆盖更新文章内容（开放接口）",
)
async def open_update_post(
    post_id: uuid.UUID,
    payload: OpenPostUpdate,
    service: OpenBlogServiceDependency,
) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.open_update_post(post_id, payload),
        request_id=current_request_id(),
        message="文章已更新",
    )


@router.patch(
    "/posts/{post_id}/status",
    response_model=ResponseModel[PostRead],
    summary="权威切换文章公开或隐藏状态（开放接口）",
)
async def open_update_post_status(
    post_id: uuid.UUID,
    payload: OpenPostStatusUpdate,
    service: OpenBlogServiceDependency,
) -> ResponseModel[PostRead]:
    return success_response(
        data=await service.open_update_post_status(post_id, payload),
        request_id=current_request_id(),
        message="文章状态已更新",
    )


@router.delete(
    "/posts/{post_id}",
    response_model=ResponseModel[BlogBatchResult],
    summary="将文章移入回收站（开放接口，幂等软删除）",
)
async def open_delete_post(
    post_id: uuid.UUID,
    service: OpenBlogServiceDependency,
) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.open_delete_post(post_id),
        request_id=current_request_id(),
        message="文章已移入回收站",
    )


@router.post(
    "/posts/{post_id}/restore",
    response_model=ResponseModel[PostRead],
    summary="从回收站恢复文章（开放接口）",
)
async def open_restore_post(
    post_id: uuid.UUID,
    service: OpenBlogServiceDependency,
    payload: Annotated[OpenPostRestoreInput | None, Body()] = None,
) -> ResponseModel[PostRead]:
    effective_payload = payload if payload is not None else OpenPostRestoreInput()
    return success_response(
        data=await service.open_restore_post(post_id, effective_payload),
        request_id=current_request_id(),
        message="文章已从回收站恢复",
    )


@router.get(
    "/categories",
    response_model=ResponseModel[TaxonomyPage],
    summary="分页查询分类列表（开放接口）",
)
async def open_list_categories(
    service: OpenBlogServiceDependency,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
) -> ResponseModel[TaxonomyPage]:
    return success_response(
        data=await service.list_taxonomy("categories", page=page, page_size=page_size),
        request_id=current_request_id(),
    )


@router.post(
    "/categories",
    response_model=ResponseModel[TaxonomyRead],
    status_code=201,
    summary="创建分类（开放接口）",
)
async def open_create_category(
    payload: OpenTaxonomyWrite,
    service: OpenBlogServiceDependency,
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.open_create_taxonomy("categories", payload),
        request_id=current_request_id(),
        message="分类已创建",
    )


@router.put(
    "/categories/{category_id}",
    response_model=ResponseModel[TaxonomyRead],
    summary="权威覆盖更新分类（开放接口）",
)
async def open_update_category(
    category_id: uuid.UUID,
    payload: OpenTaxonomyWrite,
    service: OpenBlogServiceDependency,
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.open_update_taxonomy("categories", category_id, payload),
        request_id=current_request_id(),
        message="分类已更新",
    )


@router.delete(
    "/categories/{category_id}",
    response_model=ResponseModel[BlogBatchResult],
    summary="删除分类并清空关联文章分类（开放接口）",
)
async def open_delete_category(
    category_id: uuid.UUID,
    service: OpenBlogServiceDependency,
) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.open_delete_taxonomy("categories", category_id),
        request_id=current_request_id(),
        message="分类已删除，关联文章已保留",
    )


@router.get(
    "/tags",
    response_model=ResponseModel[TaxonomyPage],
    summary="分页查询标签列表（开放接口）",
)
async def open_list_tags(
    service: OpenBlogServiceDependency,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 100,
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
    summary="创建标签（开放接口）",
)
async def open_create_tag(
    payload: OpenTaxonomyWrite,
    service: OpenBlogServiceDependency,
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.open_create_taxonomy("tags", payload),
        request_id=current_request_id(),
        message="标签已创建",
    )


@router.post(
    "/tags/ensure",
    response_model=ResponseModel[list[TaxonomyRead]],
    summary="按名称批量匹配或自动创建标签（开放接口）",
)
async def open_ensure_tags(
    payload: OpenTagsEnsureInput,
    service: OpenBlogServiceDependency,
) -> ResponseModel[list[TaxonomyRead]]:
    return success_response(
        data=await service.open_ensure_tags(payload),
        request_id=current_request_id(),
        message="标签已对齐",
    )


@router.put(
    "/tags/{tag_id}",
    response_model=ResponseModel[TaxonomyRead],
    summary="权威覆盖更新标签（开放接口）",
)
async def open_update_tag(
    tag_id: uuid.UUID,
    payload: OpenTaxonomyWrite,
    service: OpenBlogServiceDependency,
) -> ResponseModel[TaxonomyRead]:
    return success_response(
        data=await service.open_update_taxonomy("tags", tag_id, payload),
        request_id=current_request_id(),
        message="标签已更新",
    )


@router.delete(
    "/tags/{tag_id}",
    response_model=ResponseModel[BlogBatchResult],
    summary="删除标签并移除文章关联（开放接口）",
)
async def open_delete_tag(
    tag_id: uuid.UUID,
    service: OpenBlogServiceDependency,
) -> ResponseModel[BlogBatchResult]:
    return success_response(
        data=await service.open_delete_taxonomy("tags", tag_id),
        request_id=current_request_id(),
        message="标签已删除，关联文章及其他标签已保留",
    )


__all__ = ["router"]
