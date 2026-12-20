import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { pageLocation } from "@/lib/public-client";
import { proxy } from "./proxy";

vi.mock("@/lib/public-client", () => ({ pageLocation: vi.fn() }));

afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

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
