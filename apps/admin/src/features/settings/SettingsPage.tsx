import type {
  AdminAiSettingRead,
  AdminOpenApiSettingRead,
  AdminRegistrationSettingRead,
  AdminSiteSettingRead,
  AiModelItemRead,
  AiSettingPatchIn,
  OpenApiSettingPatchIn,
  SiteSettingPatchIn,
} from "@pinjie/api-client";
import {
  ApiOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  KeyOutlined,
  ReloadOutlined,
  SaveOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  AutoComplete,
  Button,
  Flex,
  Form,
  Image,
  Input,
  InputNumber,
  Modal,
  Result,
  Select,
  Space,
  Switch,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from "antd";
import { useEffect, useMemo, useState } from "react";

import { PageFrame, QueryState, formatTime } from "@/components/PageFrame";
import { StandardConfirmModal } from "@/components/StandardConfirmModal";
import { canAccess, useCurrentAdmin } from "@/features/auth";
import { adminApi } from "@/lib/api/admin";
import { ApiError, errorMessage } from "@/lib/api/http";

type SiteFormValues = Pick<SiteSettingPatchIn, "name" | "title" | "keywords" | "description">;
type AIFormValues = {
  enabled: boolean;
  base_url: string;
  api_key: string;
  image_model: string;
  image_size: string;
  image_quality: NonNullable<AiSettingPatchIn["image_quality"]>;
  crop_to_cover_ratio: boolean;
  content_max_chars: number;
  style_preset: NonNullable<AiSettingPatchIn["style_preset"]>;
  custom_style_prompt: string;
  prompt_template: string;
};
type OpenAPIFormValues = {
  enabled: boolean;
  allowed_image_hosts: string[];
  rate_limit_per_minute: number;
};

const SITE_QUERY_KEY = ["settings", "site"] as const;
const REGISTRATION_QUERY_KEY = ["settings", "registration"] as const;
const AI_QUERY_KEY = ["settings", "ai"] as const;
const OPEN_API_QUERY_KEY = ["settings", "open-api"] as const;
const IMAGE_HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOGO_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const AI_SIZE_PRESETS = [
  { value: "1504x640", label: "1504x640（原生精确 2.35:1，推荐）" },
  { value: "1600x688", label: "1600x688（宽屏约 2.33:1）" },
  { value: "1600x672", label: "1600x672（宽屏约 2.38:1）" },
  { value: "1536x1024", label: "1536x1024（标准 3:2 横图）" },
  { value: "1024x1024", label: "1024x1024（1:1 方形）" },
  { value: "auto", label: "auto（模型自动决定）" },
];
const AI_QUALITY_OPTIONS: Array<{ value: AIFormValues["image_quality"]; label: string }> = [
  { value: "auto", label: "auto（跟随模型默认）" },
  { value: "low", label: "low（最快、最低成本）" },
  { value: "medium", label: "medium（速度与画质均衡，推荐）" },
  { value: "high", label: "high（高细节）" },
  { value: "xhigh", label: "xhigh（超高细节，2.6 系列支持）" },
  { value: "max", label: "max（最高质量，2.6 系列支持）" },
];

/** 校验 OpenAI 最新生图尺寸规范（预设值或 16 倍数自定义分辨率）。 */
function validateAiImageSizeInput(value: string | undefined): Promise<void> {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!normalized) return Promise.reject(new Error("请输入生图尺寸，例如 1504x640"));
  if (["auto", "1024x1024", "1536x1024", "1024x1536"].includes(normalized)) return Promise.resolve();
  const matched = /^([1-9]\d{2,3})x([1-9]\d{2,3})$/.exec(normalized);
  if (!matched) return Promise.reject(new Error("尺寸需为 auto 或 WIDTHxHEIGHT 格式（例如 1504x640）"));
  const width = Number(matched[1]);
  const height = Number(matched[2]);
  if (width % 16 !== 0 || height % 16 !== 0) {
    return Promise.reject(new Error("自定义尺寸的宽和高必须均为 16 的整数倍（例如 1504x640）"));
  }
  if (width > 3840 || height > 3840) {
    return Promise.reject(new Error("自定义尺寸单边不能超过 3840 像素"));
  }
  const pixels = width * height;
  if (pixels < 655360 || pixels > 8294400) {
    return Promise.reject(new Error("自定义尺寸总像素需在 655,360 到 8,294,400 之间"));
  }
  if (Math.max(width / height, height / width) > 3) {
    return Promise.reject(new Error("自定义尺寸长宽比需在 1:3 到 3:1 之间"));
  }
  return Promise.resolve();
}

/** 校验开放接口允许拉取的自有 HTTPS 图床域名列表（纯域名，不含协议、端口、路径或通配符）。 */
function validateImageHostList(values: string[] | undefined): Promise<void> {
  if (!values || values.length === 0) return Promise.resolve();
  for (const raw of values) {
    const cleaned = raw.trim().toLowerCase().replace(/\.$/, "");
    if (!cleaned) continue;
    if (
      cleaned.includes("://") ||
      cleaned.includes("/") ||
      cleaned.includes("?") ||
      cleaned.includes("#") ||
      cleaned.includes(":")
    ) {
      return Promise.reject(new Error("仅填写纯域名（如 img.example.com），请勿包含协议、端口或路径"));
    }
    if (cleaned.includes("*") || cleaned.length > 253) {
      return Promise.reject(new Error("图床域名不支持通配符且长度不得超过 253 个字符"));
    }
    const labels = cleaned.split(".");
    if (labels.length < 2 || labels.some((label) => !IMAGE_HOSTNAME_LABEL.test(label))) {
      return Promise.reject(new Error(`图床域名格式无效：${cleaned}`));
    }
  }
  return Promise.resolve();
}

