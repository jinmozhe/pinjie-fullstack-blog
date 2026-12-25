# 系统设置架构

## 1. 范围

系统设置提供跨业务可复用的运行时配置。当前包含：

- `site`：Web 站点名称、LOGO、标题、关键词、描述与文章署名选择。
- `registration`：保留通用注册配置，博客产品策略固定禁止公开注册。
- `ai`：第三方 OpenAI 兼容生图接口地址、加密保存的 API Key、生图模型、默认尺寸与画质、自动居中裁切开关、正文截取字数上限、4 套内置视觉风格预设与可编辑主提示词模板（密钥存储与网络边界见 [ADR 0017](../adr/0017-第三方AI接口密钥密文存储与生图服务边界决策.md)）。
- `open_api`：面向外部内容创建中心的开放接口开关、单把 Bearer 密钥的域分离 HMAC-SHA256 摘要与脱敏尾号、签发管理员标识、允许拉取转存的自有 HTTPS 图床域名白名单及每分钟限流阈值（认证与覆盖边界见 [ADR 0018](../adr/0018-外部内容开放接口与单密钥摘要认证决策.md)）。

Admin 的 `Pinjie Console` 名称、登录页与控制台 LOGO 不读取站点设置。

## 2. 数据模型

`system_settings` 每个固定分组一行：

| 字段 | 规则 | 用途 |
| --- | --- | --- |
| `id` | UUID v7 主键 | 稳定记录标识 |
| `setting_group` | 唯一、最长 50 | 源码声明的固定分组 |
| `setting_value` | JSONB Object | 分组完整值，由固定 Pydantic Schema 校验 |
| `revision` | 正整数 | 乐观并发版本，每次写入加一 |
| `updated_by` | 可空管理员外键，删除后置空 | 最后修改者摘要 |
| `created_at` | 带时区 | 创建时间 |
| `updated_at` | 带时区 | 最近更新时间 |

迁移固定创建 `site`、`registration`（`20260828_01`）、`ai`（`20261216_01`）与 `open_api`（`20261224_01`）四行。注册、AI 生图与外部开放接口初始值均为关闭。缺行、JSON 类型错误或 Schema 校验失败统一视为服务不可用，不在运行时补行或猜测默认值。

## 3. 强类型值

`site` 值包含 `name`、`logo`、`title`、`keywords`、`description` 和 `byline`。关键词按 NFC 归一、去空、保持顺序去重，最多 20 项，每项最多 64 个字符。LOGO 元数据只保存相对路径、服务端确认 MIME、大小和 SHA-256。

`byline` 仅保存迁移时的署名选择。未配置或与站点同名时跟随站点名称，独立笔名保持原值，空字符串保持不公开。公开 `site-profile` 返回生效的 `byline` 或 `null`，用于文章和 RSS。后台站点设置不再读写作者资料。关于页正文改由[单页面](blog-content.md)独立维护，修改页面不改变署名。

