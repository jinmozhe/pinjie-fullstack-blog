import type { SiteProfileRead } from "@pinjie/api-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { posts, site } = vi.hoisted(() => ({
  posts: vi.fn(),
  site: vi.fn(async (): Promise<Pick<SiteProfileRead, "title" | "description" | "author">> => ({
    title: "博客",
    description: "阅读",
    author: null,
  })),
}));
vi.mock("@/features/blog", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getBlogSite: site,
  getPublicPosts: posts,
}));

describe("RSS pagination", () => {
  afterEach(() => {
    posts.mockReset();
    site.mockReset();
    vi.unstubAllEnvs();
  });

  it("keeps original publication, public byline, taxonomy, plain summary and absolute media URLs", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    site.mockResolvedValueOnce({
      title: "博客",
      description: "阅读",
      author: { name: "近墨者 & Co.", bio: "", expertise: "", use_site_logo: false },
    });
    posts.mockResolvedValue({
      items: [{
        slug: "post",
        title: "A & B <C>",
        summary: "正文 & <b>示例</b>\u0001",
        category: { name: "工程" },
        tags: [{ name: "工程" }, { name: "A & B" }],
        published_at: "2026-12-17T00:00:00Z",
        updated_at: "2026-12-19T09:00:00+08:00",
        cover_url: "/static/uploads/article/c.webp",
        cover_thumb_url: "/static/uploads/article/t.webp",
      }],
      total_pages: 1,
    });
    const response = await GET(new Request("https://blog.example/rss.xml"));
    const doc = new window.DOMParser().parseFromString(await response.text(), "application/xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.querySelector("item title")?.textContent).toBe("A & B <C>");
    expect(doc.querySelector("guid")?.textContent).toBe("https://blog.example/posts/post");
    expect(doc.querySelector("pubDate")?.textContent).toBe("Thu, 17 Dec 2026 00:00:00 GMT");
    expect(doc.getElementsByTagName("atom:updated")[0]?.textContent).toBe("2026-12-19T01:00:00.000Z");
    expect(doc.getElementsByTagName("dc:creator")[0]?.textContent).toBe("近墨者 & Co.");
    expect(Array.from(doc.querySelectorAll("category"), (node) => node.textContent)).toEqual(["工程", "A & B"]);
    expect(doc.querySelector("item description")?.textContent).toBe("正文 &amp; &lt;b&gt;示例&lt;/b&gt;");
    expect(doc.getElementsByTagName("media:content")[0]?.getAttribute("url")).toBe("https://blog.example/static/uploads/article/c.webp");
    expect(doc.getElementsByTagName("media:thumbnail")[0]?.getAttribute("url")).toBe("https://blog.example/static/uploads/article/t.webp");
  });

  it("omits absent optional values and reports dependency failures", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    posts.mockResolvedValueOnce({
      items: [{
        title: "标题", slug: "post", summary: "摘要", tags: [], category: null, cover_url: null,
        published_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
      }],
      total_pages: 1,
    });
    const request = new Request("https://blog.example/rss.xml");
    const xml = await (await GET(request)).text();
    expect(xml).toContain("<description>摘要</description>");
    expect(xml).not.toMatch(/<dc:creator|<media:|<category/);
    posts.mockRejectedValueOnce(new Error("unavailable"));
    expect((await GET(request)).status).toBe(503);
  });

  it("retains a bounded feed and links to older articles", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    posts.mockResolvedValue({ items: [], total_pages: 2 });
    const first = await GET(new Request("https://blog.example/rss.xml"));
    expect(await first.text()).toContain('href="https://blog.example/rss.xml?page=2" rel="next"');
    const second = await GET(new Request("https://blog.example/rss.xml?page=2"));
    expect(posts).toHaveBeenLastCalledWith({ page: 2, page_size: 20 });
    const content = await second.text();
    expect(content).toContain('href="https://blog.example/rss.xml" rel="prev"');
    expect(content).not.toContain('rel="next"');
    expect(second.headers.get("cache-control")).toBe("no-store");
    expect((await GET(new Request("https://blog.example/rss.xml?page=3"))).status).toBe(404);
  });

  it("rejects duplicate page numbers before reading posts", async () => {
    expect((await GET(new Request("https://blog.example/rss.xml?page=1&page=2"))).status).toBe(404);
    expect(posts).not.toHaveBeenCalled();
  });
});
