import { NextResponse, type NextRequest } from "next/server";
import { pageLocation } from "@/lib/public-client";
import { publicOrigin } from "@/lib/public-origin";

// 在开始输出 HTML 前处理历史网址，以便真正返回 HTTP 301。
export async function proxy(request: NextRequest) {
  const slug = request.nextUrl.pathname.slice(1);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120 ||
      ["posts","categories","tags","search","api","static","login","register","account","sitemaps"].includes(slug)) {
    return NextResponse.next();
  }
  try {
    const current = await pageLocation(slug);
    if (current && current !== slug) {
      const target = new URL(`/${current}`, publicOrigin());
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

export const config = { matcher: ["/:slug"] };
