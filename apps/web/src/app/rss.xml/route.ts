import { getBlogSite, getPublicPosts, listUrl, pageNumber } from "@/features/blog";
import { publicOrigin } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

function escapeXml(value: string): string {
  return value
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function missingPage() {
  return new Response("订阅页不存在", { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const pages = new URL(request.url).searchParams.getAll("page");
  const page = pageNumber(pages.length > 1 ? pages : pages[0]);
  if (!page) return missingPage();
  try {
    const [site, data] = await Promise.all([
      getBlogSite(),
      getPublicPosts({ page, page_size: 20 }),
    ]);
    if (page > 1 && page > data.total_pages) return missingPage();
    const origin = publicOrigin().origin;
    const feedLink = (rel: "self" | "next" | "prev", target: number) =>
      `    <atom:link href="${escapeXml(origin + listUrl("/rss.xml", target))}" rel="${rel}" type="application/rss+xml" />`;
    const itemsXml = data.items
      .map((post) => {
        const link = `${origin}/posts/${post.slug}`;
        const pubDate = new Date(post.published_at).toUTCString();
        const categories = new Set([
          ...(post.category ? [post.category.name] : []),
          ...post.tags.map((tag) => tag.name),
        ]);
        // RSS 阅读器可将 description 当作 HTML，再用 XML 转义保护外层文档。
        const description = escapeXml(post.summary);
        return [
          "    <item>",
          `      <title>${escapeXml(post.title)}</title>`,
          `      <link>${escapeXml(link)}</link>`,
          `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
          `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
          `      <atom:updated>${new Date(post.updated_at).toISOString()}</atom:updated>`,
          ...(site.author
            ? [`      <dc:creator>${escapeXml(site.author.name)}</dc:creator>`]
            : []),
          ...Array.from(categories, (name) => `      <category>${escapeXml(name)}</category>`),
          `      <description>${escapeXml(description)}</description>`,
          ...(post.cover_url
            ? [`      <media:content url="${escapeXml(new URL(post.cover_url, origin).href)}" medium="image" />`]
            : []),
          ...(post.cover_thumb_url
            ? [`      <media:thumbnail url="${escapeXml(new URL(post.cover_thumb_url, origin).href)}" />`]
            : []),
          "    </item>",
        ].join("\n");
      })
      .join("\n");

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">',
      "  <channel>",
      `    <title>${escapeXml(site.title)}</title>`,
      `    <link>${escapeXml(origin)}</link>`,
      `    <description>${escapeXml(site.description)}</description>`,
      "    <language>zh-CN</language>",
      feedLink("self", page),
      ...(page > 1 ? [feedLink("prev", page - 1)] : []),
      ...(page < data.total_pages ? [feedLink("next", page + 1)] : []),
      itemsXml,
      "  </channel>",
      "</rss>",
    ].join("\n");

    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/rss+xml; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("RSS 服务暂时不可用", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
}
