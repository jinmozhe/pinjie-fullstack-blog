from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile

from app.api.dependencies import (
    AdminSystemSettingsServiceDependency,
    AIImageServiceDependency,
    PublicSystemSettingsServiceDependency,
    require_admin_csrf,
    require_permission,
)
from app.core.context import current_request_id
from app.core.response import ResponseModel, success_response
from app.domains.admin.permissions import PermissionCode
from app.domains.system.schemas import SystemCapabilitiesRead

from .schemas import (
    AdminAISettingRead,
    AdminOpenAPISettingRead,
    AdminRegistrationSettingRead,
    AdminSiteSettingRead,
    AIModelsProbeIn,
    AIModelsProbeResult,
    AISettingPatchIn,
    OpenAPIKeyRotateIn,
    OpenAPIKeyRotateResult,
    OpenAPISettingPatchIn,
    RegistrationSettingPatchIn,
    SiteProfileRead,
    SiteSettingPatchIn,
)

public_router = APIRouter(prefix="/system", tags=["系统"])
admin_router = APIRouter(prefix="/admin/settings", tags=["系统设置"])


@public_router.get(
    "/site-profile",
    response_model=ResponseModel[SiteProfileRead],
    summary="获取公共站点资料",
    description="返回 Web 服务端渲染所需的完整强类型站点资料，不暴露内部路径、哈希或修订元数据。",
)
async def get_site_profile(
    service: PublicSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[SiteProfileRead]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(data=await service.site_profile(), request_id=current_request_id())


@public_router.get(
    "/capabilities",
    response_model=ResponseModel[SystemCapabilitiesRead],
    summary="获取公共系统能力",
    description="返回允许公开展示的最小功能开关；配置不可用时明确失败并保持注册关闭。",
)
async def get_system_capabilities(
    service: PublicSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[SystemCapabilitiesRead]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(
        data=SystemCapabilitiesRead(registration_enabled=await service.registration_enabled()),
        request_id=current_request_id(),
    )


@admin_router.get(
    "/site",
    response_model=ResponseModel[AdminSiteSettingRead],
    dependencies=[Depends(require_permission(PermissionCode.SETTINGS_SITE_READ))],
    summary="获取站点设置",
)
async def get_site_setting(service: AdminSystemSettingsServiceDependency) -> ResponseModel[AdminSiteSettingRead]:
    return success_response(data=await service.site_for_admin(), request_id=current_request_id())


@admin_router.patch(
    "/site",
    response_model=ResponseModel[AdminSiteSettingRead],
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.SETTINGS_SITE_UPDATE))],
    summary="更新站点设置",
)
async def update_site_setting(
    payload: SiteSettingPatchIn,
    service: AdminSystemSettingsServiceDependency,
) -> ResponseModel[AdminSiteSettingRead]:
    return success_response(
        data=await service.update_site(payload), request_id=current_request_id(), message="站点设置已保存"
    )


@admin_router.put(
    "/site/logo",
    response_model=ResponseModel[AdminSiteSettingRead],
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.SETTINGS_SITE_UPDATE))],
    summary="更换站点 LOGO",
)
async def update_site_logo(
    file: Annotated[UploadFile, File(description="PNG、JPEG 或 WebP 静态 LOGO，最大 2 MB")],
    revision: Annotated[int, Form(gt=0, description="读取站点设置时获得的修订号")],
    service: AdminSystemSettingsServiceDependency,
) -> ResponseModel[AdminSiteSettingRead]:
    return success_response(
        data=await service.upload_site_logo(file.file, revision=revision),
        request_id=current_request_id(),
        message="站点 LOGO 已更新",
    )


@admin_router.delete(
    "/site/logo",
    response_model=ResponseModel[AdminSiteSettingRead],
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.SETTINGS_SITE_UPDATE))],
    summary="移除站点 LOGO",
)
async def delete_site_logo(
    revision: Annotated[int, Query(gt=0, description="读取站点设置时获得的修订号")],
    service: AdminSystemSettingsServiceDependency,
) -> ResponseModel[AdminSiteSettingRead]:
    return success_response(
        data=await service.delete_site_logo(revision=revision),
        request_id=current_request_id(),
        message="站点 LOGO 已移除",
    )


