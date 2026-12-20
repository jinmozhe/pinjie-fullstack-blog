import type { ArticleSearch, MarkdownPreview, PostCreate } from "@pinjie/api-client";
import { DeleteOutlined, LinkOutlined, PlusOutlined, UploadOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Collapse,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Typography,
  Upload,
  message,
} from "antd";
import { useRef, useState } from "react";
import { StandardConfirmModal } from "@/components/StandardConfirmModal";
import { adminApi } from "@/lib/api/admin";
import { errorMessage } from "@/lib/api/http";

const articleImage = /^\/static\/uploads\/article\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/;

function SharingFields({ onUpload, onChange }: { onUpload: (busy: boolean) => void; onChange?: () => void }) {
  const form = Form.useFormInstance();
  const image = Form.useWatch(["seo", "share_image"], form);
  const [path, setPath] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const lock = useRef(false);
  const [loading, setLoading] = useState(false);
  const choose = (url: string) => {
    form.setFieldValue(["seo", "share_image"], url);
    onChange?.();
  };
  const upload = async (file: globalThis.File) => {
    if (lock.current) return;
    lock.current = true;
    setLoading(true);
    onUpload(true);
    try {
      const asset = await adminApi.uploadAsset(file, "article");
      choose(asset.url);
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      onUpload(false);
      setLoading(false);
      lock.current = false;
    }
  };
  return (
    <>
      <Form.Item name={["seo", "title"]} label="SEO 标题">
        <Input maxLength={200} showCount placeholder="留空沿用原标题或主题名称" />
      </Form.Item>
      <Form.Item name={["seo", "description"]} label="SEO 描述">
        <Input.TextArea maxLength={500} showCount rows={3} placeholder="留空使用摘要或主题介绍" />
      </Form.Item>
      <Form.Item
        name={["seo", "index_mode"]}
        label="搜索引擎索引"
        extra="禁止索引仍可公开阅读。空分类始终禁止索引。"
      >
        <Select
          placeholder="自动"
          options={[
            { value: "auto", label: "自动" },
            { value: "index", label: "允许索引" },
            { value: "noindex", label: "禁止索引" },
          ]}
        />
      </Form.Item>
      <Form.Item name={["seo", "share_image"]} hidden>
        <Input />
      </Form.Item>
      <Form.Item label="分享图片" extra="建议使用横向图片。留空使用文章封面或站点默认图。">
        {image && <Typography.Paragraph ellipsis={{ tooltip: true }}>{image}</Typography.Paragraph>}
        <Space wrap>
          <Upload
            accept="image/jpeg,image/png,image/webp"
            showUploadList={false}
            beforeUpload={(file) => {
              void upload(file);
              return false;
            }}
          >
            <Button loading={loading} icon={<UploadOutlined />}>
              上传分享图
            </Button>
          </Upload>
          <Button icon={<LinkOutlined />} onClick={() => setPath(image ?? "")}>
            使用已有图片
          </Button>
          {image && (
            <Button danger icon={<DeleteOutlined />} onClick={() => setRemoving(true)}>
              移除分享图
            </Button>
          )}
        </Space>
      </Form.Item>
      <Modal
        open={path !== undefined}
        title="使用已有分享图"
        okText="使用"
        cancelText="取消"
        onCancel={() => setPath(undefined)}
        onOk={() => {
          if (!path || !articleImage.test(path.trim())) {
            message.warning("请填写本站已上传的文章图片路径");
            return;
          }
          choose(path.trim());
          setPath(undefined);
        }}
      >
        <Input
          aria-label="本站文章图片路径"
          maxLength={500}
          value={path ?? ""}
          onChange={(event) => setPath(event.target.value)}
          placeholder="/static/uploads/article/…"
        />
      </Modal>
      <StandardConfirmModal
        open={removing}
        loading={false}
        title="移除分享图"
        description="保存后恢复默认分享图。原图片仍保留，可重新选择。"
        onCancel={() => setRemoving(false)}
        onConfirm={async () => {
          choose("");
          setRemoving(false);
        }}
      />
    </>
  );
}

