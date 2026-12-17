import type { AdminRead, PostCreate, PostSummary, PostTypeUpdate, TagFeaturedUpdate, TaxonomyCreate, TaxonomyImpact, TaxonomyRead, TaxonomySortUpdate } from "@pinjie/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { AdminContext } from "@/features/auth";
import { server } from "@/test/setup";

import PostEditorPage from "./PostEditorPage";
import PostsPage from "./PostsPage";
import { TaxonomyPage } from "./TaxonomyPage";
import { formatBlogTime } from "./time";

const { push, block } = vi.hoisted(() => ({ push: vi.fn(), block: vi.fn(() => vi.fn()) }));
vi.mock("@umijs/max", () => ({ history: { push, block }, useParams: () => ({}) }));
const base = "http://127.0.0.1:3101/api/v1/admin/blog";
const principal: AdminRead = { id: "01900000-0000-7000-8000-000000000001", username: "blog-admin", display_name: "管理员", is_active: true, is_superuser: true, roles: [], permissions: [], created_at: "2026-09-09T00:00:00Z", updated_at: "2026-09-09T00:00:00Z" };
const category: TaxonomyRead = { id: "01900000-0000-7000-8000-000000000002", name: "日常", slug: "daily", revision: 1, created_at: "2026-09-09T00:00:00Z", updated_at: "2026-09-09T00:00:00Z" };
const envelope = <T,>(data: T) => HttpResponse.json({ code: "OK", message: "成功", request_id: "blog-test", data });

function mount(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<ConfigProvider locale={zhCN}><QueryClientProvider client={client}><AdminContext.Provider value={principal}>{children}</AdminContext.Provider></QueryClientProvider></ConfigProvider>);
}

function emptyTaxonomy() {
  server.use(http.get(`${base}/categories`, () => envelope({ items: [], page: 1, page_size: 100, total: 0, total_pages: 0 })), http.get(`${base}/tags`, () => envelope({ items: [], page: 1, page_size: 100, total: 0, total_pages: 0 })));
}

describe("博客写作", () => {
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
    fireEvent.click(within(dialog).getByRole("button", { name: /取消/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(deletes).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /删除/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /确定/ }));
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
    fireEvent.click(within(dialog).getByRole("button", { name: /保存/ }));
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
    fireEvent.click(within(dialog).getByRole("button", { name: /保存/ }));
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
  });
});
