"""面向外部内容创建中心的双通道文章图片上传与拉取转存路由。"""

from typing import Annotated

from fastapi import APIRouter, Depends, File, Response, UploadFile

from app.api.dependencies import OpenAssetServiceDependency
from app.core.context import current_request_id
from app.core.response import ResponseModel, success_response

from .open_schemas import OpenAssetIngestInput
from .schemas import AssetRead


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(
    prefix="/open/assets",
    tags=["开放接口"],
    dependencies=[Depends(_no_store)],
    responses={
        401: {"description": "缺少开放接口密钥或密钥无效"},
        403: {"description": "外部开放接口未启用或关联管理员已停用"},
        413: {"description": "图片文件体积超过限制"},
        422: {"description": "图片格式、域名白名单或参数校验失败"},
        429: {"description": "超过开放接口每分钟请求速率上限"},
        502: {"description": "拉取外部图片失败"},
        503: {"description": "认证或存储服务暂时不可用"},
        504: {"description": "拉取外部图片超时"},
    },
)


@router.post(
    "/upload",
    response_model=ResponseModel[AssetRead],
    status_code=201,
    summary="通过文件流上传文章图片或封面资产",
    description="固定以管理员 article 场景校验并转码为无 EXIF 的 WebP 主图与 720px 缩略图，相同内容按 SHA-256 幂等复用。",
)
async def open_upload_article_asset(
    file: Annotated[UploadFile, File(description="需要上传的文章插图或封面图片（PNG、JPEG、WebP 或 GIF）")],
    service: OpenAssetServiceDependency,
) -> ResponseModel[AssetRead]:
    asset = await service.upload_file(
        source=file.file,
        original_name=file.filename or "",
    )
    return success_response(data=asset, request_id=current_request_id(), message="文章图片上传成功")


@router.post(
    "/ingest-url",
    response_model=ResponseModel[AssetRead],
    status_code=201,
    summary="从白名单 HTTPS 图床拉取图片并转存为本站文章资产",
    description="校验域名白名单与目标网段安全后拉取远程图片，支持按需 2.35:1 居中裁切并入库为本站 article 受控资产。",
)
async def open_ingest_article_asset(
    payload: OpenAssetIngestInput,
    service: OpenAssetServiceDependency,
) -> ResponseModel[AssetRead]:
    asset = await service.ingest_url(payload)
    return success_response(data=asset, request_id=current_request_id(), message="外部图片已拉取并入库")


__all__ = ["router"]