export function TopicFields({
  category,
  creating,
  onUpload,
}: {
  category: boolean;
  creating: boolean;
  onUpload: (busy: boolean) => void;
}) {
  const form = Form.useFormInstance();
  return (
    <Collapse
      size="small"
      items={[
        {
          key: "topic",
          label: category ? "主题介绍、精选文章与 SEO" : "主题介绍、专题编排与 SEO",
          forceRender: true,
          children: (
            <>
              <Form.Item name={["seo", "introduction"]} label="主题介绍">
                <Input.TextArea rows={4} maxLength={3000} showCount />
              </Form.Item>
              {creating && (
                <Typography.Paragraph type="secondary">
                  创建后先给文章关联此主题，再回来编排选文。
                </Typography.Paragraph>
              )}
              {!creating && !category && (
                <Form.Item name={["seo", "series"]} label="按选文顺序生成独立专题" valuePropName="checked">
                  <Switch />
                </Form.Item>
              )}
              {!creating && (
                <Form.Item
                  name={["seo", "selections"]}
                  label="有序选文"
                  extra="每行一个文章网址标识，最多 100 篇。新增选文需已公开并关联此主题。"
                  dependencies={[["seo", "series"]]}
                  getValueProps={(items?: string[]) => ({ value: items?.join("\n") ?? "" })}
                  normalize={(value: string) => value.split("\n")}
                  rules={[
                    {
                      validator: async (_, values: string[] = []) => {
                        const items = values.map((item) => item.trim()).filter(Boolean);
                        if (form.getFieldValue(["seo", "series"]) && !items.length)
                          throw new Error("专题至少需要一篇选文");
                        if (items.length > 100) throw new Error("最多添加 100 篇选文");
                        if (new Set(items).size !== items.length) throw new Error("选文不能重复");
                        if (
                          items.some((item) => item.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item))
                        ) {
                          throw new Error("请逐行填写有效的文章标识");
                        }
                      },
                    },
                  ]}
                >
                  <Input.TextArea rows={4} placeholder={"getting-started\nfirst-project"} />
                </Form.Item>
              )}
              <SharingFields onUpload={onUpload} />
            </>
          ),
        },
      ]}
    />
  );
}

function References() {
  const [target, setTarget] = useState<number>();
  return (
    <Form.List name={["seo", "references"]}>
      {(fields, { add, remove }) => (
        <>
          {fields.map(({ key, name }) => (
            <div key={key}>
              <Form.Item
                label={`来源 ${name + 1}`}
                name={[name, "label"]}
                rules={[{ required: true, whitespace: true }]}
              >
                <Input maxLength={200} placeholder="资料名称、版本或核验日期" />
              </Form.Item>
              <Space.Compact block>
                <Form.Item
                  style={{ flex: 1 }}
                  name={[name, "url"]}
                  rules={[
                    {
                      required: true,
                      type: "url",
                      pattern: /^https?:\/\//i,
                      message: "请输入 HTTP 或 HTTPS 链接",
                    },
                  ]}
                >
                  <Input maxLength={2083} placeholder="https://" />
                </Form.Item>
                <Button icon={<DeleteOutlined />} onClick={() => setTarget(name)}>
                  移除
                </Button>
              </Space.Compact>
            </div>
          ))}
          <Button disabled={fields.length >= 30} icon={<PlusOutlined />} onClick={() => add()}>
            添加参考资料
          </Button>
          <StandardConfirmModal
            open={target !== undefined}
            title="移除参考资料"
            loading={false}
            description={`将移除第 ${(target ?? 0) + 1} 条资料，保存后生效，可重新填写。`}
            onCancel={() => setTarget(undefined)}
            onConfirm={async () => {
              if (target !== undefined) remove(target);
              setTarget(undefined);
            }}
          />
        </>
      )}
    </Form.List>
  );
}