function isRevisionConflict(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 412 || error.code === "SETTINGS_REVISION_MISMATCH");
}

function SettingMeta({
  data,
}: {
  data:
    | Pick<AdminSiteSettingRead, "updated_at" | "updated_by">
    | Pick<AdminRegistrationSettingRead, "updated_at" | "updated_by">
    | Pick<AdminAiSettingRead, "updated_at" | "updated_by">
    | Pick<AdminOpenApiSettingRead, "updated_at" | "updated_by">;
}) {
  return (
    <Typography.Text type="secondary" className="settings-meta">
      最近更新：{formatTime(data.updated_at)}
      {data.updated_by ? ` · ${data.updated_by.display_name ?? data.updated_by.id}` : ""}
    </Typography.Text>
  );
}

function RevisionConflict({ onReload }: { onReload: () => void }) {
  return (
    <Alert
      showIcon
      type="warning"
      title="设置已被其他管理员修改"
      description="当前表单内容已保留。加载最新配置会覆盖这些未提交内容。"
      action={<Button icon={<ReloadOutlined />} onClick={onReload}>加载最新配置</Button>}
    />
  );
}

function SiteSettingsTab({ canUpdate }: { canUpdate: boolean }) {
  const [form] = Form.useForm<SiteFormValues>();
  const queryClient = useQueryClient();
  const [dirty, setDirty] = useState(false);
  const [hydratedRevision, setHydratedRevision] = useState<number>();
  const [removeLogoRevision, setRemoveLogoRevision] = useState<number | null>(null);
  const [conflict, setConflict] = useState(false);
  const query = useQuery({ queryKey: SITE_QUERY_KEY, queryFn: adminApi.siteSetting });

  const hydrate = (data: AdminSiteSettingRead) => {
    form.setFieldsValue({
      name: data.name,
      title: data.title,
      keywords: data.keywords,
      description: data.description,
    });
    setHydratedRevision(data.revision);
    setDirty(false);
    setConflict(false);
  };

  useEffect(() => {
    if (query.data && hydratedRevision === undefined) hydrate(query.data);
  }, [query.data, hydratedRevision]);

  const acceptSavedForm = (data: AdminSiteSettingRead) => {
    queryClient.setQueryData(SITE_QUERY_KEY, data);
    hydrate(data);
  };

  const save = useMutation({
    mutationFn: (values: SiteFormValues) => {
      if (hydratedRevision === undefined) throw new Error("站点设置尚未加载");
      return adminApi.updateSiteSetting({ ...values, revision: hydratedRevision });
    },
    onSuccess: (data) => {
      acceptSavedForm(data);
      message.success("站点设置已保存");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
      else message.error(errorMessage(error));
    },
  });

  const uploadLogo = useMutation({
    mutationFn: (file: globalThis.File) => {
      if (hydratedRevision === undefined) throw new Error("站点设置尚未加载");
      return adminApi.uploadSiteLogo(file, hydratedRevision);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(SITE_QUERY_KEY, data);
      setHydratedRevision(data.revision);
      setConflict(false);
      message.success("站点 LOGO 已更新");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
      else message.error(errorMessage(error));
    },
  });

  const deleteLogo = useMutation({
    mutationFn: (revision: number) => adminApi.deleteSiteLogo(revision),
    onSuccess: (data) => {
      queryClient.setQueryData(SITE_QUERY_KEY, data);
      setHydratedRevision(data.revision);
      setConflict(false);
      message.success("站点 LOGO 已移除");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
    },
  });

  const loadLatest = async () => {
    const result = await query.refetch();
    if (result.isSuccess) hydrate(result.data);
  };

  const beforeUpload = (file: globalThis.File) => {
    if (!LOGO_TYPES.has(file.type)) {
      message.error("仅支持 PNG、JPEG 或 WebP 图片");
      return Upload.LIST_IGNORE;
    }
    if (file.size > 10 * 1024 * 1024) {
      message.error("站点 LOGO 不能超过 10 MB");
      return Upload.LIST_IGNORE;
    }
    uploadLogo.mutate(file);
    return Upload.LIST_IGNORE;
  };

  const pending = save.isPending || uploadLogo.isPending || deleteLogo.isPending || removeLogoRevision !== null;

  return (
    <>
      <QueryState
        loading={query.isLoading}
        error={query.error ? errorMessage(query.error) : undefined}
        onRetry={() => void query.refetch()}
      />
      {!query.isLoading && !query.error && query.data ? (
        <div className="settings-form-shell">
          {!canUpdate && <Alert showIcon type="info" title="当前账号只有查看权限，设置内容不可修改。" />}
          {conflict && <RevisionConflict onReload={() => void loadLatest()} />}
          <section className="settings-section" aria-labelledby="site-logo-heading">
            <div className="settings-section-heading">
              <Typography.Title id="site-logo-heading" level={4}>站点 LOGO</Typography.Title>
              <Typography.Paragraph type="secondary">用于 Web 公共站点，支持 PNG、JPEG、WebP（最大 10 MB），上传后自动优化为 WebP。</Typography.Paragraph>
            </div>
            <Flex align="center" gap={20} wrap="wrap">
              <div className="site-logo-preview">
                {query.data.logo ? (
                  <Image src={query.data.logo.url} alt="当前站点 LOGO" preview={false} />
                ) : (
                  <Typography.Text type="secondary">未上传</Typography.Text>
                )}
              </div>
              <Space wrap>
                <Upload
                  accept="image/png,image/jpeg,image/webp"
                  beforeUpload={beforeUpload}
                  showUploadList={false}
                  disabled={!canUpdate || pending || conflict}
                >
                  <Button icon={<CloudUploadOutlined />} loading={uploadLogo.isPending} disabled={!canUpdate || pending || conflict}>
                    上传 LOGO
                  </Button>
                </Upload>
                {query.data.logo && (
                  <Button
                    danger
                    icon={<DeleteOutlined />}
                    loading={deleteLogo.isPending}
                    disabled={!canUpdate || pending || conflict}
                    onClick={() => setRemoveLogoRevision(hydratedRevision ?? null)}
                  >
                    移除
                  </Button>
                )}
              </Space>
            </Flex>
          </section>
          <Form
            form={form}
            layout="vertical"
            className="settings-form"
            disabled={!canUpdate || pending}
            onFieldsChange={() => setDirty(true)}
            onFinish={(values) => save.mutate(values)}
          >
            <Form.Item
              label="站点名称"
              name="name"
              rules={[{ required: true, whitespace: true, message: "请输入站点名称" }, { max: 100 }]}
            >
              <Input showCount maxLength={100} placeholder="例如：品界" />
            </Form.Item>
            <Form.Item
              label="站点标题"
              name="title"
              rules={[{ required: true, whitespace: true, message: "请输入站点标题" }, { max: 150 }]}
            >
              <Input showCount maxLength={150} placeholder="用于浏览器标题与搜索结果" />
            </Form.Item>
            <Form.Item
              label="站点关键词"
              name="keywords"
              extra="最多 20 项，每项最多 64 个字符。"
              rules={[{
                validator: (_, values: string[] | undefined) =>
                  values?.some((value) => value.trim().length > 64)
                    ? Promise.reject(new Error("每个关键词最多 64 个字符"))
                    : Promise.resolve(),
              }]}
            >
              <Select
                mode="tags"
                tokenSeparators={[",", "，"]}
                maxCount={20}
                maxTagTextLength={64}
                placeholder="输入关键词后按回车"
                options={[]}
              />
            </Form.Item>
            <Form.Item label="站点描述" name="description" rules={[{ max: 500 }]}>
              <Input.TextArea
                showCount
                maxLength={500}
                autoSize={{ minRows: 4, maxRows: 8 }}
                placeholder="概括站点提供的服务和内容"
              />
            </Form.Item>
            <Flex align="center" justify="space-between" gap={16} wrap="wrap">
              <SettingMeta data={query.data} />
              <Button
                type="primary"
                htmlType="submit"
                icon={<SaveOutlined />}
                loading={save.isPending}
                disabled={!canUpdate || pending || !dirty || conflict}
              >
                保存设置
              </Button>
            </Flex>
          </Form>
        </div>
      ) : null}
      <StandardConfirmModal
        open={removeLogoRevision !== null}
        title="确认移除站点 LOGO"
        description="确认后将立即移除当前站点 LOGO，Web 公共站点将不再展示该图片。如需恢复，需要重新上传。其他站点资料保持不变。"
        loading={deleteLogo.isPending}
        onCancel={() => setRemoveLogoRevision(null)}
        onConfirm={async () => {
          if (removeLogoRevision === null) throw new Error("请选择要移除的站点 LOGO");
          if (conflict) throw new Error("设置已变更，请取消后加载最新配置，再重新确认移除");
          await deleteLogo.mutateAsync(removeLogoRevision);
          setRemoveLogoRevision(null);
        }}
      />
    </>
  );
}

