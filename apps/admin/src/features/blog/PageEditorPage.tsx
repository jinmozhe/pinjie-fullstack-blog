import { ArrowLeftOutlined, FileImageOutlined, FullscreenExitOutlined, FullscreenOutlined, SaveOutlined } from "@ant-design/icons";
import { html } from "@codemirror/lang-html";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { PageCreate, PageRead } from "@pinjie/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { history, useParams } from "@umijs/max";
import { Alert, Button, Col, Form, Input, Radio, Row, Segmented, Select, Space, Switch, Typography, message } from "antd";
import { basicSetup } from "codemirror";
import { useEffect, useRef, useState } from "react";
import { PageFrame, QueryState } from "@/components/PageFrame";
import { canAccess, useCurrentAdmin } from "@/features/auth";
import { pageApi } from "@/lib/api/blog";
import { errorMessage } from "@/lib/api/http";
import { pageUrl } from "@/lib/web-url";
import { PageImageModal } from "./PageImageModal";
import { useUnsavedChanges } from "./useUnsavedChanges";
import "./page-editor.css";

type PageFields = Omit<PageCreate, "html_content">;

function editableFields(page?: PageFields): PageFields {
  return {
    title: page?.title ?? "",
    slug: page?.slug ?? "",
    keywords: page?.keywords ?? [],
    description: page?.description ?? "",
    status: page?.status ?? "hidden",
    show_title: page?.show_title ?? false,
  };
}

const previewStyles = `
  *{box-sizing:border-box}
  body{max-width:960px;margin:0 auto;padding:20px;color:#2A3641;background:#FBFCFD;
    font:17px/1.9 "Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif;overflow-wrap:anywhere}
  h1,h2,h3,h4,h5,h6,p,ol,ul,figure,blockquote,pre,dl,dd{margin:0;padding:0}
  h1,h2,h3,h4,h5,h6{color:#16212B;font-family:"Noto Serif SC","Songti SC","SimSun",serif;
    font-size:inherit;font-weight:700;line-height:1.35;margin-block:1em .6em}
  h1{font-size:32px;margin-top:0}h2{font-size:22px}h3{font-size:19px}
  @media(min-width:768px){h1{font-size:40px}h2{font-size:26px}h3{font-size:20px}}
  body>h1{margin-bottom:24px}
  #single-page-body{display:flow-root;isolation:isolate;overflow-x:auto}
  p,ul,ol,pre,table,blockquote,figure{margin-bottom:1em}
  ul,ol{padding-left:1.5em}a{color:#2B5876;text-decoration:underline}
  img{display:block;max-width:100%;height:auto}table{border-collapse:collapse}
  pre,table{display:block;overflow-x:auto;max-width:100%}td,th{border:1px solid #E6EBF0;padding:.5rem}
`;

export default function PageEditorPage() {
  const { pageId } = useParams<{ pageId?: string }>();
  const admin = useCurrentAdmin();
  const allowed = canAccess(admin, "pages:read") && canAccess(admin, pageId ? "pages:update" : "pages:create");
  const query = useQuery({
    queryKey: ["pages", "detail", pageId], queryFn: () => pageApi.read(pageId!),
    enabled: allowed && Boolean(pageId), refetchOnWindowFocus: false, gcTime: 0,
  });
  if (!allowed) return <Alert type="warning" title="没有相应的单页面编辑权限" />;
  if (pageId && !query.data) return <QueryState loading={query.isLoading} error={query.isError ? errorMessage(query.error) : undefined} onRetry={() => void query.refetch()} />;
  return <PageEditor key={pageId ?? "new"} loaded={query.data} />;
}