export function writingHints(post: PostCreate) {
  const hints: string[] = [];
  const body = (post.markdown ?? "").replace(/```[\s\S]*?```/g, "");
  const seo = post.seo;
  if (!(post.summary ?? "").trim()) hints.push("未写摘要，保存时将自动提取。");
  if ((seo?.title || post.title || "").length > 60) hints.push("搜索标题较长，建议将重点前置。");
  if ((seo?.description || post.summary || "").length > 160) hints.push("搜索描述较长，建议精简。");
  if (!post.category_id) hints.push("尚未选择分类。");
  if (!post.category_id && !post.tag_ids?.length) hints.push("暂无分类或标签入口，建议从相关文章添加链接。");
  if (!/(?:^|[^!\\])\[[^[\]\r\n]*\]\(\/(?!\/)/.test(body)) {
    hints.push("未发现站内链接，可补充相关内容。");
  }
  if (/!\[(?:图片说明|\s*)\]\(/.test(body)) hints.push("请检查信息图片的替代文字，装饰图可留空。");
  let level = 1;
  for (const match of body.matchAll(/^(#{1,6})\s/gm)) {
    const next = Math.max(2, match[1]?.length ?? 1);
    if (next > level + 1) {
      hints.push("正文章节标题存在跳级。");
      break;
    }
    level = next;
  }
  return hints;
}

export function ArticleFields({
  onUpload,
  onChange,
  preview,
  cover,
  check,
  checking,
}: {
  onUpload: (busy: boolean) => void;
  onChange: () => void;
  preview?: MarkdownPreview;
  cover: string | null;
  check: () => void;
  checking: boolean;
}) {
  const form = Form.useFormInstance<PostCreate>();
  const post = Form.useWatch((values: PostCreate) => values, form);
  const seo: ArticleSearch = post?.seo ?? {};
  const image = seo.share_image || cover;
  const title = seo.title || post?.title || "文章标题";
  const summary = seo.description || post?.summary?.trim() || preview?.summary || "刷新检查可预览自动摘要";
  const hints = [
    ...writingHints(post ?? { title: "", slug: "", markdown: "" }),
    ...(preview?.warnings ?? []),
  ];
  return (
    <Collapse
      size="small"
      style={{ marginBottom: 16 }}
      items={[
        {
          key: "seo",
          label: "SEO 与分享设置",
          forceRender: true,
          children: (
            <>
              <SharingFields onUpload={onUpload} onChange={onChange} />
              <Form.Item name={["seo", "takeaway"]} label="核心结论" extra="可选。填写后显示在文章正文开头。">
                <Input.TextArea rows={4} maxLength={2000} showCount />
              </Form.Item>
              <Form.Item name={["seo", "cover_alt"]} label="封面替代文字">
                <Input maxLength={300} placeholder="装饰图可留空" />
              </Form.Item>
              <References />
              <Typography.Title level={5}>搜索结果预览</Typography.Title>
              <Typography.Text type="secondary">/posts/{post?.slug}</Typography.Text>
              <Typography.Paragraph strong>{title}</Typography.Paragraph>
              <Typography.Paragraph ellipsis={{ rows: 3 }}>{summary}</Typography.Paragraph>
              <Typography.Title level={5}>分享预览</Typography.Title>
              {image?.startsWith("/static/uploads/article/") && (
                <img width={240} style={{ maxWidth: "100%" }} alt="" src={image} />
              )}
              <Typography.Paragraph strong>{title}</Typography.Paragraph>
              <Typography.Paragraph ellipsis={{ rows: 2 }}>{summary}</Typography.Paragraph>
              <Button onClick={check} loading={checking}>
                检查同名文章和正文中的文章链接
              </Button>
              {hints.length > 0 && (
                <Alert
                  type="info"
                  title="写作提示，不影响发布"
                  description={
                    <ul>
                      {hints.map((hint) => (
                        <li key={hint}>{hint}</li>
                      ))}
                    </ul>
                  }
                />
              )}
            </>
          ),
        },
      ]}
    />
  );
}
