import { publicOrigin } from "@/lib/public-origin";
import { getPageDirectory, getPublicPosts, getTaxonomyPage } from "./data";

const xmlHeaders = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
function xml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function failure() {
  return new Response("站点地图暂时不可用", {
    status: 503,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export async function sitemapIndexResponse() {
  try {
    const origin = publicOrigin();
    const [posts, categories, tags, pages] = await Promise.all([
      getPublicPosts({ page: 1, page_size: 100 }),
      getTaxonomyPage("categories", 1),
      getTaxonomyPage("tags", 1),
      getPageDirectory(1),
    ]);
    const groups = [
      { kind: "posts", pages: Math.max(1, posts.total_pages) },
      { kind: "categories", pages: categories.total_pages },
      { kind: "tags", pages: tags.total_pages },
      { kind: "pages", pages: pages.total_pages },
    ];
    if (groups.reduce((sum, group) => sum + group.pages, 0) > 50000)
      throw new Error("站点地图索引超出协议上限");
    const entries = groups.flatMap(({ kind, pages }) =>
      Array.from(
        { length: pages },
        (_, i) =>
          `<sitemap><loc>${xml(new URL(`/sitemap-${kind}-${i + 1}.xml`, origin).href)}</loc></sitemap>`,
      ),
    );
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.join("")}</sitemapindex>`,
      { headers: xmlHeaders },
    );
  } catch {
    return failure();
  }
}

export async function sitemapPageResponse(kind: string, rawPage: string) {
  if (
    !["posts", "categories", "tags", "pages"].includes(kind) ||
    !/^[1-9]\d{0,6}$/.test(rawPage) ||
    Number(rawPage) > 1000000
  )
    return new Response("站点地图不存在", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  try {
    const origin = publicOrigin();
    const page = Number(rawPage);
    const rows =
      kind === "posts"
        ? await getPublicPosts({ page, page_size: 100 })
        : kind === "pages" ? await getPageDirectory(page)
        : await getTaxonomyPage(
            kind === "categories" ? "categories" : "tags",
            page,
          );
    if (page > (kind === "posts" ? Math.max(1, rows.total_pages) : rows.total_pages))
      return new Response("站点地图不存在", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      });
    const entries = rows.items.flatMap((item) => {
      if ("indexable" in item && !item.indexable) return [];
      if ("post_count" in item && (!item.post_count || item.seo?.index_mode === "noindex")) return [];
      const loc = xml(new URL(kind === "pages" ? `/${item.slug}` : `/${kind}/${item.slug}`, origin).href);
      if (kind === "tags" && "seo" in item && item.seo?.series) {
        const series = xml(new URL(`/series/${item.slug}`, origin).href);
        return [`<url><loc>${loc}</loc></url>`, `<url><loc>${series}</loc></url>`];
      }
      if (kind !== "posts" && kind !== "pages") return `<url><loc>${loc}</loc></url>`;
      if (!("updated_at" in item) || !item.updated_at)
        throw new Error("公开内容缺少更新时间");
      const lastmod = new Date(item.updated_at).toISOString();
      const image = "cover_url" in item && typeof item.cover_url === "string" && item.cover_url
        ? `<image:image><image:loc>${xml(new URL(item.cover_url, origin).href)}</image:loc></image:image>` : "";
      return `<url><loc>${loc}</loc><lastmod>${lastmod}</lastmod>${image}</url>`;
    });
    if (kind === "posts" && page === 1) {
      entries.unshift(
        `<url><loc>${xml(origin.href)}</loc></url>`,
        ...(rows.total_pages ? ["/archives", "/tags"].map(path => `<url><loc>${xml(new URL(path, origin).href)}</loc></url>`) : []),
      );
    }
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${entries.join("")}</urlset>`,
      { headers: xmlHeaders },
    );
  } catch {
    return failure();
  }
}