function RegistrationSettingsTab() {
  const query = useQuery({ queryKey: REGISTRATION_QUERY_KEY, queryFn: adminApi.registrationSetting });

  return (
    <>
      <QueryState
        loading={query.isLoading}
        error={query.error ? errorMessage(query.error) : undefined}
        onRetry={() => void query.refetch()}
      />
      {!query.isLoading && !query.error && query.data ? (
        <div className="settings-form-shell">
          <Alert
            showIcon
            type={query.data.enabled ? "error" : "info"}
            title={query.data.enabled ? "注册状态与博客策略冲突，请检查服务端配置" : "读者注册已关闭"}
            description="本博客仅提供匿名阅读，后台不提供公开注册开关。"
          />
          <SettingMeta data={query.data} />
        </div>
      ) : null}
    </>
  );
}

function AISettingsTab({ canUpdate }: { canUpdate: boolean }) {
  const [form] = Form.useForm<AIFormValues>();
  const queryClient = useQueryClient();
  const [dirty, setDirty] = useState(false);
  const [hydratedRevision, setHydratedRevision] = useState<number>();
  const [conflict, setConflict] = useState(false);
  const [clearKeyRevision, setClearKeyRevision] = useState<number | null>(null);
  const [probedModels, setProbedModels] = useState<AiModelItemRead[]>([]);
  const query = useQuery({ queryKey: AI_QUERY_KEY, queryFn: adminApi.aiSetting });
  const watchedStylePreset = Form.useWatch("style_preset", form);

  const hydrate = (data: AdminAiSettingRead) => {
    form.setFieldsValue({
      enabled: data.enabled,
      base_url: data.base_url,
      api_key: "",
      image_model: data.image_model,
      image_size: data.image_size,
      image_quality: data.image_quality,
      crop_to_cover_ratio: data.crop_to_cover_ratio,
      content_max_chars: data.content_max_chars,
      style_preset: data.style_preset,
      custom_style_prompt: data.custom_style_prompt,
      prompt_template: data.prompt_template,
    });
    setHydratedRevision(data.revision);
    setDirty(false);
    setConflict(false);
  };

  useEffect(() => {
    if (query.data && hydratedRevision === undefined) hydrate(query.data);
  }, [query.data, hydratedRevision]);

  const acceptSaved = (data: AdminAiSettingRead) => {
    queryClient.setQueryData(AI_QUERY_KEY, data);
    void queryClient.invalidateQueries({ queryKey: ["blog", "cover", "ai-options"] });
    hydrate(data);
  };

  const save = useMutation({
    mutationFn: (values: AIFormValues) => {
      if (hydratedRevision === undefined) throw new Error("AI 接口设置尚未加载");
      const trimmedKey = (values.api_key ?? "").trim();
      const payload: AiSettingPatchIn = {
        revision: hydratedRevision,
        enabled: values.enabled,
        base_url: (values.base_url ?? "").trim(),
        image_model: (values.image_model ?? "").trim(),
        image_size: (values.image_size ?? "").trim(),
        image_quality: values.image_quality,
        crop_to_cover_ratio: values.crop_to_cover_ratio,
        content_max_chars: values.content_max_chars,
        style_preset: values.style_preset,
        prompt_template: (values.prompt_template ?? "").trim(),
        ...(values.custom_style_prompt !== undefined
          ? { custom_style_prompt: values.custom_style_prompt.trim() }
          : {}),
        ...(trimmedKey ? { api_key: trimmedKey } : {}),
      };
      return adminApi.updateAiSetting(payload);
    },
    onSuccess: (data) => {
      acceptSaved(data);
      message.success("AI 接口设置已保存");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
      else message.error(errorMessage(error));
    },
  });

  const clearApiKey = useMutation({
    mutationFn: (revision: number) => adminApi.updateAiSetting({ revision, clear_api_key: true, enabled: false }),
    onSuccess: (data) => {
      queryClient.setQueryData(AI_QUERY_KEY, data);
      void queryClient.invalidateQueries({ queryKey: ["blog", "cover", "ai-options"] });
      form.setFieldValue("enabled", data.enabled);
      form.setFieldValue("api_key", "");
      setHydratedRevision(data.revision);
      setConflict(false);
      message.success("已清除保存的第三方 API Key 并停用 AI 封面生成");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
    },
  });

  const probe = useMutation({
    mutationFn: () => {
      const baseUrl = String(form.getFieldValue("base_url") ?? "").trim();
      const apiKey = String(form.getFieldValue("api_key") ?? "").trim();
      return adminApi.probeAiModels({
        base_url: baseUrl || undefined,
        api_key: apiKey || undefined,
      });
    },
    onSuccess: (result) => {
      setProbedModels(result.models);
      const imageCount = result.models.filter((item) => item.is_image_candidate).length;
      message.success(`连接成功，共获取 ${result.models.length} 个模型（其中生图候选 ${imageCount} 个）`);
    },
    onError: (error) => {
      message.error(errorMessage(error));
    },
  });

  const loadLatest = async () => {
    const result = await query.refetch();
    if (result.isSuccess) hydrate(result.data);
  };

  const activePreset = useMemo(
    () => query.data?.style_presets.find((item) => item.key === (watchedStylePreset ?? query.data?.style_preset)),
    [query.data, watchedStylePreset],
  );

  const modelOptions = useMemo(
    () => probedModels.map((item) => ({
      value: item.id,
      label: (
        <Flex justify="space-between" align="center" gap={8}>
          <span>{item.id}</span>
          <Space size={4}>
            {item.is_image_candidate ? <Tag color="blue">生图推荐</Tag> : null}
            {item.owned_by ? <Typography.Text type="secondary">{item.owned_by}</Typography.Text> : null}
          </Space>
        </Flex>
      ),
    })),
    [probedModels],
  );

  const pending = save.isPending || clearApiKey.isPending || probe.isPending || clearKeyRevision !== null;

  return (
    <>
      <QueryState
        loading={query.isLoading}
        error={query.error ? errorMessage(query.error) : undefined}
        onRetry={() => void query.refetch()}
      />
      {!query.isLoading && !query.error && query.data ? (
        <div className="settings-form-shell">
          {!canUpdate && <Alert showIcon type="info" title="当前账号只有查看权限，AI 接口设置不可修改。" />}
          {!query.data.encryption_ready && (
            <Alert
              showIcon
              type="warning"
              title="后端尚未配置 SETTINGS_ENCRYPTION_KEY"
              description="当前环境未配置独立主加密密钥，暂时无法保存第三方 API Key 或启用 AI 生图。请先在后端环境变量中配置至少 32 字节的 SETTINGS_ENCRYPTION_KEY 后重启服务。"
            />
          )}
          {conflict && <RevisionConflict onReload={() => void loadLatest()} />}
          <Form
            form={form}
            layout="vertical"
            className="settings-form"
            disabled={!canUpdate || pending}
            onFieldsChange={() => setDirty(true)}
            onFinish={(values) => save.mutate(values)}
          >
            <Form.Item
              label="启用 AI 文章封面生成"
              name="enabled"
              valuePropName="checked"
              extra="启用前请确保接口地址、API Key 与生图模型均已填写。"
            >
              <Switch checkedChildren="已启用" unCheckedChildren="已停用" />
            </Form.Item>

            <Form.Item
              label="第三方接口地址（OpenAI 兼容 Base URL）"
              name="base_url"
              extra="请使用可信的 HTTPS 地址，例如 https://example.com/v1。更换地址后，测试连接或保存时需重新输入对应的密钥。也可先清除旧密钥，再保存新地址。"
              rules={[{ max: 500 }]}
            >
              <Input placeholder="https://example.com/v1" allowClear />
            </Form.Item>

            <Form.Item
              label="第三方 API Key"
              name="api_key"
              extra={(
                <Space wrap size={8}>
                  {query.data.api_key_configured ? (
                    <Tag color="green">已加密保存（{query.data.api_key_hint ?? "****"}）</Tag>
                  ) : (
                    <Tag>未配置密钥</Tag>
                  )}
                  <Typography.Text type="secondary">
                    密钥由后端加密保存。接口地址不变时，留空可继续使用已保存的密钥。
                  </Typography.Text>
                  {query.data.api_key_configured && canUpdate && (
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={pending || conflict}
                      onClick={() => setClearKeyRevision(hydratedRevision ?? null)}
                    >
                      清除已保存密钥
                    </Button>
                  )}
                </Space>
              )}
              rules={[{ max: 512 }]}
            >
              <Input.Password
                autoComplete="new-password"
                placeholder={query.data.api_key_configured ? "留空保持现有密钥不变，输入新密钥将覆盖" : "请输入第三方 API Key（例如 sk-...）"}
              />
            </Form.Item>

            <Form.Item
              label="生图模型"
              name="image_model"
              extra="点击“测试连接并拉取模型”可从上游 /models 列表直接选择，也支持手动输入任意模型 ID（例如 gpt-image-2.6-flare、gpt-image-2.6-sunburst）。"
              rules={[{ max: 120 }]}
            >
              <AutoComplete
                options={modelOptions}
                filterOption={(inputValue, option) =>
                  String(option?.value ?? "").toLowerCase().includes((inputValue ?? "").trim().toLowerCase())
                }
                placeholder="输入或拉取后选择生图模型，如 gpt-image-2.6-flare"
              />
            </Form.Item>

            <Form.Item>
              <Space wrap>
                <Button
                  icon={<ApiOutlined />}
                  loading={probe.isPending}
                  disabled={!canUpdate || pending || conflict}
                  onClick={() => probe.mutate()}
                >
                  测试连接并拉取模型
                </Button>
                {probedModels.length > 0 && (
                  <Typography.Text type="secondary">
                    已拉取 {probedModels.length} 个模型，点击上方“生图模型”输入框即可下拉选择。
                  </Typography.Text>
                )}
              </Space>
            </Form.Item>

            <Flex gap={16} wrap="wrap">
              <Form.Item
                label="默认生图尺寸"
                name="image_size"
                style={{ flex: "1 1 280px" }}
                extra="推荐使用 1504x640（宽高均为 16 的倍数且精确满足本站 2.35:1 封面比例）。"
                rules={[{ validator: (_, value: string | undefined) => validateAiImageSizeInput(value) }]}
              >
                <AutoComplete
                  options={AI_SIZE_PRESETS}
                  placeholder="例如：1504x640"
                />
              </Form.Item>
              <Form.Item
                label="默认生图画质"
                name="image_quality"
                style={{ flex: "1 1 240px" }}
                extra="部分中转模型不支持画质参数时可选择 auto。"
              >
                <Select options={AI_QUALITY_OPTIONS} />
              </Form.Item>
            </Flex>

            <Flex gap={16} wrap="wrap">
              <Form.Item
                label="非 2.35:1 原图自动居中裁切"
                name="crop_to_cover_ratio"
                valuePropName="checked"
                style={{ flex: "1 1 260px" }}
                extra="使用 1504x640 等原生 2.35:1 尺寸时自动跳过裁切，零损耗入库。"
              >
                <Switch checkedChildren="开启" unCheckedChildren="关闭" />
              </Form.Item>
              <Form.Item
                label="正文清洗截取字数上限"
                name="content_max_chars"
                style={{ flex: "1 1 240px" }}
                extra="发送给生图模型前会剔除代码块与图片链接并截取核心正文（200 到 6000 字）。"
                rules={[{ required: true, message: "请输入截取字数上限" }]}
              >
                <InputNumber min={200} max={6000} step={100} style={{ width: "100%" }} />
              </Form.Item>
            </Flex>

            <Form.Item
              label="默认封面视觉风格预设"
              name="style_preset"
              extra={activePreset?.description}
            >
              <Select
                options={query.data.style_presets.map((preset) => ({
                  value: preset.key,
                  label: preset.label,
                }))}
              />
            </Form.Item>

            {watchedStylePreset === "custom" ? (
              <Form.Item
                label="自定义风格描述（注入 {{style}}）"
                name="custom_style_prompt"
                extra="将自动替换主提示词模板中的 {{style}} 占位符。"
                rules={[{ max: 1000 }]}
              >
                <Input.TextArea
                  showCount
                  maxLength={1000}
                  autoSize={{ minRows: 3, maxRows: 6 }}
                  placeholder="描述你期望的整体视觉风格、材质质感与笔触特征"
                />
              </Form.Item>
            ) : activePreset?.prompt ? (
              <Alert
                showIcon
                type="info"
                style={{ marginBottom: 20 }}
                title={`当前风格“${activePreset.label}”将自动注入 {{style}}`}
                description={activePreset.prompt}
              />
            ) : null}

            <Form.Item
              label={(
                <Flex justify="space-between" align="center" gap={12} style={{ width: "100%" }}>
                  <span>封面生图主提示词模板</span>
                  {canUpdate && (
                    <Button
                      size="small"
                      type="link"
                      icon={<UndoOutlined />}
                      disabled={pending || conflict}
                      onClick={() => {
                        form.setFieldValue("prompt_template", query.data.default_prompt_template);
                        setDirty(true);
                        message.info("已恢复默认提示词模板，点击“保存设置”后生效");
                      }}
                    >
                      恢复默认模板
                    </Button>
                  )}
                </Flex>
              )}
              name="prompt_template"
              extra="可用占位符：{{style}}（当前视觉风格）、{{category}}（文章分类）、{{title}}（文章标题）、{{summary}}（文章摘要）、{{content}}（清洗后的正文节选）。"
              rules={[{ required: true, whitespace: true, message: "请输入封面生图提示词模板" }, { max: 8000 }]}
            >
              <Input.TextArea
                showCount
                maxLength={8000}
                autoSize={{ minRows: 10, maxRows: 20 }}
              />
            </Form.Item>

            <Flex align="center" justify="space-between" gap={16} wrap="wrap">
              <SettingMeta data={query.data} />
              <Button
                type="primary"
                htmlType="submit"
                icon={<SaveOutlined />}
                loading={save.isPending}
                disabled={!canUpdate || pending || !dirty || conflict}
              >
                保存设置
              </Button>
            </Flex>
          </Form>
        </div>
      ) : null}
      <StandardConfirmModal
        open={clearKeyRevision !== null}
        title="确认清除第三方 API Key"
        description="确认后将立即删除已加密保存的第三方 API Key，并自动停用 AI 文章封面生成功能。其他提示词与模型配置会保留；如需继续使用，需重新输入密钥并保存。"
        loading={clearApiKey.isPending}
        onCancel={() => setClearKeyRevision(null)}
        onConfirm={async () => {
          if (clearKeyRevision === null) throw new Error("未定位到当前配置版本");
          if (conflict) throw new Error("设置已变更，请取消后加载最新配置，再重新确认清除");
          await clearApiKey.mutateAsync(clearKeyRevision);
          setClearKeyRevision(null);
        }}
      />
    </>
  );
}

