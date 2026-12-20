import { pageLocationApiV1BlogPageLocationGet } from "@pinjie/api-client";
import { createClient } from "@pinjie/api-client/client";

export function serverClient() {
  if (typeof window !== "undefined")
    throw new Error("公开内容只能从服务端读取");
  const baseURL = process.env.BACKEND_INTERNAL_URL;
  if (!baseURL) throw new Error("后端服务尚未配置");
  return createClient({
    baseURL,
    timeout: 10000,
    maxRedirects: 0,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function pageLocation(slug?: string) {
  const result = await pageLocationApiV1BlogPageLocationGet({
    client: serverClient(), query: slug ? { slug } : {}, throwOnError: true,
  });
  return result.data.data.slug;
}
