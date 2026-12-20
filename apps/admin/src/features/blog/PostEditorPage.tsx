import type { PostCreate, PostRead } from "@pinjie/api-client";
import { ArrowLeftOutlined, BoldOutlined, CodeOutlined, DeleteOutlined, EyeOutlined, FileImageOutlined, ItalicOutlined, LinkOutlined, OrderedListOutlined, SaveOutlined, ThunderboltOutlined, UploadOutlined } from "@ant-design/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { history, useParams } from "@umijs/max";
import { Alert, Button, Form, Input, Modal, Select, Space, Tabs, Typography, Upload, message } from "antd";
import { useRef, useState } from "react";
import type { ComponentRef } from "react";

import { PageFrame, QueryState } from "@/components/PageFrame";
import { StandardConfirmModal } from "@/components/StandardConfirmModal";
import { canAccess, useCurrentAdmin } from "@/features/auth";
import { adminApi } from "@/lib/api/admin";
import { blogApi } from "@/lib/api/blog";
import { errorMessage } from "@/lib/api/http";

import { CoverGeneratorModal } from "./CoverGeneratorModal";
import { ArticleFields } from "./SearchFields";
import { POST_TYPE_OPTIONS, resolvePostType } from "./postTypes";
import { TaxonomySelect } from "./TaxonomySelect";
import { formatBlogTime } from "./time";
import { useUnsavedChanges } from "./useUnsavedChanges";
import "./blog.css";

const EMPTY_POST: PostCreate = { title: "", slug: "", summary: "", markdown: "", category_id: null, tag_ids: [], cover_asset_id: null, post_type: "normal" };

export default function PostEditorPage() {
  const { postId } = useParams<{ postId?: string }>();
  const current = useCurrentAdmin();
  const canRead = canAccess(current, "posts:read");
  const canWrite = canAccess(current, postId ? "posts:update" : "posts:create");
  const query = useQuery({ queryKey: ["blog", "post", postId], queryFn: () => blogApi.post(postId ?? ""), enabled: Boolean(postId) && canRead, refetchOnWindowFocus: false });
  if (!canRead || !canWrite) return <PageFrame title="文章编辑" description="撰写并发布文章。"><Alert type="warning" title="没有相应的文章查看或写入权限" /></PageFrame>;
  if (!postId) return <PostEditor key="new" />;
  if (!query.data) return <PageFrame title="文章编辑" description="读取文章当前内容。"><QueryState loading={query.isLoading} error={query.isError ? errorMessage(query.error) : undefined} onRetry={() => void query.refetch()} /></PageFrame>;
  return <PostEditor key={postId} initial={query.data} />;
}

