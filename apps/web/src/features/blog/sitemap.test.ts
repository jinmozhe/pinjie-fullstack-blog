import { afterEach, describe, expect, it, vi } from "vitest";

import { sitemapPageResponse } from "./sitemap";

const { posts, taxonomy } = vi.hoisted(() => ({ posts: vi.fn(), taxonomy: vi.fn() }));
vi.mock("./data", () => ({ getPublicPosts: posts, getTaxonomyPage: taxonomy }));

describe("公开站点地图", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("uses the article update timestamp only for article URLs", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    posts.mockResolvedValue({
      items: [{ slug: "entry", published_at: "2026-10-01T00:00:00Z", updated_at: "2026-12-19T08:00:00+08:00" }],
      total_pages: 1,
    });
    const response = await sitemapPageResponse("posts", "1");
    const xml = await response.text();
    expect(xml).toContain("<loc>https://blog.example/posts/entry</loc><lastmod>2026-12-19T00:00:00.000Z</lastmod>");
    expect(xml.match(/<lastmod>/g)).toHaveLength(1);
    expect(xml).toContain("<loc>https://blog.example/about</loc>");
    taxonomy.mockResolvedValue({ items: [{ slug: "topic" }], total_pages: 1 });
    for (const kind of ["tags", "categories"]) {
      const page = await (await sitemapPageResponse(kind, "1")).text();
      expect(page).toContain(`<loc>https://blog.example/${kind}/topic</loc>`);
      expect(page).not.toContain("lastmod");
    }
  });

  it("does not publish a misleading article sitemap when a timestamp is missing", async () => {
    vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
    posts.mockResolvedValue({ items: [{ slug: "entry" }], total_pages: 1 });
    expect((await sitemapPageResponse("posts", "1")).status).toBe(503);
  });
});
