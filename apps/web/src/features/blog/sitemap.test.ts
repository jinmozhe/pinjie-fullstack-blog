import { afterEach, describe, expect, it, vi } from "vitest";

import { indexingEnabled } from "@/lib/public-origin";
import { sitemapIndexResponse, sitemapPageResponse } from "./sitemap";

const { posts, taxonomy, pages } = vi.hoisted(() => ({ posts: vi.fn(), taxonomy: vi.fn(), pages: vi.fn() }));
vi.mock("./data", () => ({ getPublicPosts: posts, getTaxonomyPage: taxonomy, getPageDirectory: pages }));

describe("公开站点地图", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("仅在正式运行、HTTPS 和显式开关同时满足时允许收录", () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WEB_INDEXING", undefined);
    expect(indexingEnabled()).toBe(false);
    vi.stubEnv("WEB_INDEXING", "true");
    expect(indexingEnabled()).toBe(true);
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "http://blog.example");
    expect(indexingEnabled()).toBe(false);
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    vi.stubEnv("NODE_ENV", "development");
    expect(indexingEnabled()).toBe(false);
  });

  it("uses the article update timestamp only for article URLs", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    posts.mockResolvedValue({
      items: [{
        slug: "entry", published_at: "2026-10-01T00:00:00Z", updated_at: "2026-12-19T08:00:00+08:00",
        cover_url: "/static/uploads/article/cover.webp",
      }],
      total_pages: 1,
    });
    const response = await sitemapPageResponse("posts", "1");
    const xml = await response.text();
    expect(xml).toContain("<loc>https://blog.example/posts/entry</loc><lastmod>2026-12-19T00:00:00.000Z</lastmod>");
    expect(xml.match(/<lastmod>/g)).toHaveLength(1);
    expect(xml).toContain("<image:loc>https://blog.example/static/uploads/article/cover.webp</image:loc>");
    expect(xml).not.toContain("<loc>https://blog.example/about</loc>");
    pages.mockResolvedValue({ items: [{ slug: "new-about", updated_at: "2026-12-20T00:00:00Z" }], total_pages: 1 });
    const pageXml = await (await sitemapPageResponse("pages", "1")).text();
    expect(pageXml).toContain("<loc>https://blog.example/new-about</loc>");
    expect(pageXml).not.toContain("/pages/");
    taxonomy.mockResolvedValue({ items: [{ slug: "topic" }], total_pages: 1 });
    for (const kind of ["tags", "categories"]) {
      const page = await (await sitemapPageResponse(kind, "1")).text();
      expect(page).toContain(`<loc>https://blog.example/${kind}/topic</loc>`);
      expect(page).not.toContain("lastmod");
    }
  });

  it("uses root-level shards, omits excluded URLs and includes visible series", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN","https://blog.example");
    posts.mockResolvedValue({items:[{slug:"skip",indexable:false}],total_pages:1});
    pages.mockResolvedValue({items:[],total_pages:0});
    taxonomy.mockResolvedValue({items:[
      {slug:"empty",post_count:0}, {slug:"private-index",post_count:1,seo:{index_mode:"noindex"}},
      {slug:"course",post_count:2,seo:{series:true}},
    ],total_pages:1});
    expect(await (await sitemapIndexResponse()).text()).toContain("https://blog.example/sitemap-posts-1.xml");
    const articles = await (await sitemapPageResponse("posts","1")).text();
    expect(articles).not.toContain("/posts/skip");
    expect(articles).toContain("/archives");
    const tags = await (await sitemapPageResponse("tags","1")).text();
    expect(tags).toContain("/series/course");
    expect(tags).not.toMatch(/empty|private-index/);
  });

  it("does not publish a misleading article sitemap when a timestamp is missing", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    posts.mockResolvedValue({ items: [{ slug: "entry" }], total_pages: 1 });
    expect((await sitemapPageResponse("posts", "1")).status).toBe(503);
  });
});