按[单页面受控迁移计划](../../plans/2026-09-09_博客首版全栈实施计划.md#pr-18-站点接口受控迁移)，旧版站点和 LOGO 接口暂时返回已弃用的 `author`。姓名仅取生效署名的前 80 字，简介和专业领域为空，头像开关关闭。无署名时公开接口返回 `author: null`。旧表单与其他设置一起回传相同值时服务端只更新其他字段，试图修改旧资料时拒绝整次变更。过渡字段不入库，计划于 2027-01-03 删除。

`registration` 值只包含严格布尔值 `enabled`。博客产品策略优先，公开能力与后台读取均报告有效状态 false，管理员请求启用返回 403 REGISTRATION_CLOSED；旧数据无需迁移。管理员仍可按 revision 保存关闭状态，保留事务和审计。策略与服务端入口详见 [认证边界](authentication-authorization.md)。

`ai` 值包含 `enabled`、`base_url`、`api_key_ciphertext`、`api_key_hint`、`image_model`、`image_size`、`image_quality`、`crop_to_cover_ratio`、`content_max_chars`、`style_preset`、`custom_style_prompt` 与 `prompt_template`。API Key 通过后端独立环境变量 `SETTINGS_ENCRYPTION_KEY` 以 Fernet 对称加密后落库，读取接口只返回 `api_key_configured` 与脱敏尾号，永不回传明文；审计只记录密钥更新或清除状态，请求错误采集将 `/api/v1/admin/settings/ai` 前缀纳入敏感路由屏蔽。

`open_api` 值包含 `enabled`、`key_digest`、`key_hint`、`owner_admin_id`、`allowed_image_hosts` 与 `rate_limit_per_minute`。密钥使用 `ADMIN_TOKEN_HMAC_KEY` 对域分离输入计算 HMAC-SHA256 摘要落库，仅在调用 `rotate-key` 生成或重置时单次返回明文；未生成密钥时拒绝启用开放接口，清除密钥时自动同步停用开放接口。图床白名单仅接受规范化小写纯域名（最多 50 项，禁止协议、端口、路径和通配符）。请求错误采集同样屏蔽 `/api/v1/admin/settings/open-api` 与 `/api/v1/open/` 前缀。

## 4. 接口

公共接口：

```text
GET /api/v1/system/site-profile
GET /api/v1/system/capabilities
```

SiteProfile 一次返回公开站点完整资料，不暴露内部路径、哈希、revision 或修改者。两个公共配置响应使用 `Cache-Control: no-store`。读取失败返回 503；当前公开 Web 明确展示加载失败，不使用内置示例品牌回退。

Admin 接口：

```text
GET/PATCH /api/v1/admin/settings/site
PUT/DELETE /api/v1/admin/settings/site/logo
GET/PATCH /api/v1/admin/settings/registration
GET/PATCH /api/v1/admin/settings/ai
POST /api/v1/admin/settings/ai/models
GET/PATCH /api/v1/admin/settings/open-api
POST /api/v1/admin/settings/open-api/rotate-key
```

每个端点分别声明 `settings:site:*`、`settings:registration:*`、`settings:ai:*` 或 `settings:open-api:*` 权限。写操作、密钥轮换与上游探测还要求 Admin Session、准确 Origin 和 CSRF，写操作记录审计。站点、AI 与开放接口的 PATCH 忽略未提交和 `null` 字段，没有有效更新时返回 422。布尔值 `false`、允许清空的文本与空域名或空关键词列表仍可保存，清除密钥使用 `clear_api_key=true`。请求必须携带草稿初始化时的 revision。

## 5. 配置媒体

本地默认目录为 `settings-media`，公开前缀为 `/static/settings`。生产使用 `/app/storage/settings-media`，与 `/app/storage/uploads` 分离但位于同一持久卷。

站点 LOGO 约束：

- 原图最大 10 MiB，解码上限为最长边 12000 像素、总像素 5000 万。
- 只允许单帧 PNG、JPEG、WebP，上传后自动固化 EXIF 方向、规范化至 sRGB、按最大 `400x400`（只缩不放）缩放并编码为无 EXIF 的 WebP（目标预算 80 KB）。
- 禁止 SVG、GIF、动画、损坏、截断和仅靠文件名伪装的内容。
- 新上传正式槽位固定为 `site/logo.webp`，同时兼容历史 `site/logo.png`、`site/logo.jpg` 的读取校验与原子替换清理，任一时刻只保留一个。

写入顺序为：完整接收原图并校验魔数、解码转码为 WebP 后写入并 fsync staging、写入操作清单、旧文件进入 trash、新文件原子替换、数据库事务提交、清理 trash 与清单。事务失败执行反向补偿。应用启动先扫描清单：数据库仍为旧 revision 时回滚，已经为预期新 revision 且媒体匹配时完成清理，其他组合记录 Critical 并拒绝就绪。

孤立 staging、trash 和数据库/文件漂移不会按时间静默清理。重新上传或删除可以修复已知 LOGO 漂移；未知恢复状态需要人工核查数据库 revision、清单与文件哈希。

## 6. Admin 与 Web

注册策略始终只读，历史开关无法启用读者注册。后台刷新查询不会改变站点或 AI 草稿的版本。上传、移除 LOGO 或清除密钥成功后才推进草稿版本并保留其他字段。加载最新配置失败时不得用缓存覆盖草稿。

已保存的 API Key 仅供同一接口基础地址使用。服务端去除首尾空白和尾部斜杠后比较完整地址，协议、主机、端口或路径发生变化时，禁止在模型探测和保存中沿用原密钥。探测在解密前检查地址，保存时在锁定记录并校验 revision 后检查，即使已停用生图也适用。

Admin `/settings` 显示“站点设置”、“注册设置”、“AI 接口设置”和“开放接口”四个 Tab。至少拥有一项读取权限才显示菜单；Tab、只读状态和写按钮按精确权限控制。revision 冲突保留当前草稿，由管理员明确加载最新配置。清除已保存的第三方 API Key、重置已有开放接口密钥与清除开放接口密钥均通过 `StandardConfirmModal` 二次确认，清除密钥确认后同步停用对应功能。

移除站点 LOGO 必须先显示统一标准警告弹窗，说明移除影响和重新上传的恢复方式，取消不请求接口。确认固定打开弹窗时的 revision，提交期间禁止重复确认及关闭，并阻止同组保存或上传。失败保留 LOGO、站点草稿和确认框并显示错误；发生 revision 冲突后必须取消、加载最新配置并重新确认，不自动用新 revision 重试删除。成功后才更新预览并关闭弹窗，完整交互约束见 [Admin 工程实施标准](admin-engineering-standard.md)。

Web 的 `features/blog/data.ts` 在同一次服务端渲染中去重读取站点设置。公开导航使用站点名称与 LOGO，Metadata 使用标题和描述。`/static/settings` 同源代理只允许固定 LOGO 路径和正整数 revision，仅 200 响应启用长期 immutable 缓存，其他响应使用 `no-store`。

## 7. 部署、备份与扩展

- 本地文件驱动只支持单实例，或所有实例共享同一可靠文件系统并具备跨实例写入协调。
- PostgreSQL 与完整 `/app/storage` 卷必须在同一备份窗口备份和恢复。
- 数据库回滚不会删除配置媒体。回滚到旧应用版本时必须恢复该版本所需环境和契约，不能只降数据库。
- 新配置域先定义分组 Schema、权限、专用接口和固定 UI。引入密钥存储、支付凭据、远程对象存储或动态表单须先通过独立 ADR（第三方 AI API Key 密文存储已由 [ADR 0017](../adr/0017-第三方AI接口密钥密文存储与生图服务边界决策.md) 确立）。