function PostEditor({ initial: loaded }: { initial?: PostRead }) {
  // Freeze the edit revision together with the form values until explicit navigation.
  const [initial] = useState(loaded);
  const current = useCurrentAdmin();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<PostCreate>();
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removeCover, setRemoveCover] = useState(false);
  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [illustration, setIllustration] = useState<{ file: globalThis.File; alt: string; caption: string }>();
  const [coverUrl, setCoverUrl] = useState<string | null>(initial?.cover_url ?? null);
  const [tab, setTab] = useState("write");
  const [preview, setPreview] = useState<{ source: string; title: string; html: string } | null>(null);
  const submitting = useRef(false);
  const uploadLock = useRef(false);
  const slugLock = useRef(false);
  const textarea = useRef<ComponentRef<typeof Input.TextArea>>(null);
  const values = initial ? { title: initial.title, slug: initial.slug, summary: initial.summary, markdown: initial.markdown, category_id: initial.category?.id ?? null, tag_ids: initial.tags.map((tag) => tag.id), cover_asset_id: initial.cover_asset_id, post_type: resolvePostType(initial.post_type), seo: initial.seo } : EMPTY_POST;
  const title = Form.useWatch("title", form) ?? values.title;
  const markdown = Form.useWatch("markdown", form) ?? values.markdown;
  const save = useMutation({
    mutationFn: (input: PostCreate) => {
      const { slug, ...content } = input;
      return initial ? blogApi.updatePost(initial.id, { ...content, revision: initial.revision }) : blogApi.createPost({ ...content, slug });
    },
  });
  const render = useMutation({ mutationFn: blogApi.preview });
  const suggestSlug = useMutation({ mutationFn: (title: string) => blogApi.suggestPostSlug({ title }) });
  const busy = save.isPending || uploading || suggestSlug.isPending;
  const allowNavigation = useUnsavedChanges(dirty, busy);
  const submit = async () => {
    if (submitting.current || uploadLock.current || slugLock.current) return;
    submitting.current = true;
    try {
      const input = await form.validateFields();
      await save.mutateAsync({ ...input, category_id: input.category_id || null, tag_ids: input.tag_ids ?? [], cover_asset_id: input.cover_asset_id || null, post_type: resolvePostType(input.post_type) });
      allowNavigation(); setDirty(false);
      message.success(initial ? "文章已保存" : "文章已发布");
      await queryClient.invalidateQueries({ queryKey: ["blog"] });
      history.push("/blog/posts");
    } catch (error) { if (error instanceof Error) message.error(errorMessage(error)); }
    finally { submitting.current = false; }
  };
  const insert = (before: string, after = "", placeholder = "文字") => {
    const input = textarea.current?.resizableTextArea?.textArea;
    const source = form.getFieldValue("markdown") ?? "";
    const start = input?.selectionStart ?? source.length;
    const end = input?.selectionEnd ?? start;
    const selection = source.slice(start, end) || placeholder;
    form.setFieldValue("markdown", source.slice(0, start) + before + selection + after + source.slice(end));
    setDirty(true);
    window.requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + before.length, start + before.length + selection.length); });
  };
  const upload = async (file: globalThis.File, isCover: boolean) => {
    if (uploadLock.current || submitting.current) return;
    uploadLock.current = true; setUploading(true);
    try {
      const asset = await adminApi.uploadAsset(file, "article");
      if (isCover) { form.setFieldValue("cover_asset_id", asset.id); setCoverUrl(asset.url); }
      else {
        const escapeText = (value: string) => value.replace(/[\\[\]"`*_<>]/g, "\\$&");
        const alt = escapeText(illustration?.alt.trim() ?? "");
        const caption = illustration?.caption.trim();
        const titlePart = caption ? ` "${escapeText(caption)}"` : "";
        form.setFieldValue("markdown", `${form.getFieldValue("markdown") ?? ""}\n\n![${alt}](${asset.url}${titlePart})\n`);
        setIllustration(undefined);
      }
      setDirty(true);
    } catch (error) { message.error(errorMessage(error)); }
    finally { uploadLock.current = false; setUploading(false); }
  };
  const refreshPreview = async () => {
    const source = form.getFieldValue("markdown") ?? "";
    try { const result = await render.mutateAsync({ markdown: source, title, post_id: initial?.id }); setPreview({ source, title, html: result.html }); }
    catch (error) { message.error(errorMessage(error)); }
  };
  const generateSlug = async () => {
    if (initial || slugLock.current || submitting.current || uploadLock.current) return;
    const title = String(form.getFieldValue("title") ?? "").trim();
    if (!title) { message.warning("请先输入标题"); return; }
    slugLock.current = true;
    try {
      const result = await suggestSlug.mutateAsync(title);
      form.setFieldValue("slug", result.slug);
      setDirty(true);
      void form.validateFields(["slug"]).catch(() => undefined);
      if (result.deduplicated) message.info("原标识已存在，已自动生成唯一标识");
      else message.success("已自动生成网址标识");
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      slugLock.current = false;
    }
  };
  if (initial?.deleted_at) return <PageFrame title="文章编辑" description="回收站文章不能直接编辑。"><Alert type="warning" title="请先到回收站恢复文章" /></PageFrame>;
  return <PageFrame title={initial ? "编辑文章" : "写文章"}
    description={initial ? `当前${initial.status === "public" ? "公开" : "隐藏"}，保存立即生效并保持此状态。首次发布：${formatBlogTime(initial.published_at)}。` : "填写完成后点击发布才会保存到服务器。未保存内容仅保留在当前页面。"}
    action={<Space wrap><Button icon={<ArrowLeftOutlined />} disabled={busy} onClick={() => history.push("/blog/posts")}>返回列表</Button><Button type="primary" icon={<SaveOutlined />} loading={save.isPending} disabled={uploading} onClick={() => void submit()}>{initial ? "保存" : "发布"}</Button></Space>}>
    {save.isError && <Alert showIcon type="error" title={errorMessage(save.error)} description="当前输入已保留。若提示内容冲突，请先复制需要保留的文字，再重新加载文章。" />}
    <Form<PostCreate> form={form} initialValues={values} layout="vertical" disabled={busy} onValuesChange={() => setDirty(true)}>
      <div className="blog-editor-grid">
        <div>
          <Form.Item name="title" label="标题" rules={[{ required: true, whitespace: true, message: "请输入标题" }]}><Input maxLength={200} showCount /></Form.Item>
          <Form.Item name="slug" label="文章网址标识" extra="支持手动输入或按标题自动生成；标题修改不会自动改变网址，发布后不可修改。" rules={[{ required: true }, { pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: "使用小写字母、数字和连字符" }]}>
            <Input
              addonBefore="/posts/"
              addonAfter={!initial ? <Button type="link" size="small" className="blog-slug-generate-btn" icon={<ThunderboltOutlined />} loading={suggestSlug.isPending} disabled={busy} onClick={() => void generateSlug()}>自动生成</Button> : undefined}
              disabled={Boolean(initial) || busy}
              maxLength={120}
              placeholder="my-first-post"
            />
          </Form.Item>
          <Form.Item name="summary" label="摘要" extra="留空时，保存后自动从正文提取最多 200 字。填写后始终使用手写摘要。">
            <Input.TextArea rows={2} maxLength={500} showCount />
          </Form.Item>
          <ArticleFields onUpload={(value) => { uploadLock.current = value; setUploading(value); }} onChange={() => setDirty(true)}
            preview={preview?.source === markdown && preview?.title === title ? render.data : undefined}
            cover={coverUrl} check={() => void refreshPreview()} checking={render.isPending} />
          {initial?.content_updated_at && <Typography.Paragraph type="secondary">内容最后修改于 {formatBlogTime(initial.content_updated_at)}</Typography.Paragraph>}
          <Tabs activeKey={tab} onChange={(value) => { setTab(value); if (value === "preview") void refreshPreview(); }} items={[
            { key: "write", label: "Markdown 编辑", forceRender: true, children: <>
              <div className="blog-editor-toolbar">
                <Button icon={<BoldOutlined />} onClick={() => insert("**", "**")}>加粗</Button>
                <Button icon={<ItalicOutlined />} onClick={() => insert("*", "*")}>斜体</Button>
                <Button onClick={() => insert("\n## ", "\n", "小标题")}>标题</Button>
                <Button icon={<OrderedListOutlined />} onClick={() => insert("\n1. ", "\n", "列表内容")}>列表</Button>
                <Button icon={<CodeOutlined />} onClick={() => insert("\n```text\n", "\n```\n", "代码")}>代码块</Button>
                <Button icon={<LinkOutlined />} onClick={() => insert("[", "](https://example.com)", "链接文字")}>链接</Button>
                <Upload accept="image/png,image/jpeg,image/webp,image/gif" showUploadList={false} disabled={busy} beforeUpload={(file) => { setIllustration({file,alt:"",caption:""}); return false; }}><Button icon={<FileImageOutlined />} loading={uploading}>插入图片</Button></Upload>
              </div>
              <Form.Item className="blog-editor-textarea" name="markdown" label="正文" rules={[{ required: true, whitespace: true, message: "请输入正文" }]}><Input.TextArea ref={textarea} rows={22} maxLength={200000} showCount /></Form.Item>
            </> },
            { key: "preview", label: "预览", children: <>
              <Button icon={<EyeOutlined />} loading={render.isPending} onClick={() => void refreshPreview()}>刷新预览</Button>
              {render.isError && <Alert type="error" showIcon title={errorMessage(render.error)} />}
              {preview && preview.source !== markdown && <Alert type="info" title="正文已修改，请刷新预览" />}
              {preview && <article className="blog-preview" dangerouslySetInnerHTML={{ __html: preview.html }} />}
            </> },
          ]} />
        </div>
        <aside>
          <Form.Item name="category_id" label="分类"><TaxonomySelect kind="categories" selectedOptions={initial?.category ? [initial.category] : []} disabled={busy || !canAccess(current, "categories:read")} /></Form.Item>
          <Form.Item name="tag_ids" label="标签（最多 20 个）"><TaxonomySelect kind="tags" multiple selectedOptions={initial?.tags} disabled={busy || !canAccess(current, "tags:read")} /></Form.Item>
          <Form.Item name="post_type" label="文章类型" extra="首页大图展示最新 1 篇置顶，右侧展示最新 2 篇推荐，普通文章按发布时间展示在最新文章区。">
            <Select options={POST_TYPE_OPTIONS} disabled={busy} />
          </Form.Item>
          <Form.Item name="cover_asset_id" hidden><Input /></Form.Item>
          <div className="blog-cover">
            <p className="blog-cover-title">封面图片（可选）</p>
            <Typography.Text className="blog-cover-hint" type="secondary">
              推荐 2.35:1（1600×680 或 1440×612 px），核心文字与主体放正中正方形安全区。
            </Typography.Text>
            {coverUrl && <img src={coverUrl} alt="文章封面" />}
            <Space wrap>
              <Upload accept="image/png,image/jpeg,image/webp,image/gif" showUploadList={false} disabled={busy} beforeUpload={(file) => { void upload(file, true); return false; }}><Button icon={<UploadOutlined />} loading={uploading} disabled={busy}>{coverUrl ? "更换封面" : "上传封面"}</Button></Upload>
              <Button icon={<ThunderboltOutlined />} disabled={busy} onClick={() => setCoverModalOpen(true)}>AI 生成封面</Button>
              {coverUrl && <Button danger icon={<DeleteOutlined />} disabled={busy} onClick={() => setRemoveCover(true)}>移除封面</Button>}
            </Space>
          </div>
          <Alert
            type="info"
            showIcon
            title="图片标准与使用说明"
            description={(
              <ul className="blog-media-tips">
                <li>封面统一 2.35:1（对齐公众号头条），推荐 1600×680 或 1440×612 px，核心放正中 1:1 安全区以兼顾转发卡片与百家号。</li>
                <li>静态图（PNG/JPEG/WebP）最大 20 MB，自动转为无 EXIF 的 WebP（主图上限 1600×3200，宽于 720px 自动派生 720px 缩略图）；GIF 最大 5 MB 原样保存。</li>
                <li>PC 端精选与详情用主图、列表用缩略图，移动端全量用缩略图，正文插图按原比例懒加载；外发公众号/百家号建议使用本地 PNG/JPG 原稿。</li>
                <li>隐藏或删除文章后，已知图片地址仍可访问；在用图片不能从文件资产中删除。</li>
              </ul>
            )}
          />
        </aside>
      </div>
    </Form>
    <StandardConfirmModal open={removeCover} title="移除文章封面" description="只解除当前文章的封面选择，保存文章后生效；图片资产会保留。" loading={false} onCancel={() => setRemoveCover(false)} onConfirm={async () => { form.setFieldValue("cover_asset_id", null); setCoverUrl(null); setDirty(true); setRemoveCover(false); }} />
    <Modal open={!!illustration} title="插入正文图片" okText="上传并插入" cancelText="取消"
      confirmLoading={uploading} closable={!uploading} keyboard={!uploading} maskClosable={!uploading}
      cancelButtonProps={{disabled:uploading}} onCancel={() => setIllustration(undefined)}
      onOk={() => { if (illustration) void upload(illustration.file,false); }}>
      {illustration && <Space orientation="vertical" style={{width:"100%"}}>
        <Typography.Text>{illustration.file.name}</Typography.Text>
        <Input disabled={uploading} aria-label="图片替代文字" maxLength={300} placeholder="描述图片中的关键信息，装饰图可留空" value={illustration.alt}
          onChange={event => setIllustration({...illustration,alt:event.target.value})} />
        <Input disabled={uploading} aria-label="图片图注" maxLength={300} placeholder="图注或图片来源（可选）" value={illustration.caption}
          onChange={event => setIllustration({...illustration,caption:event.target.value})} />
      </Space>}
    </Modal>
    <CoverGeneratorModal
      open={coverModalOpen}
      article={{
        title: String(form.getFieldValue("title") ?? ""),
        summary: String(form.getFieldValue("summary") ?? ""),
        markdown: String(form.getFieldValue("markdown") ?? ""),
        categoryId: (form.getFieldValue("category_id") as string | null | undefined) ?? null,
      }}
      onCancel={() => setCoverModalOpen(false)}
      onApply={(asset) => {
        form.setFieldValue("cover_asset_id", asset.id);
        setCoverUrl(asset.url);
        setDirty(true);
        message.success("已采用 AI 生成的封面，保存或发布文章后生效");
      }}
    />
  </PageFrame>;
}