@admin_router.get(
    "/registration",
    response_model=ResponseModel[AdminRegistrationSettingRead],
    dependencies=[Depends(require_permission(PermissionCode.SETTINGS_REGISTRATION_READ))],
    summary="获取注册设置",
)
async def get_registration_setting(
    service: AdminSystemSettingsServiceDependency,
) -> ResponseModel[AdminRegistrationSettingRead]:
    return success_response(data=await service.registration_for_admin(), request_id=current_request_id())


@admin_router.patch(
    "/registration",
    response_model=ResponseModel[AdminRegistrationSettingRead],
    dependencies=[
        Depends(require_admin_csrf),
        Depends(require_permission(PermissionCode.SETTINGS_REGISTRATION_UPDATE)),
    ],
    summary="更新注册设置",
)
async def update_registration_setting(
    payload: RegistrationSettingPatchIn,
    service: AdminSystemSettingsServiceDependency,
) -> ResponseModel[AdminRegistrationSettingRead]:
    return success_response(
        data=await service.update_registration(payload),
        request_id=current_request_id(),
        message="注册设置已保存",
    )


@admin_router.get(
    "/ai",
    response_model=ResponseModel[AdminAISettingRead],
    dependencies=[Depends(require_permission(PermissionCode.SETTINGS_AI_READ))],
    summary="获取第三方 AI 接口与生图设置",
)
async def get_ai_setting(
    service: AdminSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[AdminAISettingRead]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(data=await service.ai_for_admin(), request_id=current_request_id())


@admin_router.patch(
    "/ai",
    response_model=ResponseModel[AdminAISettingRead],
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.SETTINGS_AI_UPDATE))],
    summary="更新第三方 AI 接口与生图设置",
)
async def update_ai_setting(
    payload: AISettingPatchIn,
    service: AdminSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[AdminAISettingRead]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(
        data=await service.update_ai(payload),
        request_id=current_request_id(),
        message="AI 接口设置已保存",
    )


@admin_router.post(
    "/ai/models",
    response_model=ResponseModel[AIModelsProbeResult],
    dependencies=[Depends(require_admin_csrf), Depends(require_permission(PermissionCode.SETTINGS_AI_UPDATE))],
    summary="测试第三方 AI 接口连通性并拉取可用模型列表",
)
async def probe_ai_models(
    payload: AIModelsProbeIn,
    service: AIImageServiceDependency,
    response: Response,
) -> ResponseModel[AIModelsProbeResult]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(
        data=await service.probe_models(payload),
        request_id=current_request_id(),
        message="已获取上游模型列表",
    )


@admin_router.get(
    "/open-api",
    response_model=ResponseModel[AdminOpenAPISettingRead],
    dependencies=[Depends(require_permission(PermissionCode.SETTINGS_OPEN_API_READ))],
    summary="获取外部开放接口设置",
)
async def get_open_api_setting(
    service: AdminSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[AdminOpenAPISettingRead]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(data=await service.open_api_for_admin(), request_id=current_request_id())


@admin_router.patch(
    "/open-api",
    response_model=ResponseModel[AdminOpenAPISettingRead],
    dependencies=[
        Depends(require_admin_csrf),
        Depends(require_permission(PermissionCode.SETTINGS_OPEN_API_UPDATE)),
    ],
    summary="更新外部开放接口开关、域名白名单、限流或清除密钥",
)
async def update_open_api_setting(
    payload: OpenAPISettingPatchIn,
    service: AdminSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[AdminOpenAPISettingRead]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(
        data=await service.update_open_api(payload),
        request_id=current_request_id(),
        message="开放接口设置已保存",
    )


@admin_router.post(
    "/open-api/rotate-key",
    response_model=ResponseModel[OpenAPIKeyRotateResult],
    dependencies=[
        Depends(require_admin_csrf),
        Depends(require_permission(PermissionCode.SETTINGS_OPEN_API_UPDATE)),
    ],
    summary="生成或重置外部开放接口密钥（明文仅返回一次）",
)
async def rotate_open_api_key(
    payload: OpenAPIKeyRotateIn,
    service: AdminSystemSettingsServiceDependency,
    response: Response,
) -> ResponseModel[OpenAPIKeyRotateResult]:
    response.headers["Cache-Control"] = "no-store"
    return success_response(
        data=await service.rotate_open_api_key(payload),
        request_id=current_request_id(),
        message="开放接口密钥已生成，请立即复制保存",
    )


__all__ = ["admin_router", "public_router"]
