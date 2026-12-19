import type { AssetRead, CoverGenerateInput, CoverGenerateResult } from "@pinjie/api-client";
import { CheckOutlined, ReloadOutlined, SettingOutlined, ThunderboltOutlined } from "@ant-design/icons";
import { useMutation, useQuery } from "@tanstack/react-query";
import { history } from "@umijs/max";
import {
  Alert,
  Button,
  Collapse,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
  message,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";

import { QueryState } from "@/components/PageFrame";
import { canAccess, useCurrentAdmin } from "@/features/auth";
import { blogApi } from "@/lib/api/blog";
import { ApiError, errorMessage } from "@/lib/api/http";

type StylePresetKey = NonNullable<CoverGenerateInput["style_preset"]>;

type CoverGeneratorModalProps = {
  open: boolean;
  article: {
    title: string;
    summary: string;
    markdown: string;
    categoryId: string | null;
  };
  onCancel: () => void;
  onApply: (asset: AssetRead) => void;
};

const AI_OPTIONS_QUERY_KEY = ["blog", "cover", "ai-options"] as const;

const SIZE_OPTIONS = [
  { value: "1504x640", label: "1504x640（原生精确 2.35:1 封面推荐）" },
  { value: "1600x688", label: "1600x688（宽屏约 2.33:1）" },
  { value: "1536x1024", label: "1536x1024（标准 3:2 横图）" },
  { value: "auto", label: "auto（模型自动决定）" },
];

/** 格式化文件体积为可读单位。 */
function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

export function CoverGeneratorModal({ open, article, onCancel, onApply }: CoverGeneratorModalProps) {
  const admin = useCurrentAdmin();
  const canOpenSettings = canAccess(admin, "settings:ai:read");
  const query = useQuery({
    queryKey: AI_OPTIONS_QUERY_KEY,
    queryFn: blogApi.coverAiOptions,
    enabled: open,
    refetchOnWindowFocus: false,
  });

  const [stylePreset, setStylePreset] = useState<StylePresetKey>("minimal_geometric");
  const [customStylePrompt, setCustomStylePrompt] = useState("");
  const [extraInstruction, setExtraInstruction] = useState("");
  const [imageSize, setImageSize] = useState("1504x640");
  const [cropToCoverRatio, setCropToCoverRatio] = useState(true);
  const [usePromptOverride, setUsePromptOverride] = useState(false);
  const [promptOverride, setPromptOverride] = useState("");
  const [result, setResult] = useState<Omit<CoverGenerateResult, "prompt_used"> | null>(null);
  const storageKey = `blog.cover.pending.${admin.id}`;
  const [operation, setOperation] = useState<string | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [canFinish, setCanFinish] = useState(false);
  useEffect(() => {
    if (!open) return;
    try {
      setOperation(window.sessionStorage.getItem(storageKey));
      setStorageReady(true);
    } catch {
      setStorageReady(false);
      message.error("无法读取待核对的生图编号，请检查浏览器存储权限。");
    }
  }, [open, storageKey]);

  const finishCheck = () => {
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch {
      message.error("浏览器未能清除操作编号，请保留编号并检查存储权限。");
      return;
    }
    setOperation(null);
    setNotice("");
    setCanFinish(false);
  };
  const initializedRef = useRef(false);
  const lockRef = useRef(false);

  // 打开弹窗并拿到后台配置后初始化本次生成参数，避免覆盖用户正在微调的内容。
  useEffect(() => {
    if (!open) {
      initializedRef.current = false;
      setResult(null);
      setExtraInstruction("");
      setUsePromptOverride(false);
      setPromptOverride("");
      return;
    }
    if (query.data && !initializedRef.current) {
      setStylePreset(query.data.style_preset);
      setCustomStylePrompt(query.data.custom_style_prompt);
      setImageSize(query.data.image_size);
      setCropToCoverRatio(query.data.crop_to_cover_ratio);
      initializedRef.current = true;
    }
  }, [open, query.data]);

  const activePreset = useMemo(
    () => query.data?.style_presets.find((item) => item.key === stylePreset),
    [query.data, stylePreset],
  );

  // 在前端拼装可读的参考提示词预览，方便确认或开启手动覆盖。
  const previewPrompt = useMemo(() => {
    const data = query.data;
    if (!data) return "";
    const styleText = stylePreset === "custom"
      ? (customStylePrompt.trim() || data.style_presets[0]?.prompt || "")
      : (activePreset?.prompt ?? "");
    const compactContent = article.markdown
      .replace(/```[\s\S]*?```/g, "\n")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .trim()
      .slice(0, data.content_max_chars);
    let rendered = data.prompt_template
      .replaceAll("{{style}}", styleText)
      .replaceAll("{{category}}", article.categoryId ? "当前已选分类（提交时由服务端自动读取名称）" : "未分类")
      .replaceAll("{{title}}", article.title.trim() || "（尚未填写标题）")
      .replaceAll("{{summary}}", article.summary.trim() || "无")
      .replaceAll("{{content}}", compactContent || "无");
    if (extraInstruction.trim()) {
      rendered = `${rendered}\n\n【本次额外画面要求】\n${extraInstruction.trim()}`;
    }
    return rendered;
  }, [activePreset, article, customStylePrompt, extraInstruction, query.data, stylePreset]);

  const generate = useMutation({
    mutationFn: (input: CoverGenerateInput) => blogApi.generateCover(input),
    retry: false,
    onSuccess: (data) => {
      setResult(data);
      finishCheck();
      message.success("封面图已生成并保存到本站文件资产");
    },
    onError: (error) => {
      setNotice(errorMessage(error));
      message.error(errorMessage(error));
    },
  });

  const check = useMutation({
    mutationFn: blogApi.coverGeneration,
    retry: false,
    onSuccess: ({ asset, state, model, size, cropped, operation_id }) => {
      if (state === "succeeded" && asset && cropped !== null) {
        setResult({ asset, model, size, cropped, operation_id });
        finishCheck();
        message.success("已找回生成的封面");
        return;
      }
      setCanFinish(state !== "pending");
      setNotice(state === "pending" ? "仍在处理中，请稍后再次核对。" :
        state === "removed" ? "此前生成的图片已被删除。" : "结果未确认，请核对服务商记录和账单。");
    },
    onError: (error) => {
      setCanFinish(error instanceof ApiError && error.status === 404);
      setNotice(errorMessage(error));
    },
  });

  const handleGenerate = () => {
    if (!storageReady || lockRef.current || generate.isPending || operation) return;
    const title = article.title.trim();
    if (!title) {
      message.warning("请先填写文章标题，再生成封面图");
      return;
    }
    if (usePromptOverride && !promptOverride.trim()) {
      message.warning("已开启手动覆盖提示词，请输入完整提示词内容");
      return;
    }
    let operationId: string;
    try {
      operationId = window.crypto.randomUUID();
      window.sessionStorage.setItem(storageKey, operationId);
    } catch {
      message.error("无法创建或保存操作编号，请检查浏览器安全上下文和存储权限。");
      return;
    }
    lockRef.current = true;
    setOperation(operationId);
    setResult(null);
    generate.mutate({
      operation_id: operationId,
      title,
      summary: article.summary,
      markdown: article.markdown,
      category_id: article.categoryId,
      style_preset: stylePreset,
      custom_style_prompt: stylePreset === "custom" ? customStylePrompt : undefined,
      extra_instruction: extraInstruction.trim() || undefined,
      prompt_override: usePromptOverride ? promptOverride.trim() : undefined,
      image_size: imageSize.trim() || undefined,
      crop_to_cover_ratio: cropToCoverRatio,
    }, { onSettled: () => { lockRef.current = false; } });
  };

  const canGenerate = Boolean(storageReady && !operation && query.data?.enabled && query.data?.configured && article.title.trim());

  return (
    <Modal
      open={open}
      width={760}
      title="AI 生成文章封面"
      closable={!generate.isPending}
      maskClosable={!generate.isPending}
      keyboard={!generate.isPending}
      onCancel={onCancel}
      footer={(
        <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
          <Typography.Text type="secondary">
            {query.data?.configured ? `当前生图模型：${query.data.image_model}` : "尚未完成 AI 接口配置"}
          </Typography.Text>
          <Space>
            <Button disabled={generate.isPending} onClick={onCancel}>关闭</Button>
            <Button
              type={result ? "default" : "primary"}
              icon={result ? <ReloadOutlined /> : <ThunderboltOutlined />}
              loading={generate.isPending}
              disabled={!canGenerate}
              onClick={handleGenerate}
            >
              {result ? "重新生成" : "开始生成封面"}
            </Button>
            {result && (
              <Button
                type="primary"
                icon={<CheckOutlined />}
                disabled={generate.isPending}
                onClick={() => {
                  onApply(result.asset);
                  onCancel();
                }}
              >
                采用为封面
              </Button>
            )}
          </Space>
        </Flex>
      )}
    >
      {operation && !generate.isPending && (
        <Alert
          showIcon
          type="warning"
          title="上次生成尚未确认，请先核对，重复生成可能再次计费"
          description={(
            <Space direction="vertical">
              <Typography.Text copyable>{operation}</Typography.Text>
              {notice && <Typography.Text>{notice}</Typography.Text>}
              <Space wrap>
                <Button loading={check.isPending} onClick={() => check.mutate(operation)}>核对生成结果</Button>
                {canFinish && (
                  <Button disabled={check.isPending} onClick={finishCheck}>已核对服务商记录，结束核对</Button>
                )}
              </Space>
            </Space>
          )}
        />
      )}
      <QueryState
        loading={query.isLoading}
        error={query.isError ? errorMessage(query.error) : undefined}
        onRetry={() => void query.refetch()}
      />
      {!query.isLoading && !query.isError && query.data ? (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          {(!query.data.enabled || !query.data.configured) && (
            <Alert
              showIcon
              type="warning"
              title={!query.data.enabled ? "AI 封面生成尚未开启" : "AI 接口配置不完整"}
              description="请先在“系统设置 -> AI 接口设置”中配置第三方接口地址、API Key、生图模型并开启功能。"
              action={canOpenSettings ? (
                <Button size="small" icon={<SettingOutlined />} onClick={() => { onCancel(); history.push("/settings"); }}>
                  前往设置
                </Button>
              ) : undefined}
            />
          )}
          {!article.title.trim() && (
            <Alert showIcon type="info" title="请先在文章编辑页输入标题，系统将结合标题、摘要、分类与正文自动构思封面。" />
          )}
          {generate.isPending && (
            <Alert
              showIcon
              type="info"
              title="正在调用 AI 生图并优化为本站 WebP 封面..."
              description="高清生图通常需要 15 到 60 秒，请勿关闭窗口。生成后会自动压成主图与 720px 缩略图。"
            />
          )}
          {result && (
            <div>
              <Typography.Text strong style={{ display: "block", marginBottom: 8 }}>
                生成结果预览（2.35:1 实际展示效果）
              </Typography.Text>
              <img
                className="blog-ai-cover-preview"
                src={result.asset.url}
                alt="AI 生成的文章封面预览"
              />
              <div className="blog-ai-cover-meta">
                <Tag color="blue">{result.model}</Tag>
                <Tag>请求尺寸：{result.size}</Tag>
                <Tag>{result.cropped ? "已居中裁切为 2.35:1" : "原生比例直出"}</Tag>
                <Tag>WebP 主图：{formatBytes(result.asset.file_size)}</Tag>
                {result.asset.thumb_file_size ? <Tag>720px 缩略图：{formatBytes(result.asset.thumb_file_size)}</Tag> : null}
              </div>
            </div>
          )}
          <Form layout="vertical" disabled={generate.isPending || !query.data.enabled || !query.data.configured}>
            <Form.Item
              label="本篇封面视觉风格"
              extra={activePreset?.description}
            >
              <Select
                value={stylePreset}
                onChange={(value: StylePresetKey) => setStylePreset(value)}
                options={query.data.style_presets.map((preset) => ({
                  value: preset.key,
                  label: preset.label,
                }))}
              />
            </Form.Item>
            {stylePreset === "custom" && (
              <Form.Item label="自定义风格描述">
                <Input.TextArea
                  rows={2}
                  maxLength={1000}
                  showCount
                  value={customStylePrompt}
                  onChange={(event) => setCustomStylePrompt(event.target.value)}
                  placeholder="例如：柔和粉彩色扁平插画，干净浅灰蓝留白背景"
                />
              </Form.Item>
            )}
            <Flex gap={16} wrap="wrap" align="center">
              <Form.Item label="生图尺寸" style={{ flex: "1 1 240px", marginBottom: 12 }}>
                <Select
                  value={imageSize}
                  onChange={setImageSize}
                  options={SIZE_OPTIONS.some((item) => item.value === imageSize)
                    ? SIZE_OPTIONS
                    : [{ value: imageSize, label: `${imageSize}（后台默认）` }, ...SIZE_OPTIONS]}
                />
              </Form.Item>
              <Form.Item label="非 2.35:1 时自动居中裁切" style={{ marginBottom: 12 }}>
                <Switch
                  checked={cropToCoverRatio}
                  onChange={setCropToCoverRatio}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                />
              </Form.Item>
            </Flex>
            <Form.Item
              label="本次额外画面补充（可选）"
              extra="留空则完全按照后台规则模板，结合当前文章标题、摘要、分类和正文自动构思。"
            >
              <Input.TextArea
                rows={2}
                maxLength={500}
                showCount
                value={extraInstruction}
                onChange={(event) => setExtraInstruction(event.target.value)}
                placeholder="例如：画面中央放一枚极简几何钥匙与云端节点，整体更通透"
              />
            </Form.Item>
          </Form>
          <Collapse
            size="small"
            items={[
              {
                key: "prompt-preview",
                label: "查看或临时覆盖本次发送的完整提示词",
                children: (
                  <Space direction="vertical" size="small" style={{ width: "100%" }}>
                    <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                      <Typography.Text type="secondary">
                        默认由后端按后台模板与清洗后的完整正文自动拼装；开启手动覆盖后将以你编辑的内容直接发给模型。
                      </Typography.Text>
                      <Switch
                        size="small"
                        disabled={generate.isPending}
                        checked={usePromptOverride}
                        checkedChildren="手动覆盖"
                        unCheckedChildren="自动拼装"
                        onChange={(checked) => {
                          setUsePromptOverride(checked);
                          if (checked && !promptOverride.trim()) setPromptOverride(previewPrompt);
                        }}
                      />
                    </Flex>
                    <Input.TextArea
                      rows={8}
                      maxLength={12000}
                      readOnly={!usePromptOverride}
                      disabled={generate.isPending}
                      value={usePromptOverride ? promptOverride : previewPrompt}
                      onChange={(event) => setPromptOverride(event.target.value)}
                    />
                  </Space>
                ),
              },
            ]}
          />
        </Space>
      ) : null}
    </Modal>
  );
}