function OpenAPISettingsTab({ canUpdate }: { canUpdate: boolean }) {
  const [form] = Form.useForm<OpenAPIFormValues>();
  const queryClient = useQueryClient();
  const [dirty, setDirty] = useState(false);
  const [hydratedRevision, setHydratedRevision] = useState<number>();
  const [conflict, setConflict] = useState(false);
  const [rotateKeyRevision, setRotateKeyRevision] = useState<number | null>(null);
  const [clearKeyRevision, setClearKeyRevision] = useState<number | null>(null);
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const query = useQuery({ queryKey: OPEN_API_QUERY_KEY, queryFn: adminApi.openApiSetting });

  const hydrate = (data: AdminOpenApiSettingRead) => {
    form.setFieldsValue({
      enabled: data.enabled,
      allowed_image_hosts: data.allowed_image_hosts,
      rate_limit_per_minute: data.rate_limit_per_minute,
    });
    setHydratedRevision(data.revision);
    setDirty(false);
    setConflict(false);
  };

  useEffect(() => {
    if (query.data && hydratedRevision === undefined) hydrate(query.data);
  }, [query.data, hydratedRevision]);

  const save = useMutation({
    mutationFn: (values: OpenAPIFormValues) => {
      if (hydratedRevision === undefined) throw new Error("开放接口设置尚未加载");
      const payload: OpenApiSettingPatchIn = {
        revision: hydratedRevision,
        enabled: values.enabled,
        allowed_image_hosts: (values.allowed_image_hosts ?? []).map((item) => item.trim()).filter(Boolean),
        rate_limit_per_minute: values.rate_limit_per_minute,
      };
      return adminApi.updateOpenApiSetting(payload);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(OPEN_API_QUERY_KEY, data);
      hydrate(data);
      message.success("开放接口设置已保存");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
      else message.error(errorMessage(error));
    },
  });

  const rotateKey = useMutation({
    mutationFn: (revision: number) => adminApi.rotateOpenApiKey({ revision }),
    onSuccess: (result) => {
      queryClient.setQueryData(OPEN_API_QUERY_KEY, result.setting);
      setHydratedRevision(result.setting.revision);
      setConflict(false);
      setGeneratedKey(result.api_key);
      message.success("开放接口密钥已生成，请立即复制保存");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
      else message.error(errorMessage(error));
    },
  });

  const clearKey = useMutation({
    mutationFn: (revision: number) =>
      adminApi.updateOpenApiSetting({ revision, clear_api_key: true, enabled: false }),
    onSuccess: (data) => {
      queryClient.setQueryData(OPEN_API_QUERY_KEY, data);
      form.setFieldValue("enabled", data.enabled);
      setHydratedRevision(data.revision);
      setConflict(false);
      message.success("已清除开放接口密钥并停用外部开放接口");
    },
    onError: (error) => {
      if (isRevisionConflict(error)) setConflict(true);
    },
  });

  const loadLatest = async () => {
    const result = await query.refetch();
    if (result.isSuccess) hydrate(result.data);
  };

  const copyGeneratedKey = async () => {
    if (!generatedKey) return;
    try {
      await globalThis.navigator.clipboard.writeText(generatedKey);
      message.success("密钥已复制到剪贴板");
    } catch {
      message.warning("浏览器禁止自动复制，请手动全选文本框内容复制");
    }
  };

  const pending =
    save.isPending ||
    rotateKey.isPending ||
    clearKey.isPending ||
    rotateKeyRevision !== null ||
    clearKeyRevision !== null;

  return (
    <>
      <QueryState
        loading={query.isLoading}
        error={query.error ? errorMessage(query.error) : undefined}
        onRetry={() => void query.refetch()}
      />
      {!query.isLoading && !query.error && query.data ? (
        <div className="settings-form-shell">
          {!canUpdate && <Alert showIcon type="info" title="当前账号只有查看权限，开放接口设置不可修改。" />}
          {conflict && <RevisionConflict onReload={() => void loadLatest()} />}
          <Alert
            showIcon
            type="info"
            title="外部内容创建中心接入说明"
            description="请求头携带 Authorization: Bearer pbk_... 即可调用 /api/v1/open/assets/upload（文件直传）、/api/v1/open/assets/ingest-url（白名单图床转存）及 /api/v1/open/blog/{posts|categories|tags}。后端仅存储密钥 HMAC-SHA256 摘要，以外部提交为权威覆盖并自动递增修订号。"
          />
          <section className="settings-section" aria-labelledby="open-api-key-heading">
            <div className="settings-section-heading">
              <Typography.Title id="open-api-key-heading" level={4}>接口密钥</Typography.Title>
              <Typography.Paragraph type="secondary">
                单密钥摘要存储，明文仅在生成或重置时展示一次。关闭下方启用开关或清除密钥均可立即阻断外部调用。
              </Typography.Paragraph>
            </div>
            <Flex align="center" justify="space-between" gap={16} wrap="wrap">
              <Space wrap size={8}>
                {query.data.api_key_configured ? (
                  <>
                    <Tag color="green">已生成（{query.data.api_key_hint ?? "pbk_****"}）</Tag>
                    {query.data.owner_admin ? (
                      <Typography.Text type="secondary">
                        关联管理员：{query.data.owner_admin.display_name ?? query.data.owner_admin.id}
                      </Typography.Text>
                    ) : null}
                  </>
                ) : (
                  <Tag>尚未生成密钥</Tag>
                )}
              </Space>
              {canUpdate ? (
                <Space wrap>
                  {query.data.api_key_configured ? (
                    <>
                      <Button
                        icon={<KeyOutlined />}
                        loading={rotateKey.isPending}
                        disabled={pending || conflict}
                        onClick={() => setRotateKeyRevision(hydratedRevision ?? null)}
                      >
                        重置密钥
                      </Button>
                      <Button
                        danger
                        icon={<DeleteOutlined />}
                        loading={clearKey.isPending}
                        disabled={pending || conflict}
                        onClick={() => setClearKeyRevision(hydratedRevision ?? null)}
                      >
                        清除密钥
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="primary"
                      ghost
                      icon={<KeyOutlined />}
                      loading={rotateKey.isPending}
                      disabled={pending || conflict || hydratedRevision === undefined}
                      onClick={() => {
                        if (hydratedRevision !== undefined) rotateKey.mutate(hydratedRevision);
                      }}
                    >
                      生成接口密钥
                    </Button>
                  )}
                </Space>
              ) : null}
            </Flex>
          </section>

          <Form
            form={form}
            layout="vertical"
            className="settings-form"
            disabled={!canUpdate || pending}
            onFieldsChange={() => setDirty(true)}
            onFinish={(values) => save.mutate(values)}
          >
            <Form.Item
              label="启用外部内容开放接口"
              name="enabled"
              valuePropName="checked"
              extra="启用前需先生成上方接口密钥；关闭后所有 /api/v1/open/* 请求均立即返回 403。"
            >
              <Switch checkedChildren="已启用" unCheckedChildren="已停用" />
            </Form.Item>

            <Form.Item
              label="允许拉取的 HTTPS 图床域名白名单"
              name="allowed_image_hosts"
              extra="供 /api/v1/open/assets/ingest-url 拉取外部图片使用。仅填写纯域名（如 img.example.com），最多 50 项；仅使用文件流直传时可留空。"
              rules={[{ validator: (_, values: string[] | undefined) => validateImageHostList(values) }]}
            >
              <Select
                mode="tags"
                tokenSeparators={[",", "，", " "]}
                maxCount={50}
                placeholder="输入自有 HTTPS 图床纯域名后按回车，例如 img.example.com"
                options={[]}
              />
            </Form.Item>

            <Form.Item
              label="每分钟最大请求数（速率限制）"
              name="rate_limit_per_minute"
              extra="按单分钟固定窗口计数，范围 10 至 6000 次，超出后返回 HTTP 429 与 Retry-After。"
              rules={[{ required: true, message: "请输入每分钟请求上限" }]}
            >
              <InputNumber min={10} max={6000} step={10} style={{ width: 240 }} />
            </Form.Item>

            <Flex align="center" justify="space-between" gap={16} wrap="wrap">
              <SettingMeta data={query.data} />
              <Button
                type="primary"
                htmlType="submit"
                icon={<SaveOutlined />}
                loading={save.isPending}
                disabled={!canUpdate || pending || !dirty || conflict}
              >
                保存设置
              </Button>
            </Flex>
          </Form>
        </div>
      ) : null}

      <StandardConfirmModal
        open={rotateKeyRevision !== null}
        title="确认重置开放接口密钥"
        description="确认后将立即签发新的开放接口密钥，原有旧密钥将即刻失效，内容创建中心需要同步更新为新密钥才能继续推送。新密钥明文仅展示一次。"
        loading={rotateKey.isPending}
        onCancel={() => setRotateKeyRevision(null)}
        onConfirm={async () => {
          if (rotateKeyRevision === null) throw new Error("未定位到当前配置版本");
          if (conflict) throw new Error("设置已变更，请取消后加载最新配置，再重新确认重置");
          await rotateKey.mutateAsync(rotateKeyRevision);
          setRotateKeyRevision(null);
        }}
      />

      <StandardConfirmModal
        open={clearKeyRevision !== null}
        title="确认清除开放接口密钥"
        description="确认后将立即清除已保存的开放接口密钥摘要，并自动停用外部内容开放接口。图床域名白名单与限流配置会保留；如需恢复使用，需重新生成密钥并开启开关。"
        loading={clearKey.isPending}
        onCancel={() => setClearKeyRevision(null)}
        onConfirm={async () => {
          if (clearKeyRevision === null) throw new Error("未定位到当前配置版本");
          if (conflict) throw new Error("设置已变更，请取消后加载最新配置，再重新确认清除");
          await clearKey.mutateAsync(clearKeyRevision);
          setClearKeyRevision(null);
        }}
      />

      <Modal
        open={generatedKey !== null}
        title="请立即复制并妥善保存开放接口密钥"
        closable={false}
        maskClosable={false}
        keyboard={false}
        onCancel={() => setGeneratedKey(null)}
        footer={(
          <Space>
            <Button icon={<CopyOutlined />} onClick={() => void copyGeneratedKey()}>
              复制密钥
            </Button>
            <Button type="primary" onClick={() => setGeneratedKey(null)}>
              我已保存并关闭
            </Button>
          </Space>
        )}
      >
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <Alert
            showIcon
            type="warning"
            title="该明文密钥仅在当前窗口展示一次，服务端仅保存不可逆摘要，关闭后无法再次查看。"
          />
          <Input.TextArea
            readOnly
            value={generatedKey ?? ""}
            autoSize={{ minRows: 2, maxRows: 3 }}
            aria-label="新生成的开放接口明文密钥"
          />
        </Space>
      </Modal>
    </>
  );
}

