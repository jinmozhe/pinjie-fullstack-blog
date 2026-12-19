import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { posts } = vi.hoisted(() => ({ posts: vi.fn() }));
vi.mock("@/features/blog", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getBlogSite: async () => ({ title: "博客", description: "阅读" }),
  getPublicPosts: posts,
}));

describe("RSS pagination", () => {
  afterEach(() => {
    posts.mockReset();
    vi.unstubAllEnvs();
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
