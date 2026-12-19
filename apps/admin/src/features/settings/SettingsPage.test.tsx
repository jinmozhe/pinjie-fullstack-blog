import type { AdminAiSettingRead, AdminRead, AdminSiteSettingRead } from "@pinjie/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider, message } from "antd";
import zhCN from "antd/locale/zh_CN";
import { http, HttpResponse } from "msw";

import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminContext } from "@/features/auth";
import { adminApi } from "@/lib/api/admin";
import { server } from "@/test/setup";
import { SettingsPage } from "./SettingsPage";

const now = "2026-08-29T08:00:00Z";
const aiUrl = "http://127.0.0.1:3101/api/v1/admin/settings/ai";
const aiSetting: AdminAiSettingRead = {
  enabled: true, base_url: "https://example.com/v1", api_key_configured: true, api_key_hint: "****",
  encryption_ready: true, image_model: "image-demo", image_size: "1504x640", image_quality: "auto",
  crop_to_cover_ratio: true, content_max_chars: 600, style_preset: "minimal_geometric",
  custom_style_prompt: "", prompt_template: "旧模板 {{title}}", default_prompt_template: "默认模板 {{title}}",
  style_presets: [{ key: "minimal_geometric", label: "几何", description: "简洁", prompt: "几何图案" }],
  revision: 3, updated_at: now, updated_by: null,
};
const admin: AdminRead = {
  id: "01900000-0000-7000-8000-000000000001",
  username: "settings-admin",
  display_name: "设置管理员",
  is_active: true,
  is_superuser: true,
  roles: [],
  permissions: [],
  created_at: now,
  updated_at: now,
};
const siteSetting: AdminSiteSettingRead = {
  name: "品界",
  logo: {
    url: "/static/settings/site/logo.png?v=1",
    mime_type: "image/png",
    file_size: 128,
  },
  title: "品界网络科技",
  keywords: ["品界", "网络科技"],
  description: "可靠的数字产品与服务",
  author: { name: "近墨者", bio: "", expertise: "", use_site_logo: false },
  revision: 1,
  updated_at: now,
  updated_by: { id: admin.id, display_name: admin.display_name },
};

const ok = <T,>(data: T) =>
  HttpResponse.json({ code: "OK", message: "操作成功", data, request_id: "test-request" });