export function SettingsPage() {
  const admin = useCurrentAdmin();
  const canReadSite = canAccess(admin, "settings:site:read");
  const canReadRegistration = canAccess(admin, "settings:registration:read");
  const canReadAi = canAccess(admin, "settings:ai:read");
  const canReadOpenApi = canAccess(admin, "settings:open-api:read");
  const items = useMemo(
    () => [
      ...(canReadSite
        ? [{ key: "site", label: "站点设置", children: <SiteSettingsTab canUpdate={canAccess(admin, "settings:site:update")} /> }]
        : []),
      ...(canReadRegistration
        ? [{ key: "registration", label: "注册设置", children: <RegistrationSettingsTab /> }]
        : []),
      ...(canReadAi
        ? [{ key: "ai", label: "AI 接口设置", children: <AISettingsTab canUpdate={canAccess(admin, "settings:ai:update")} /> }]
        : []),
      ...(canReadOpenApi
        ? [{ key: "open-api", label: "开放接口", children: <OpenAPISettingsTab canUpdate={canAccess(admin, "settings:open-api:update")} /> }]
        : []),
    ],
    [admin, canReadAi, canReadOpenApi, canReadRegistration, canReadSite],
  );

  if (items.length === 0) {
    return <Result status="403" title="无权访问系统设置" subTitle="请联系超级管理员分配设置查看权限。" />;
  }

  return (
    <PageFrame title="系统设置" description="管理 Web 公共站点资料、用户注册策略、第三方 AI 生图配置与外部内容开放接口。Admin 控制台品牌保持独立。">
      <Tabs items={items} destroyOnHidden={false} />
    </PageFrame>
  );
}

export default SettingsPage;
