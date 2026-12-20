import { NextResponse, type NextRequest } from "next/server";
import { pageLocation, taxonomyLocation } from "@/lib/public-client";
import { publicOrigin } from "@/lib/public-origin";

// 在开始输出 HTML 前处理历史网址，以便真正返回 HTTP 301。
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const shard = /^\/sitemap-(posts|categories|tags|pages)-([1-9]\d{0,6})\.xml$/.exec(path);
  if (shard) {
    const internal = request.nextUrl.clone();
    internal.pathname = `/sitemaps/${shard[1]}/${shard[2]}`;
    return NextResponse.rewrite(internal);
  }
  const oldShard = /^\/sitemaps\/(posts|categories|tags|pages)\/([1-9]\d{0,6})$/.exec(path);
  if (oldShard) {
    return NextResponse.redirect(new URL(`/sitemap-${oldShard[1]}-${oldShard[2]}.xml`, publicOrigin()), 301);
  }
  const [, kind, value] = /^\/(tags|categories|series)\/([^/]+)$/.exec(path) ?? [];
  const slug = value ?? path.slice(1);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120 ||
      (!kind && ["posts","categories","tags","archives","series","search","api","static","login","register","account","sitemaps"].includes(slug))) {
    return NextResponse.next();
  }
  try {
    const current = kind === "categories" || kind === "tags" || kind === "series"
      ? await taxonomyLocation(kind, slug)
      : await pageLocation(slug);
    if (current && current !== slug) {
      const target = new URL(kind ? `/${kind}/${current}` : `/${current}`, publicOrigin());
      target.search = request.nextUrl.search;
      return NextResponse.redirect(target, { status: 301, headers: { "Cache-Control": "no-store" } });
    }
    const response = NextResponse.next();
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    return new NextResponse("页面服务暂时不可用", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export const config = { matcher: ["/:slug", "/sitemaps/:kind/:page", "/tags/:slug", "/categories/:slug", "/series/:slug"] };