function renderSettingsPage(principal: AdminRead = admin, client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })) {
  return render(
    <ConfigProvider locale={zhCN}>
      <QueryClientProvider client={client}>
        <AdminContext.Provider value={principal}>
          <SettingsPage />
        </AdminContext.Provider>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}

describe("SettingsPage", () => {
  afterEach(() => vi.restoreAllMocks());

  const aiAdmin = { ...admin, is_superuser: false, permissions: ["settings:ai:read", "settings:ai:update"] };

  it("无效尺寸不提交，修正后可以保存自定义分辨率", async () => {
    const writes: unknown[] = [];
    server.use(
      http.get(aiUrl, () => ok(aiSetting)),
      http.patch(aiUrl, async ({ request }) => {
        writes.push(await request.json());
        return ok({ ...aiSetting, revision: 4, image_size: "1600x688" });
      }),
    );
    renderSettingsPage(aiAdmin);
    const input = await screen.findByDisplayValue("1504x640");
    for (const [value, error] of [
      ["", /请输入生图尺寸/],
      ["wide", /尺寸需为 auto/],
      ["1505x640", /必须均为 16 的整数倍/],
      ["4096x1024", /单边不能超过/],
      ["512x512", /自定义尺寸总像素/],
      ["3072x3072", /自定义尺寸总像素/],
      ["3072x768", /自定义尺寸长宽比/],
    ] as const) {
      fireEvent.change(input, { target: { value } });
      expect(await screen.findByText(error)).toBeInTheDocument();
      expect(writes).toHaveLength(0);
    }
    fireEvent.click(screen.getByRole("button", { name: /保存设置/ }));
    await waitFor(() => expect(screen.getByText(/自定义尺寸长宽比/)).toBeInTheDocument());
    fireEvent.change(input, { target: { value: "1600x688" } });
    await waitFor(() => expect(screen.queryByText(/自定义尺寸长宽比/)).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /保存设置/ }));
    await waitFor(() => expect(writes).toEqual([expect.objectContaining({ image_size: "1600x688", revision: 3 })]));
  });

  it("只读账号无法保存、清除密钥或发起模型探测", async () => {
    server.use(http.get(aiUrl, () => ok({ ...aiSetting, encryption_ready: false })));
    renderSettingsPage({ ...aiAdmin, permissions: ["settings:ai:read"] });
    expect(await screen.findByText(/后端尚未配置 SETTINGS_ENCRYPTION_KEY/)).toBeInTheDocument();
    expect(screen.getByLabelText("第三方 API Key")).toBeDisabled();
    expect(screen.getByRole("button", { name: /测试连接并拉取模型/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /保存设置/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /清除已保存密钥/ })).not.toBeInTheDocument();
  });

  it("同地址探测与保存不回传密钥，清除必须另行确认并停用生图", async () => {
    const probes: unknown[] = [];
    const patches: unknown[] = [];
    server.use(
      http.get(aiUrl, () => ok(aiSetting)),
      http.post(`${aiUrl}/models`, async ({ request }) => {
        probes.push(await request.json());
        return ok({ models: [{ id: "image-demo", is_image_candidate: true, owned_by: "example" }] });
      }),
      http.patch(aiUrl, async ({ request }) => {
        patches.push(await request.json());
        return ok({ ...aiSetting, revision: 3 + patches.length, enabled: patches.length === 1,
          api_key_configured: patches.length === 1, prompt_template: aiSetting.default_prompt_template });
      }),
    );
    renderSettingsPage(aiAdmin);
    await screen.findByDisplayValue(aiSetting.base_url);
    fireEvent.click(screen.getByRole("button", { name: /测试连接并拉取模型/ }));
    await screen.findByText(/已拉取 1 个模型/);
    expect(probes).toEqual([{ base_url: aiSetting.base_url }]);
    fireEvent.click(screen.getByRole("button", { name: /恢复默认模板/ }));
    fireEvent.click(screen.getByRole("button", { name: /保存设置/ }));
    await screen.findByText("AI 接口设置已保存");
    expect(patches[0]).toMatchObject({ revision: 3, prompt_template: aiSetting.default_prompt_template });
    expect(patches[0]).not.toHaveProperty("api_key");
    const clear = screen.getByRole("button", { name: /清除已保存密钥/ });
    fireEvent.click(clear);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(patches).toHaveLength(1);
    fireEvent.click(clear);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /确\s*定/ }));
    await screen.findByText("未配置密钥");
    expect(patches.slice(1)).toEqual([{ revision: 4, clear_api_key: true, enabled: false }]);
    expect(screen.getByLabelText("启用 AI 文章封面生成")).toHaveAttribute("aria-checked", "false");
  });

  it("后台刷新后保留 AI 草稿和原版本，冲突时显式加载最新配置", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let latest = aiSetting;
    const patches: unknown[] = [];
    server.use(
      http.get(aiUrl, () => ok(latest)),
      http.patch(aiUrl, async ({ request }) => {
        patches.push(await request.json());
        return HttpResponse.json({ code: "SETTINGS_REVISION_MISMATCH", message: "设置已变更" }, { status: 412 });
      }),
    );
    renderSettingsPage(aiAdmin, client);
    const address = await screen.findByDisplayValue(aiSetting.base_url);
    fireEvent.change(address, { target: { value: "https://new.example/v1" } });
    latest = { ...aiSetting, revision: 4, base_url: "https://latest.example/v1", api_key_configured: false };
    client.setQueryData(["settings", "ai"], latest);
    await screen.findByText("未配置密钥");
    const save = screen.getByRole("button", { name: /保存设置/ });
    fireEvent.click(save);
    const reload = await screen.findByRole("button", { name: /加载最新配置/ });
    expect(patches).toEqual([expect.objectContaining({ revision: 3, base_url: "https://new.example/v1" })]);
    expect(address).toHaveValue("https://new.example/v1");
    expect(save).toBeDisabled();
    fireEvent.click(reload);
    await waitFor(() => expect(address).toHaveValue(latest.base_url));
  });

  it("loads and saves site settings with the current revision", async () => {
    let payload: unknown;
    server.use(
      http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => ok(siteSetting)),
      http.patch("http://127.0.0.1:3101/api/v1/admin/settings/site", async ({ request }) => {
        payload = await request.json();
        return ok({ ...siteSetting, name: "新站点", revision: 2 });
      }),
    );
    const user = userEvent.setup();
    renderSettingsPage();

    const name = await screen.findByLabelText("站点名称");
    expect(screen.getByRole("img", { name: "当前站点 LOGO" })).toHaveAttribute(
      "src",
      siteSetting.logo?.url,
    );
    expect(screen.getByText(/设置管理员/)).toBeInTheDocument();
    await user.clear(name);
    await user.type(name, "新站点");
    expect(screen.getByLabelText("作者署名")).toHaveValue("近墨者");
    await user.type(screen.getByLabelText("作者简介"), "公开介绍");
    await user.click(screen.getByLabelText("使用站点 LOGO 作为作者头像"));
    await user.click(screen.getByRole("button", { name: /保存设置/ }));

    await waitFor(() =>
      expect(payload).toEqual({
        name: "新站点",
        title: siteSetting.title,
        keywords: siteSetting.keywords,
        description: siteSetting.description,
        author: { ...siteSetting.author, bio: "公开介绍", use_site_logo: true },
        revision: 1,
      }),
    );
    await waitFor(() => expect(screen.getByLabelText("站点名称")).toHaveValue("新站点"));
  });

  it("uploads and removes a valid site logo", async () => {
    let deletedRevision: string | null = null;
    const upload = vi.spyOn(adminApi, "uploadSiteLogo").mockResolvedValue({
      ...siteSetting,
      revision: 2,
      logo: { url: "/static/settings/site/new-logo.png?v=2", mime_type: "image/png", file_size: 10 },
    });
    server.use(
      http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => ok(siteSetting)),
      http.delete("http://127.0.0.1:3101/api/v1/admin/settings/site/logo", ({ request }) => {
        deletedRevision = new globalThis.URL(request.url).searchParams.get("revision");
        return ok({ ...siteSetting, revision: 3, logo: null });
      }),
    );
    const user = userEvent.setup();
    const { container } = renderSettingsPage();

    await screen.findByLabelText("站点名称");
    const fileInput = container.querySelector<globalThis.HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    await user.upload(fileInput!, new globalThis.File(["logo"], "logo.png", { type: "image/png" }));
    await waitFor(() => expect(upload).toHaveBeenCalledWith(expect.any(globalThis.File), 1));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "当前站点 LOGO" })).toHaveAttribute(
        "src",
        "/static/settings/site/new-logo.png?v=2",
      ),
    );

    await user.click(screen.getByRole("button", { name: /移除/ }));
    const confirmation = await screen.findByRole("dialog", { name: "确认移除站点 LOGO" });
    expect(deletedRevision).toBeNull();
    await user.click(within(confirmation).getByRole("button", { name: /取\s*消/ }));
    expect(deletedRevision).toBeNull();
    expect(screen.getByRole("img", { name: "当前站点 LOGO" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /移除/ }));
    await user.click(within(await screen.findByRole("dialog", { name: "确认移除站点 LOGO" })).getByRole("button", { name: /确\s*定/ }));
    await waitFor(() => expect(deletedRevision).toBe("2"));
    expect(await screen.findByText("未上传")).toBeInTheDocument();
  });

  it("preserves the logo and site draft after a failed removal and permits retry", async () => {
    let attempts = 0;
    server.use(
      http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => ok(siteSetting)),
      http.delete("http://127.0.0.1:3101/api/v1/admin/settings/site/logo", () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json({ code: "STORAGE_UNAVAILABLE", message: "LOGO 存储暂不可用", request_id: "test-request" }, { status: 503 })
          : ok({ ...siteSetting, revision: 2, logo: null });
      }),
    );
    const user = userEvent.setup();
    renderSettingsPage();
    const name = await screen.findByLabelText("站点名称");
    await user.clear(name);
    await user.type(name, "未保存的站点名称");
    await user.click(screen.getByRole("button", { name: /移除/ }));
    const dialog = await screen.findByRole("dialog", { name: "确认移除站点 LOGO" });
    await user.click(within(dialog).getByRole("button", { name: /确\s*定/ }));
    expect(await within(dialog).findByText("LOGO 存储暂不可用")).toBeVisible();
    expect(screen.getByRole("img", { name: "当前站点 LOGO" })).toBeInTheDocument();
    expect(name).toHaveValue("未保存的站点名称");
    await user.click(within(dialog).getByRole("button", { name: /确\s*定/ }));
    expect(await screen.findByText("未上传")).toBeInTheDocument();
    expect(name).toHaveValue("未保存的站点名称");
  });

  it("requires reloading and fresh confirmation after a logo revision conflict", async () => {
    const revisions: string[] = [];
    let latest = siteSetting;
    server.use(
      http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => ok(latest)),
      http.delete("http://127.0.0.1:3101/api/v1/admin/settings/site/logo", ({ request }) => {
        const revision = new globalThis.URL(request.url).searchParams.get("revision");
        revisions.push(revision ?? "");
        if (revision === "1") {
          latest = { ...siteSetting, revision: 2 };
          return HttpResponse.json({ code: "SETTINGS_REVISION_MISMATCH", message: "站点配置版本冲突", request_id: "test-request" }, { status: 412 });
        }
        return ok({ ...latest, revision: 3, logo: null });
      }),
    );
    const user = userEvent.setup();
    renderSettingsPage();
    await screen.findByLabelText("站点名称");
    await user.click(screen.getByRole("button", { name: /移除/ }));
    const dialog = await screen.findByRole("dialog", { name: "确认移除站点 LOGO" });
    await user.click(within(dialog).getByRole("button", { name: /确\s*定/ }));
    expect(await within(dialog).findByText("站点配置版本冲突")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: /确\s*定/ }));
    expect(await within(dialog).findByText("设置已变更，请取消后加载最新配置，再重新确认移除")).toBeVisible();
    expect(revisions).toEqual(["1"]);
    await user.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
    await user.click(screen.getByRole("button", { name: /加载最新配置/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /移除/ })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: /移除/ }));
    await user.click(within(await screen.findByRole("dialog", { name: "确认移除站点 LOGO" })).getByRole("button", { name: /确\s*定/ }));
    expect(await screen.findByText("未上传")).toBeInTheDocument();
    expect(revisions).toEqual(["1", "2"]);
  });

  it("rejects unsupported and oversized logo files before upload", async () => {
    const upload = vi.spyOn(adminApi, "uploadSiteLogo");
    const error = vi.spyOn(message, "error");
    const { container } = renderSettingsPage();

    await screen.findByLabelText("站点名称");
    const fileInput = container.querySelector<globalThis.HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    fireEvent.change(fileInput!, {
      target: { files: [new globalThis.File(["text"], "logo.txt", { type: "text/plain" })] },
    });
    await waitFor(() => expect(error).toHaveBeenCalledWith("仅支持 PNG、JPEG 或 WebP 图片"));

    const oversized = new globalThis.File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.png", {
      type: "image/png",
    });
    const currentFileInput = container.querySelector<globalThis.HTMLInputElement>('input[type="file"]');
    expect(currentFileInput).not.toBeNull();
    fireEvent.change(currentFileInput!, { target: { files: [oversized] } });
    await waitFor(() => expect(error).toHaveBeenCalledWith("站点 LOGO 不能超过 10 MB"));
    expect(upload).not.toHaveBeenCalled();
  });

  it("keeps edited values on a revision conflict and can load the latest site settings", async () => {
    let reads = 0;
    server.use(
      http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => {
        reads += 1;
        return ok(reads === 1 ? siteSetting : { ...siteSetting, name: "远端站点", revision: 2 });
      }),
      http.patch("http://127.0.0.1:3101/api/v1/admin/settings/site", () =>
        HttpResponse.json(
          { code: "SETTINGS_REVISION_MISMATCH", message: "设置已被修改", request_id: "test-request" },
          { status: 412 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderSettingsPage();

    const name = await screen.findByLabelText("站点名称");
    await user.clear(name);
    await user.type(name, "本地草稿");
    await user.click(screen.getByRole("button", { name: /保存设置/ }));
    expect(await screen.findByText("设置已被其他管理员修改")).toBeInTheDocument();
    expect(name).toHaveValue("本地草稿");

    await user.click(screen.getByRole("button", { name: /加载最新配置/ }));
    await waitFor(() => expect(name).toHaveValue("远端站点"));
  });

  it("shows a site query failure and retries successfully", async () => {
    let reads = 0;
    server.use(
      http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => {
        reads += 1;
        return reads === 1
          ? HttpResponse.json(
              { code: "SERVICE_UNAVAILABLE", message: "站点设置暂时不可用", request_id: "test-request" },
              { status: 503 },
            )
          : ok({ ...siteSetting, logo: null });
      }),
    );
    const user = userEvent.setup();
    renderSettingsPage();

    expect(await screen.findByText("站点设置暂时不可用")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /重\s*试/ }));
    expect(await screen.findByLabelText("站点名称")).toHaveValue(siteSetting.name);
    expect(screen.getByText("未上传")).toBeInTheDocument();
  });

  it("renders site settings as read-only without update permission", async () => {
    server.use(http.get("http://127.0.0.1:3101/api/v1/admin/settings/site", () => ok(siteSetting)));
    renderSettingsPage({
      ...admin,
      is_superuser: false,
      permissions: ["settings:site:read"],
    });

    expect(await screen.findByText("当前账号只有查看权限，设置内容不可修改。")).toBeInTheDocument();
    expect(screen.getByLabelText("站点名称")).toBeDisabled();
    expect(screen.getByLabelText("作者署名")).toBeDisabled();
    expect(screen.getByRole("button", { name: /上传 LOGO/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /移除/ })).toBeDisabled();
  });

  it("keeps reader registration closed even for an administrator with update permission", async () => {
    const update = vi.spyOn(adminApi, "updateRegistrationSetting");
    renderSettingsPage({
      ...admin,
      is_superuser: false,
      permissions: ["settings:registration:read", "settings:registration:update"],
    });

    expect(await screen.findByText("读者注册已关闭")).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /保存设置/ })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the original draft revision after a background refresh", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.spyOn(adminApi, "siteSetting").mockResolvedValue(siteSetting);
    const update = vi.spyOn(adminApi, "updateSiteSetting").mockResolvedValue({ ...siteSetting, revision: 2 });
    const user = userEvent.setup();
    renderSettingsPage(admin, client);
    const name = await screen.findByLabelText("站点名称");
    await user.clear(name);
    await user.type(name, "本地草稿");
    client.setQueryData(["settings", "site"], { ...siteSetting, revision: 2, logo: null });
    await screen.findByText("未上传");
    await user.click(screen.getByRole("button", { name: /保存设置/ }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ revision: 1, name: "本地草稿" })));
  });

  it("shows read-only registration settings and denies principals without read permissions", async () => {
    const { unmount } = renderSettingsPage({
      ...admin,
      is_superuser: false,
      permissions: ["settings:registration:read"],
    });
    expect(await screen.findByText("读者注册已关闭")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();

    unmount();
    renderSettingsPage({ ...admin, is_superuser: false, permissions: [] });
    expect(screen.getByText("无权访问系统设置")).toBeInTheDocument();
  });

  it("reports non-conflict save failures without replacing the form", async () => {
    server.use(
      http.patch("http://127.0.0.1:3101/api/v1/admin/settings/site", () =>
        HttpResponse.json(
          { code: "SETTINGS_WRITE_FAILED", message: "保存失败", request_id: "test-request" },
          { status: 500 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderSettingsPage();

    const description = await screen.findByLabelText("站点描述");
    fireEvent.change(description, { target: { value: "本地描述" } });
    await user.click(screen.getByRole("button", { name: /保存设置/ }));
    expect(await screen.findByText("保存失败")).toBeInTheDocument();
    expect(description).toHaveValue("本地描述");
  });
});
