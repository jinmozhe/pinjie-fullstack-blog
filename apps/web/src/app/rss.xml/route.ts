import { getBlogSite, getPublicPosts } from "@/features/blog";
import { publicOrigin } from "@/lib/public-origin";

export const dynamic = "force-dynamic";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function GET() {
  try {
    const [site, data] = await Promise.all([
      getBlogSite(),
      getPublicPosts({ page: 1, page_size: 20 }),
    ]);
    const origin = publicOrigin().origin;
    const feedUrl = `${origin}/rss.xml`;
    const itemsXml = data.items
      .map((post) => {
        const link = `${origin}/posts/${post.slug}`;
        const pubDate = new Date(post.published_at).toUTCString();
        const description = post.summary ?? "";
        return [
          "    <item>",
          `      <title>${escapeXml(post.title)}</title>`,
          `      <link>${escapeXml(link)}</link>`,
          `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
          `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
          `      <description>${escapeXml(description)}</description>`,
          "    </item>",
        ].join("\n");
      })
      .join("\n");

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
      "  <channel>",
      `    <title>${escapeXml(site.title)}</title>`,
      `    <link>${escapeXml(origin)}</link>`,
      `    <description>${escapeXml(site.description)}</description>`,
      "    <language>zh-CN</language>",
      `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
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
