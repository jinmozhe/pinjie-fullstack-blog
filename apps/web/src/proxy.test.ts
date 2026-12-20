import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { pageLocation, taxonomyLocation } from "@/lib/public-client";
import { proxy } from "./proxy";

vi.mock("@/lib/public-client", () => ({ pageLocation: vi.fn(), taxonomyLocation:vi.fn() }));

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

it("rewrites sitemap files internally and preserves pagination on renamed topics", async () => {
  vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
  const shard = await proxy(new NextRequest("https://blog.example/sitemap-tags-3.xml"));
  expect(shard.headers.get("x-middleware-rewrite")).toBe("https://blog.example/sitemaps/tags/3");
  const oldShard = await proxy(new NextRequest("https://blog.example/sitemaps/tags/3"));
  expect(oldShard.status).toBe(301);
  expect(oldShard.headers.get("location")).toBe("https://blog.example/sitemap-tags-3.xml");
  vi.mocked(taxonomyLocation).mockResolvedValue("new-name");
  const result = await proxy(new NextRequest("https://blog.example/categories/tags?page=2"));
  expect(result.status).toBe(301);
  expect(result.headers.get("location")).toBe("https://blog.example/categories/new-name?page=2");
  expect(pageLocation).not.toHaveBeenCalled();
});

it("redirects an old page address directly to its current public address", async () => {
  vi.stubEnv("WEB_PUBLIC_ORIGIN", "https://blog.example");
  vi.mocked(pageLocation).mockResolvedValue("profile");
  const response = await proxy(new NextRequest("https://blog.example/about?from=post"));
  expect(response.status).toBe(301);
  expect(response.headers.get("location")).toBe("https://blog.example/profile?from=post");
  expect(response.headers.get("cache-control")).toBe("no-store");
});

it("leaves built-in routes alone and never redirects an unavailable page", async () => {
  await proxy(new NextRequest("https://blog.example/tags"));
  expect(pageLocation).not.toHaveBeenCalled();
  vi.mocked(pageLocation).mockResolvedValue(null);
  const response = await proxy(new NextRequest("https://blog.example/about"));
  expect(response.headers.has("location")).toBe(false);
  vi.mocked(pageLocation).mockRejectedValue(new Error("offline"));
  expect((await proxy(new NextRequest("https://blog.example/about"))).status).toBe(503);
});
