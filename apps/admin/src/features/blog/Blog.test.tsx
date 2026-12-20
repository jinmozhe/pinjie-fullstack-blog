import type { AdminRead, BlogCoverAiOptionsRead, CoverGenerateInput, PostCreate, PostSummary, PostTypeUpdate, TagFeaturedUpdate, TaxonomyCreate, TaxonomyImpact, TaxonomyRead, TaxonomySortUpdate } from "@pinjie/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminContext } from "@/features/auth";
import { server } from "@/test/setup";

import CategoriesPage from "./CategoriesPage";
import { CoverGeneratorModal } from "./CoverGeneratorModal";
import PageEditorPage from "./PageEditorPage";
import PostEditorPage from "./PostEditorPage";
import PostsPage from "./PostsPage";
import PagesPage from "./PagesPage";
import TagsPage from "./TagsPage";
import { TaxonomyPage } from "./TaxonomyPage";
import { formatBlogTime } from "./time";
import { writingHints } from "./SearchFields";

const { push, block, params } = vi.hoisted(() => ({
  push: vi.fn(),
  block: vi.fn<(listener: (transition: { retry: () => void }) => void) => () => void>(() => vi.fn()),
  params: vi.fn<() => { postId?: string; pageId?: string }>(() => ({})),
}));
vi.mock("@umijs/max", () => ({ history: { push, block }, useParams: params }));
const base = "http://127.0.0.1:3101/api/v1/admin/blog";
const principal: AdminRead = { id: "01900000-0000-7000-8000-000000000001", username: "blog-admin", display_name: "管理员", is_active: true, is_superuser: true, roles: [], permissions: [], created_at: "2026-09-09T00:00:00Z", updated_at: "2026-09-09T00:00:00Z" };
const category: TaxonomyRead = { id: "01900000-0000-7000-8000-000000000002", name: "日常", slug: "daily", revision: 1, created_at: "2026-09-09T00:00:00Z", updated_at: "2026-09-09T00:00:00Z" };
const envelope = <T,>(data: T) => HttpResponse.json({ code: "OK", message: "成功", request_id: "blog-test", data });

function mount(children: ReactNode, current = principal) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<ConfigProvider locale={zhCN}><QueryClientProvider client={client}><AdminContext.Provider value={current}>{children}</AdminContext.Provider></QueryClientProvider></ConfigProvider>);
}

function emptyTaxonomy() {
  server.use(http.get(`${base}/categories`, () => envelope({ items: [], page: 1, page_size: 100, total: 0, total_pages: 0 })), http.get(`${base}/tags`, () => envelope({ items: [], page: 1, page_size: 100, total: 0, total_pages: 0 })));
}

const pendingKey = `blog.cover.pending.${principal.id}`;
afterEach(() => {
  window.sessionStorage.removeItem(pendingKey);
  params.mockReset();
  push.mockClear();
  block.mockClear();
  vi.restoreAllMocks();
});

