// 手动批量通知已核验的规范路径。默认离线预览，不读取本地密钥或提交内容。
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { submit: { type: "boolean", default: false } },
});

async function main() {
  const origin = URL.parse(process.env.WEB_PUBLIC_ORIGIN ?? "");
  if (!origin || origin.origin !== process.env.WEB_PUBLIC_ORIGIN || origin.protocol !== "https:" || origin.port) {
    throw new Error("请设置正式 HTTPS 主域名，不带路径、端口或结尾斜杠");
  }
  const paths = [...new Set(positionals)];
  if (!paths.length || paths.length > 10000) throw new Error("每次提供 1 至 10000 个变更路径");
  const allowed = /^\/(?:(?:posts|categories|tags|series)\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/;
  for (const path of paths) {
    if (path === "/") continue;
    if (!allowed.test(path) || /^\/(search|login|register|account|admin|api|static|posts|categories|series|metrics)$/.test(path)) {
      throw new Error("只支持公开规范路径和需移除的原公开路径，禁止参数、搜索及管理路径");
    }
  }
  const urlList = paths.map(path => new URL(path, origin).href);
  if (!values.submit) {
    console.log("离线预览，未提交", urlList);
    return;
  }
  // IndexNow 的站点验证值按协议公开托管，独立于任何应用或平台凭据。
  const keyLocation = new URL("/indexnow.txt", origin).href;
  const proof = await fetch(keyLocation, {redirect: "error", signal: AbortSignal.timeout(5000)});
  if (!proof.ok || !proof.headers.get("content-type")?.startsWith("text/plain")) {
    throw new Error("正式站缺少纯文本 IndexNow 验证文件");
  }
  const key = (await proof.text()).trim();
  if (!/^[A-Za-z0-9-]{8,128}$/.test(key)) throw new Error("IndexNow 验证文件格式错误");
  let response;
  try {
    response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: origin.hostname, key, keyLocation, urlList }),
    });
  } catch {
    throw new Error("通知结果未知，请先核对站长平台记录，不自动重发");
  }
  if (![200,202].includes(response.status)) throw new Error(`IndexNow 返回 HTTP ${response.status}，未确认受理`);
  console.log(`已提交 ${urlList.length} 个地址，HTTP ${response.status}。受理不代表已收录。`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