function PageEditor({ loaded }: { loaded?: PageRead }) {
  const [initial] = useState(loaded);
  const client = useQueryClient();
  const admin = useCurrentAdmin();
  const [form] = Form.useForm<PageFields>();
  const [source, setSource] = useState(initial?.html_content ?? "");
  const [mode, setMode] = useState("source");
  const [mobile, setMobile] = useState(false);
  const [full, setFull] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [imageOpen, setImageOpen] = useState(false);
  const [formatting, setFormatting] = useState(false);
  const lock = useRef(false);
  const host = useRef<globalThis.HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const title = Form.useWatch("title", form) ?? initial?.title ?? "";
  const slug = Form.useWatch("slug", form) ?? initial?.slug ?? "";
  const showTitle = Form.useWatch("show_title", form) ?? initial?.show_title ?? false;
  const save = useMutation({ mutationFn: (data: PageCreate) => initial
    ? pageApi.update(initial.id, { ...data, revision: initial.revision }) : pageApi.create(data) });
  const busy = save.isPending || formatting;
  const leave = useUnsavedChanges(dirty, busy);
  const [delayed, setDelayed] = useState("");
  useEffect(() => {
    if (mode === "source") return;
    const timer = window.setTimeout(() => setDelayed(source), 400);
    return () => window.clearTimeout(timer);
  }, [source, mode]);
  const preview = useQuery({
    queryKey: ["page-preview", delayed, showTitle],
    queryFn: () => pageApi.preview({ html_content: delayed, show_title: showTitle }),
    enabled: mode !== "source" && Boolean(delayed.trim()) && delayed === source && source.length <= 200000,
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  useEffect(() => {
    const editor = new EditorView({
      doc: initial?.html_content ?? "", parent: host.current!,
      extensions: [basicSetup, html(), EditorView.lineWrapping, editable.current.of(EditorState.readOnly.of(false)),
        EditorView.contentAttributes.of({ "aria-label": "HTML 源码" }),
        EditorView.updateListener.of((event) => {
          if (event.docChanged) { setSource(event.state.doc.toString()); setDirty(true); }
        })],
    });
    view.current = editor;
    return () => { view.current = null; editor.destroy(); };
  }, [initial]);
  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure(EditorState.readOnly.of(busy)) });
  }, [busy]);
  useEffect(() => {
    if (!full) return;
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !imageOpen && !e.defaultPrevented) setFull(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [full, imageOpen]);

  const submit = async () => {
    if (lock.current) return;
    lock.current = true;
    try {
      const values = await form.validateFields();
      if (!source.trim() || source.length > 200000) { message.error("请填写不超过 20 万字符的正文"); return; }
      await save.mutateAsync({ ...editableFields(values), html_content: source });
      leave();
      message.success("单页面已保存");
      await client.invalidateQueries({ queryKey: ["pages"] });
      history.push("/blog/pages");
    } catch (error) {
      if (error instanceof Error) message.error(errorMessage(error));
    } finally { lock.current = false; }
  };
  const format = async () => {
    if (lock.current) return;
    lock.current = true;
    setFormatting(true);
    try {
      const [{ format: pretty }, plugin] = await Promise.all([import("prettier/standalone"), import("prettier/plugins/html")]);
      const text = await pretty(source, { parser: "html", plugins: [plugin], embeddedLanguageFormatting: "off" });
      const editor = view.current;
      if (editor && editor.state.doc.toString() === source) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text } });
    } catch (error) { message.error(error instanceof Error ? error.message : "格式化失败"); }
    finally { lock.current = false; setFormatting(false); }
  };
  const insert = (text: string) => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch(editor.state.replaceSelection(text));
    setImageOpen(false);
    editor.focus();
  };
  const heading = document.createElement("h1");
  heading.textContent = title;
  const documentHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${previewStyles}</style>
    </head><body>${showTitle ? heading.outerHTML : ""}<div id="single-page-body">${preview.data?.html ?? ""}</div></body></html>`;
  return <PageFrame title={initial ? "编辑单页面" : "新建单页面"} description="公开后可通过独立网址访问。简述留空时自动从正文提取。"
    action={<Space wrap>
      <Button disabled={busy} icon={<ArrowLeftOutlined />} onClick={() => history.push("/blog/pages")}>返回列表</Button>
      <Button type="primary" loading={save.isPending} disabled={formatting} icon={<SaveOutlined />} onClick={() => void submit()}>保存</Button>
    </Space>}>
    {save.isError && <Alert type="error" showIcon title={errorMessage(save.error)} description="输入已保留。版本冲突时请先复制内容，再重新打开页面。" />}
    <Form<PageFields> form={form} layout="vertical" disabled={busy} onValuesChange={() => setDirty(true)}
      initialValues={editableFields(initial)}>
      <Row gutter={20}>
        <Col xs={24} lg={12}><Form.Item name="title" label="页面标题" rules={[{ required: true, whitespace: true, message: "请输入页面标题" }]}>
          <Input maxLength={200} showCount /></Form.Item></Col>
        <Col xs={24} lg={12}><Form.Item name="slug" label="页面 URL" extra={initial && slug !== initial.slug
          ? `改址后，原地址 /${initial.slug} 将跳转到新地址，不能用于其他页面。` : "填写一级路径，例如 about、my-projects。"}
          rules={[{ required: true, pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/, message: "请输入小写字母、数字及分隔用的短横线" }]}>
          <Input prefix={pageUrl("")} maxLength={120} /></Form.Item></Col>
      </Row>
      <Form.Item name="keywords" label="页面关键词" rules={[{ type: "array", defaultField: { type: "string", max: 64 }, message: "每个关键词最多 64 字" }]}>
        <Select mode="tags" maxCount={20} tokenSeparators={[",", "，"]} placeholder="输入后按回车，最多 20 个" />
      </Form.Item>
      <Form.Item name="description" label="页面简述"><Input.TextArea showCount maxLength={500} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      <Space size="large" wrap>
        <Form.Item name="status" label="页面状态"><Radio.Group options={[{ label: "公开", value: "public" }, { label: "隐藏", value: "hidden" }]} /></Form.Item>
        <Form.Item name="show_title" label="自动显示页面标题" valuePropName="checked"><Switch /></Form.Item>
      </Space>
    </Form>
    <section className={`page-editor${full ? " page-editor-full" : ""}`} aria-label="详细内容">
      <Space wrap>
        <Typography.Text strong>详细内容</Typography.Text>
        <Segmented value={mode} onChange={setMode} options={[{ label: "HTML 源码", value: "source" }, { label: "实时预览", value: "preview" }, { label: "分屏", value: "split" }]} />
        {mode !== "preview" && <>
          <Button icon={<FileImageOutlined />} disabled={busy} onClick={() => setImageOpen(true)}>插入图片</Button>
          <Button loading={formatting} disabled={busy} onClick={() => void format()}>格式化</Button>
        </>}
        {mode !== "source" && <Switch checked={mobile} onChange={setMobile} checkedChildren="手机" unCheckedChildren="桌面" aria-label="手机预览" />}
        <Button icon={full ? <FullscreenExitOutlined /> : <FullscreenOutlined />} onClick={() => setFull(!full)}>{full ? "退出全屏" : "全屏编辑"}</Button>
      </Space>
      <Typography.Text type={source.length > 200000 ? "danger" : "secondary"}>
        {source.length} / 200000 支持 HTML 正文、行内样式和局部 style 样式表。图片请用“插入图片”，不支持外部图片、脚本和 iframe。按 Ctrl+F 查找与替换。
      </Typography.Text>
      <div className={`page-editor-layout page-editor-${mode}`}>
        <div ref={host} className="page-editor-code" hidden={mode === "preview"} />
        {mode !== "source" && <div className="page-editor-result">
          {!source.trim() || source.length > 200000 ? <Alert type="info" title="请先输入不超过 20 万字符的正文" />
            : delayed !== source || preview.isFetching ? <Typography.Text>正在生成预览…</Typography.Text>
            : preview.isError ? <Alert type="error" title={errorMessage(preview.error)} action={<Button onClick={() => void preview.refetch()}>重试</Button>} />
            : <>
              {!showTitle && !preview.data?.headings && <Alert type="info" title="建议在正文中添加一个 h1 主标题，或打开自动显示页面标题。" />}
              <iframe title="单页面预览" sandbox="" referrerPolicy="no-referrer" srcDoc={documentHtml} style={{ maxWidth: mobile ? 390 : "100%" }} />
            </>}
        </div>}
      </div>
    </section>
    {imageOpen && <PageImageModal canBrowse={canAccess(admin, "assets:read")} close={() => setImageOpen(false)} insert={insert} />}
  </PageFrame>;
}