describe("单页面管理", () => {
  it("编辑时只提交页面内容和打开时的修订号", async () => {
    params.mockReturnValue({ pageId: category.id });
    const content = {
      title: "关于", slug: "about", status: "public", keywords: ["随笔"], description: "介绍",
      show_title: false, html_content: "<h1>个人介绍</h1>",
    };
    const page = { ...content, id: category.id, revision: 3, deleted_at: null, created_at: principal.created_at, updated_at: principal.updated_at };
    const writes: unknown[] = [];
    server.use(
      http.get(`${base}/pages/${page.id}`, () => envelope(page)),
      http.put(`${base}/pages/${page.id}`, async ({ request }) => {
        writes.push(await request.json());
        return envelope({ ...page, slug: "intro", revision: 4 });
      }),
    );
    mount(<PageEditorPage />);
    fireEvent.change(await screen.findByDisplayValue("about"), { target: { value: "intro" } });
    expect(screen.getByText(/原地址 \/about 将跳转到新地址/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /保\s*存/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/blog/pages"));
    expect(writes).toEqual([{ ...content, slug: "intro", revision: 3 }]);
  });

  it("只读权限可以访问公开页面，不能新建、修改或回收", async () => {
    server.use(http.get(`${base}/pages`, () => envelope({
      items: [{ id: category.id, title: "关于", slug: "intro", status: "public", revision: 1, created_at: principal.created_at, updated_at: principal.updated_at, deleted_at: null }],
      page: 1, page_size: 20, total: 1, total_pages: 1,
    })));
    mount(<PagesPage />, { ...principal, is_superuser: false, permissions: ["pages:read"] });
    expect(await screen.findByText("关于")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /访问/ })).toHaveAttribute("href", "http://127.0.0.1:3000/intro");
    expect(screen.queryByRole("button", { name: /新建单页面|编辑|删除/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});

describe("封面生成确认", () => {
  const article = { title: " 测试文章 ", summary: "摘要", markdown: "正文", categoryId: category.id };
  const options: BlogCoverAiOptionsRead = {
    enabled: true, configured: true, image_model: "image-demo", image_size: "1504x640",
    image_quality: "auto", crop_to_cover_ratio: true, content_max_chars: 600,
    style_preset: "minimal_geometric", custom_style_prompt: "", prompt_template: "{{style}} {{title}}",
    style_presets: [{ key: "minimal_geometric", label: "几何", description: "简洁", prompt: "几何图案" }],
  };
  const asset = { id: category.id, url: "/static/cover.webp", file_size: 4096, thumb_file_size: 512 };
  const result = { asset, model: options.image_model, size: options.image_size, cropped: false };

  it("生成超时后禁止重发，重新打开仅核对原操作并找回封面", async () => {
    const requests: CoverGenerateInput[] = [];
    const checks: string[] = [];
    server.use(
      http.get(`${base}/cover/ai-options`, () => envelope(options)),
      http.post(`${base}/cover/generate`, async ({ request }) => {
        requests.push(await request.json() as CoverGenerateInput);
        return HttpResponse.json({ code: "AI_UPSTREAM_TIMEOUT", message: "等待超时" }, { status: 504 });
      }),
      http.get(`${base}/cover/generations/:id`, ({ params }) => {
        checks.push(String(params.id));
        return envelope({ ...result, operation_id: params.id, state: checks.length === 1 ? "pending" : "succeeded" });
      }),
    );
    const apply = vi.fn();
    const cancel = vi.fn();
    const modal = <CoverGeneratorModal open article={article} onApply={apply} onCancel={cancel} />;
    const first = mount(modal);
    const start = await screen.findByRole("button", { name: /开始生成封面/ });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.change(screen.getByPlaceholderText(/画面中央/), { target: { value: " 蓝色 " } });
    fireEvent.click(start);
    fireEvent.click(start);
    await screen.findByRole("button", { name: /核对生成结果/ });
    const operation = window.sessionStorage.getItem(pendingKey);
    expect(operation).toMatch(/^[0-9a-f-]{36}$/);
    expect(requests).toEqual([expect.objectContaining({ operation_id: operation, title: "测试文章", extra_instruction: "蓝色" })]);
    expect(start).toBeDisabled();
    first.unmount();
    mount(modal);
    fireEvent.click(await screen.findByRole("button", { name: /核对生成结果/ }));
    await screen.findByText(/仍在处理中/);
    expect(screen.queryByText(/结束核对/)).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(pendingKey)).toBe(operation);
    fireEvent.click(screen.getByRole("button", { name: /核对生成结果/ }));
    fireEvent.click(await screen.findByRole("button", { name: /采用为封面/ }));
    expect(apply).toHaveBeenCalledWith(asset);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
    expect(checks).toEqual([operation, operation]);
    expect(window.sessionStorage.getItem(pendingKey)).toBeNull();
  });

  it("结果未知需人工结束核对，再次生成使用新的操作号", async () => {
    const old = principal.id;
    window.sessionStorage.setItem(pendingKey, old);
    const ids: string[] = [];
    server.use(
      http.get(`${base}/cover/ai-options`, () => envelope({ ...options, style_preset: "custom" })),
      http.get(`${base}/cover/generations/${old}`, () => envelope({ operation_id: old, state: "unknown", asset: null })),
      http.post(`${base}/cover/generate`, async ({ request }) => {
        const input = await request.json() as CoverGenerateInput;
        if (!input.operation_id) throw new Error("生成请求缺少操作编号");
        ids.push(input.operation_id);
        return envelope({ ...result, operation_id: input.operation_id, cropped: true });
      }),
    );
    mount(<CoverGeneratorModal open article={article} onApply={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /核对生成结果/ }));
    await screen.findByText(/结果未确认/);
    expect(window.sessionStorage.getItem(pendingKey)).toBe(old);
    expect(ids).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /结束核对/ }));
    fireEvent.click(screen.getByRole("button", { name: /开始生成封面/ }));
    expect(await screen.findByAltText("AI 生成的文章封面预览")).toHaveAttribute("src", asset.url);
    expect(ids).toHaveLength(1);
    expect(ids[0]).not.toBe(old);
    expect(window.sessionStorage.getItem(pendingKey)).toBeNull();
  });

  it("未配置时只允许有权限的管理员进入设置", async () => {
    server.use(http.get(`${base}/cover/ai-options`, () => envelope({ ...options, enabled: false, configured: false })));
    const modal = <CoverGeneratorModal open article={{ ...article, title: "" }} onApply={vi.fn()} onCancel={vi.fn()} />;
    const limited = mount(modal, { ...principal, is_superuser: false });
    await screen.findByText("AI 封面生成尚未开启");
    expect(screen.queryByRole("button", { name: /前往设置/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /开始生成封面/ })).toBeDisabled();
    limited.unmount();
    mount(modal);
    fireEvent.click(await screen.findByRole("button", { name: /前往设置/ }));
    expect(push).toHaveBeenCalledWith("/settings");
  });

  it("核对失败时保留原编号，服务端明确返回未找到后才允许结束", async () => {
    const operation = principal.id;
    window.sessionStorage.setItem(pendingKey, operation);
    let attempts = 0;
    server.use(
      http.get(`${base}/cover/ai-options`, () => envelope({ ...options, configured: false })),
      http.get(`${base}/cover/generations/${operation}`, () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json({ code: "SERVICE_UNAVAILABLE", message: "查询服务不可用" }, { status: 503 })
          : HttpResponse.json({ code: "NOT_FOUND", message: "操作不存在" }, { status: 404 });
      }),
    );
    mount(<CoverGeneratorModal open article={article} onApply={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText("AI 接口配置不完整");
    const check = await screen.findByRole("button", { name: /核对生成结果/ });
    fireEvent.click(check);
    await screen.findByText(/查询服务不可用/);
    expect(window.sessionStorage.getItem(pendingKey)).toBe(operation);
    expect(screen.queryByText(/结束核对/)).not.toBeInTheDocument();
    fireEvent.click(check);
    await screen.findByText(/操作不存在/);
    fireEvent.click(await screen.findByRole("button", { name: /结束核对/ }));
    expect(window.sessionStorage.getItem(pendingKey)).toBeNull();
    expect(attempts).toBe(2);
  });
});

describe("博客写作", () => {
  it("只读分类与标签路由展示配色和推荐状态，禁止编辑和删除", async () => {
    const reader = { ...principal, is_superuser: false, permissions: ["categories:read", "tags:read"] };
    const tag = { ...category, is_featured: true };
    const other = { ...category, id: principal.id, name: "笔记", slug: "notes", is_featured: false, sort_order: 2 };
    server.use(
      http.get(`${base}/categories`, () => envelope({ items: [{ ...category, color_theme: "amber_ochre" }], page: 1, total: 1 })),
      http.get(`${base}/tags`, () => envelope({ items: [tag, other], page: 1, total: 2 })),
    );
    const categories = mount(<CategoriesPage />, reader);
    expect(await screen.findByText("琥珀棕")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /编辑|删除|新建分类/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("修改分类排序：日常")).not.toBeInTheDocument();
    categories.unmount();
    const tags = mount(<TagsPage />, reader);
    expect(await screen.findByText("笔记")).toBeInTheDocument();
    expect(screen.getByText("普通")).toBeInTheDocument();
    expect(screen.getByText("推荐")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /编辑|删除|新建标签/ })).not.toBeInTheDocument();
    tags.unmount();
    mount(<TagsPage />, { ...reader, permissions: ["categories:read"] });
    expect(screen.getByText("没有查看权限")).toBeInTheDocument();
    expect(screen.queryByText("笔记")).not.toBeInTheDocument();
  });

  it("分类排序未变或清空时不提交，版本冲突后恢复原值", async () => {
    const requests: unknown[] = [];
    server.use(
      http.get(`${base}/categories`, () => envelope({ items: [{ ...category, sort_order: 2 }], page: 1, total: 1 })),
      http.patch(`${base}/categories/${category.id}/sort`, async ({ request }) => {
        requests.push(await request.json());
        return HttpResponse.json({ code: "CONFLICT", message: "排序已被修改" }, { status: 412 });
      }),
    );
    mount(<CategoriesPage />);
    const field = await screen.findByLabelText("修改分类排序：日常");
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    await waitFor(() => expect(field).toHaveValue("2"));
    expect(requests).toHaveLength(0);
    fireEvent.change(field, { target: { value: "7" } });
    fireEvent.keyDown(field, { key: "Enter", code: "Enter", keyCode: 13 });
    await screen.findByText("排序已被修改");
    expect(requests).toEqual([{ revision: 1, sort_order: 7 }]);
    expect(field).toHaveValue("2");
  });

  it("发布建议提示缺少内链、替代文字和标题跳级", () => {
    const hints = writingHints({
      title: "示例",
      slug: "sample",
      markdown: "### 示例\n\n![](/static/uploads/article/cover.webp)",
    });
    expect(hints.join(" ")).toMatch(/站内链接.*替代文字.*跳级/);
  });

  it("仅正文中的站内链接消除内链提示", () => {
    const post = { title: "示例", slug: "sample" };
    const sample = "```\n[示例](/posts/example)\n```\n\n[外站](//example.org)";
    expect(writingHints({ ...post, markdown: sample }).join(" ")).toContain("未发现站内链接");
    expect(writingHints({ ...post, markdown: `${sample}\n\n[前文](/posts/intro)` }).join(" ")).not.toContain("未发现站内链接");
  });

  it("取消移除分享图时保留草稿，确认后再恢复默认图片", async () => {
    const id = "01900000-0000-7000-8000-000000000003";
    const image = "/static/uploads/article/cover.webp";
    params.mockReturnValue({ postId: id });
    emptyTaxonomy();
    server.use(http.get(`${base}/posts/${id}`, () => envelope({
      id, title: "分享图片", summary: "", markdown: "正文", slug: "share", tags: [],
      status: "public", revision: 1, published_at: category.created_at, seo: { share_image: image },
    })));
    mount(<PostEditorPage />);
    fireEvent.click(await screen.findByText("SEO 与分享设置"));
    for (const action of [/^取\s*消$/, /^确\s*定$/]) {
      fireEvent.click(await screen.findByRole("button", { name: /移除分享图/ }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: action }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    }
    expect(screen.queryByRole("button", { name: /移除分享图/ })).not.toBeInTheDocument();
  });

  it("编辑已有文章时阻止未确认的离开，保留版本保存后返回列表", async () => {
    const id = "01900000-0000-7000-8000-000000000003";
    params.mockReturnValue({ postId: id });
    emptyTaxonomy();
    const initial = { id, title: "旧标题", summary: "", markdown: "内容", slug: "original", category, tags: [],
      seo: {takeaway:"已保存的结论",index_mode:"noindex",references:[{label:"资料",url:"https://example.org/"}]},
      status: "hidden", revision: 4, post_type: "pinned", published_at: category.created_at, cover_url: null };
    const writes: unknown[] = [];
    server.use(
      http.get(`${base}/posts/${id}`, () => envelope(initial)),
      http.put(`${base}/posts/${id}`, async ({ request }) => {
        writes.push(await request.json());
        return envelope({ ...initial, revision: 5 });
      }),
      http.post(`${base}/preview`, () => envelope({ html: "<p>正文预览内容</p>" })),
    );
    mount(<PostEditorPage />);
    fireEvent.change(await screen.findByDisplayValue("旧标题"), { target: { value: "新标题" } });
    expect(screen.getByLabelText("文章网址标识")).toBeDisabled();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const retry = vi.fn();
    const listener = block.mock.calls.at(-1)?.[0];
    expect(listener).toBeDefined();
    listener?.({ retry });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    expect(window.dispatchEvent(new globalThis.Event("beforeunload", { cancelable: true }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /加粗/ }));
    fireEvent.click(screen.getByRole("tab", { name: /预览/ }));
    await screen.findByText("正文预览内容");
    fireEvent.click(screen.getByRole("button", { name: /保存/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/blog/posts"));
    expect(writes).toEqual([expect.objectContaining({ revision: 4, title: "新标题", category_id: category.id, post_type: "pinned" })]);
    expect(writes[0]).not.toHaveProperty("slug");
    expect(writes[0]).toMatchObject({seo:initial.seo});
    listener?.({ retry });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
  it("发布失败保留所有输入，编辑输入不会自动保存", async () => {
    emptyTaxonomy();
    const submitted: PostCreate[] = [];
    server.use(http.post(`${base}/posts`, async ({ request }) => {
      submitted.push(await request.json() as PostCreate);
      return HttpResponse.json({ code: "BLOG_IDENTITY_CONFLICT", message: "网址标识已被占用" }, { status: 409 });
    }));
    mount(<PostEditorPage />);
    expect(screen.getByText("图片标准与使用说明")).toBeInTheDocument();
    expect(screen.getByText(/推荐 2\.35:1/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "我的文章" } });
    fireEvent.change(screen.getByLabelText("文章网址标识"), { target: { value: "my-post" } });
    fireEvent.change(screen.getByLabelText("正文"), { target: { value: "# 正文\n\n保留这段文字" } });
    expect(submitted).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /发布/ }));
    await waitFor(() => expect(submitted).toHaveLength(1));
    expect(await screen.findAllByText("网址标识已被占用")).not.toHaveLength(0);
    expect(screen.getByLabelText("正文")).toHaveValue("# 正文\n\n保留这段文字");
    expect(screen.getByLabelText("标题")).toHaveValue("我的文章");
  });

  it("分类删除预览和取消不删除，失败时保留原确认内容", async () => {
    let deletes = 0;
    const impact: TaxonomyImpact = { targets: [category], affected_posts: 3, confirmation: "a".repeat(64) };
    server.use(
      http.get(`${base}/categories`, () => envelope({ items: [category], page: 1, page_size: 20, total: 1, total_pages: 1 })),
      http.post(`${base}/categories/delete-impact`, () => envelope(impact)),
      http.post(`${base}/categories/delete-batch`, () => { deletes += 1; return HttpResponse.json({ code: "BLOG_DELETE_IMPACT_CHANGED", message: "受影响文章已变化，请重新确认" }, { status: 412 }); }),
    );
    mount(<TaxonomyPage kind="categories" />);
    await screen.findByText("日常");
    fireEvent.click(screen.getByRole("button", { name: /删除/ }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/影响 3 篇文章/)).toBeInTheDocument();
    expect(deletes).toBe(0);
    fireEvent.click(within(dialog).getByRole("button", { name: /^取\s*消$/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(deletes).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /删除/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^确\s*定$/ }));
    await screen.findByText("受影响文章已变化，请重新确认");
    expect(within(dialog).getByText(/影响 3 篇文章/)).toBeInTheDocument();
    expect(deletes).toBe(1);
  });

  it("时间显示固定为北京时间", () => {
    expect(formatBlogTime("2026-09-08T16:30:00Z")).toContain("2026年9月9日");
    expect(formatBlogTime("2026-09-08T16:30:00Z")).toContain("00:30");
  });

  it("写文章页点击自动生成可直接覆盖现有网址标识", async () => {
    emptyTaxonomy();
    server.use(
      http.post(`${base}/posts/slug-suggest`, async ({ request }) => {
        const body = await request.json() as { title: string };
        expect(body.title).toBe("FastAPI 异步实践");
        return envelope({ slug: "fastapi-yibu-shijian", deduplicated: false });
      }),
    );
    mount(<PostEditorPage />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "FastAPI 异步实践" } });
    fireEvent.change(screen.getByLabelText("文章网址标识"), { target: { value: "old-slug" } });
    fireEvent.click(screen.getByRole("button", { name: /自动生成/ }));
    await waitFor(() => expect(screen.getByLabelText("文章网址标识")).toHaveValue("fastapi-yibu-shijian"));
  });

  it("分类编辑弹窗自动生成网址标识时排除自身并覆盖现有值", async () => {
    let captured: { name?: string; exclude_id?: string | null } | null = null;
    server.use(
      http.get(`${base}/categories`, () => envelope({ items: [category], page: 1, page_size: 20, total: 1, total_pages: 1 })),
      http.post(`${base}/categories/slug-suggest`, async ({ request }) => {
        captured = await request.json() as { name?: string; exclude_id?: string | null };
        return envelope({ slug: "jishusuibi", deduplicated: false });
      }),
    );
    mount(<TaxonomyPage kind="categories" />);
    await screen.findByText("日常");
    fireEvent.click(screen.getByRole("button", { name: /编辑/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "技术随笔" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /自动生成/ }));
    await waitFor(() => expect(within(dialog).getByLabelText("网址标识")).toHaveValue("jishusuibi"));
    expect(captured).toEqual({ name: "技术随笔", exclude_id: category.id });
  });

  it("新建分类默认预选墨青蓝并支持选择预设配色主题保存", async () => {
    let createdPayload: TaxonomyCreate | null = null;
    server.use(
      http.get(`${base}/categories`, () => envelope({ items: [], page: 1, page_size: 20, total: 0, total_pages: 0 })),
      http.post(`${base}/categories`, async ({ request }) => {
        createdPayload = await request.json() as TaxonomyCreate;
        return envelope({ ...category, ...createdPayload });
      }),
    );
    mount(<TaxonomyPage kind="categories" />);
    fireEvent.click(await screen.findByRole("button", { name: /新建分类/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /墨青蓝/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "读书笔记" } });
    fireEvent.change(within(dialog).getByLabelText("网址标识"), { target: { value: "reading" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: /琥珀棕/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^保\s*存$/ }));
    await waitFor(() => expect(createdPayload).toEqual({ name: "读书笔记", slug: "reading", color_theme: "amber_ochre", sort_order: 0 }));
  });

  it("分类列表支持行内修改排序并提交 revision", async () => {
    let sortPayload: TaxonomySortUpdate | null = null;
    server.use(
      http.get(`${base}/categories`, () => envelope({ items: [{ ...category, sort_order: 2 }], page: 1, page_size: 20, total: 1, total_pages: 1 })),
      http.patch(`${base}/categories/${category.id}/sort`, async ({ request }) => {
        sortPayload = await request.json() as TaxonomySortUpdate;
        return envelope({ ...category, sort_order: sortPayload.sort_order, revision: 2 });
      }),
    );
    mount(<TaxonomyPage kind="categories" />);
    const input = await screen.findByLabelText("修改分类排序：日常");
    expect(input).toHaveValue("2");
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.blur(input);
    await waitFor(() => expect(sortPayload).toEqual({ revision: 1, sort_order: 10 }));
  });

  it("标签列表支持首页推荐筛选、行内切换推荐与新建提交排序推荐字段", async () => {
    const tagRow: TaxonomyRead = {
      id: "01900000-0000-7000-8000-000000000009",
      name: "FastAPI",
      slug: "fastapi",
      sort_order: 1,
      is_featured: false,
      revision: 1,
      created_at: "2026-09-09T00:00:00Z",
      updated_at: "2026-09-09T00:00:00Z",
    };
    let featuredPayload: TagFeaturedUpdate | null = null;
    let createdPayload: TaxonomyCreate | null = null;
    server.use(
      http.get(`${base}/tags`, () => envelope({ items: [tagRow], page: 1, page_size: 20, total: 1, total_pages: 1 })),
      http.patch(`${base}/tags/${tagRow.id}/featured`, async ({ request }) => {
        featuredPayload = await request.json() as TagFeaturedUpdate;
        return envelope({ ...tagRow, is_featured: featuredPayload.is_featured, revision: 2 });
      }),
      http.post(`${base}/tags`, async ({ request }) => {
        createdPayload = await request.json() as TaxonomyCreate;
        return envelope({ ...tagRow, ...createdPayload });
      }),
    );
    mount(<TaxonomyPage kind="tags" />);
    const toggle = await screen.findByRole("switch", { name: "设为推荐标签：FastAPI" });
    expect(screen.getByLabelText("首页推荐筛选")).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(featuredPayload).toEqual({ revision: 1, is_featured: true }));

    fireEvent.click(screen.getByRole("button", { name: /新建标签/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("名称"), { target: { value: "React" } });
    fireEvent.change(within(dialog).getByLabelText("网址标识"), { target: { value: "react" } });
    fireEvent.change(within(dialog).getByLabelText("排序值"), { target: { value: "-5" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "首页推荐" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^保\s*存$/ }));
    await waitFor(() => expect(createdPayload).toEqual({ name: "React", slug: "react", sort_order: -5, is_featured: true }));
  });

  it("文章列表支持按类型筛选并快捷切换文章类型", async () => {
    emptyTaxonomy();
    const post: PostSummary = {
      id: "01900000-0000-7000-8000-000000000003",
      title: "普通文章示例",
      slug: "normal-post-demo",
      summary: "摘要",
      status: "public",
      post_type: "normal",
      category: null,
      tags: [],
      cover_asset_id: null,
      cover_url: null,
      published_at: "2026-09-09T00:00:00Z",
      updated_at: "2026-09-09T00:00:00Z",
      deleted_at: null,
      revision: 1,
    };
    const queries: string[] = [];
    let typePayload: PostTypeUpdate | null = null;
    server.use(
      http.get(`${base}/posts`, ({ request }) => {
        queries.push(new globalThis.URL(request.url).searchParams.get("post_type") ?? "");
        return envelope({ items: [post], page: 1, page_size: 20, total: 1, total_pages: 1 });
      }),
      http.patch(`${base}/posts/${post.id}/type`, async ({ request }) => {
        typePayload = await request.json() as PostTypeUpdate;
        return envelope({ ...post, markdown: "# 正文", post_type: typePayload.post_type, revision: 2 });
      }),
    );
    mount(<PostsPage />);
    await screen.findByText("普通文章示例");
    expect(queries[0]).toBe("");
    expect(screen.getByLabelText("文章类型")).toBeInTheDocument();
    expect(screen.getByLabelText("修改文章类型：普通文章示例")).toBeInTheDocument();
    expect(typePayload).toBeNull();
    fireEvent.mouseDown(screen.getByLabelText("修改文章类型：普通文章示例"));
    fireEvent.click(await screen.findByText("置顶", { selector: ".ant-select-item-option-content" }));
    await waitFor(() => expect(typePayload).toEqual({ revision: 1, post_type: "pinned" }));
    fireEvent.mouseDown(screen.getByLabelText("文章类型"));
    const items = await screen.findAllByText("推荐", { selector: ".ant-select-item-option-content" });
    const option = items.at(-1);
    if (!option) throw new Error("缺少推荐筛选项");
    fireEvent.click(option);
    await waitFor(() => expect(queries).toContain("recommended"));
    fireEvent.click(screen.getByRole("button", { name: /重置筛选/ }));
    await waitFor(() => expect(queries.at(-1)).toBe(""));
  });

  it("隐藏、删除和恢复各自携带当前文章版本，取消删除不会发出请求", async () => {
    emptyTaxonomy();
    const id = "01900000-0000-7000-8000-000000000003";
    let row = { id, title: "生命周期", slug: "lifecycle", summary: "", status: "public", post_type: "normal",
      category, tags: [category], revision: 1, published_at: category.created_at, updated_at: category.updated_at };
    let deleted = false;
    const writes: unknown[] = [];
    server.use(
      http.get(`${base}/posts`, ({ request }) => {
        const visible = (new globalThis.URL(request.url).searchParams.get("deleted") === "true") === deleted;
        return envelope({ items: visible ? [row] : [], page: 1, page_size: 20, total: visible ? 1 : 0, total_pages: 1 });
      }),
      http.patch(`${base}/posts/${id}/status`, async ({ request }) => {
        writes.push(await request.json());
        row = { ...row, revision: 2, status: "hidden" };
        return envelope(row);
      }),
      ...["delete", "restore"].map((action) => http.post(`${base}/posts/${action}-batch`, async ({ request }) => {
        writes.push(await request.json());
        deleted = action === "delete";
        row = { ...row, revision: row.revision + 1 };
        return envelope({ affected: 1 });
      })),
    );
    mount(<PostsPage />);
    fireEvent.click(await screen.findByLabelText("隐藏文章：生命周期"));
    await screen.findByLabelText("公开文章：生命周期");
    expect(writes).toEqual([{ status: "hidden", revision: 1 }]);
    const remove = screen.getByRole("button", { name: /删除$/ });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(writes).toHaveLength(1);
    fireEvent.click(remove);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /确\s*定/ }));
    await waitFor(() => expect(screen.queryByText("生命周期")).not.toBeInTheDocument());
    expect(writes[1]).toEqual({ targets: [{ id, revision: 2 }] });
    fireEvent.click(screen.getByRole("tab", { name: "回收站" }));
    fireEvent.click(await screen.findByRole("button", { name: /恢复$/ }));
    await waitFor(() => expect(writes[2]).toEqual({ targets: [{ id, revision: 3 }] }));
    await waitFor(() => expect(screen.queryByText("生命周期")).not.toBeInTheDocument());
    expect(writes).toHaveLength(3);
  });

  it("没有文章读权限时不提供文章列表和写作入口", () => {
    const limited = { ...principal, is_superuser: false };
    const view = mount(<PostsPage />, limited);
    expect(screen.getByText("没有查看权限")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /写文章/ })).not.toBeInTheDocument();
    view.unmount();
    mount(<PostEditorPage />, limited);
    expect(screen.getByText("没有相应的文章查看或写入权限")).toBeInTheDocument();
  });
});
