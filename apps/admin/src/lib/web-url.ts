/** 管理端访问公开站的统一入口。 */
export function resolveWebSiteUrl(): string {
  const configured = (process.env.VITE_WEB_URL ?? "").trim();
  if (/^https?:\/\//i.test(configured)) return configured;
  if (typeof window !== "undefined") {
    const { protocol, hostname } = window.location;
    if (hostname === "127.0.0.1" || hostname === "localhost") {
      return `${protocol}//${hostname}:3000/`;
    }
    if (hostname.startsWith("admin.")) {
      return `${protocol}//${hostname.slice("admin.".length)}/`;
    }
  }
  return "/";
}

export function pageUrl(slug: string) {
  const base = new globalThis.URL(resolveWebSiteUrl(), window.location.origin);
  return new globalThis.URL(`/${slug}`, base).href;
}
