# 博客内容与公开阅读架构

## 适用范围

本文描述后台写作与第三阶段公开阅读的源码机制。产品范围以 [博客需求](../PROJECT_REQUIREMENTS.md) 为准，启用步骤见 [博客后台启用与写作](../operations/blog-writing.md)。公开接口、阅读与搜索页面已接入现有文章模型；真实迁移、业务测试与浏览器验收按原计划中的实际验证记录判断。

## 分层与契约

| 位置 | 职责 |
| --- | --- |
| `app/domains/blog/schemas.py`、`router.py` | 输入约束、响应、管理员权限与 CSRF 接入 |
| `app/domains/blog/open_schemas.py`、`open_router.py` | 面向外部内容创建中心的文章与分类标签开放契约及路由 |
| `app/domains/assets/open_schemas.py`、`open_router.py`、`app/services/open_assets.py` | 面向外部内容创建中心的文章图片二进制上传与白名单 HTTPS 图床拉取转存 |
| `app/domains/blog/rules.py`、`slug.py` | 安全 Markdown 渲染、时间区间、并发、生命周期与网址标识提炼去重规则 |
| `app/services/blog.py` | 写作、分类标签删除、资产校验与事务审计编排 |
| `app/db/models/blog.py`、`app/db/repositories/blog.py` | 五张内容表、查询、数据库锁和持久化 |
| `app/services/assets.py`、`app/db/repositories/asset.py` | 资产删除时检查文章引用 |
| `apps/admin/src/features/blog/` | 文章列表、回收站、编辑器、分类和标签管理 |
| `apps/admin/src/lib/api/blog.ts` | 使用生成 DTO 和现有 HTTP 管道访问后台接口 |

管理接口位于 `/api/v1/admin/blog`，提供文章列表（支持按状态、类型、分类、标签与北京时间发布日期筛选）、详情、发布、保存、状态切换、类型切换（`PATCH /posts/{post_id}/type`）、单条及批量删除恢复、Markdown 预览、文章与分类标签网址标识自动建议、文章 AI 封面生成选项与生图接口（`/cover/ai-options`、`/cover/generate`）、分类标签管理（含排序快捷更新 `PATCH /{categories|tags}/{target_id}/sort`、标签推荐筛选与快捷切换 `PATCH /tags/{target_id}/featured`）及删除影响预览。精确方法、字段与响应以根 `openapi.json` 为准。客户端由 `pnpm generate-api` 生成，不另存 DTO。

端点使用现有管理员权威会话，按 `posts:*`、`categories:*`、`tags:*` 检查权限；写入和预览要求 CSRF。成功响应为 `Cache-Control: no-store`。博客请求正文不进入错误请求体采集，审计只记录动作、对象及字段名称等必要信息，不保存正文历史。

外部内容开放接口位于 `/api/v1/open/assets` 与 `/api/v1/open/blog`（认证、存储与并发边界见 [ADR 0018](../adr/0018-外部内容开放接口与单密钥摘要认证决策.md)），采用系统设置签发的 Bearer 密钥摘要认证与每分钟 Redis 限流，不读取浏览器 Cookie 且不经过 Web Next.js BFF（Admin `nginx.conf` 直接将 `/api/v1/open/` 反代至 Backend）。图片接入同时提供 `POST /open/assets/upload`（文件流直传）与 `POST /open/assets/ingest-url`（仅限后台白名单 HTTPS 图床直链，支持可选 `2.35:1` 居中裁切），统一作为签发管理员的 `article` 资产入库并按 SHA-256 去重。文章、分类与标签开放标准 `GET / POST / PUT / PATCH / DELETE`、`POST /posts/{post_id}/restore` 与 `POST /tags/ensure`（按名称批量匹配或自动创建标签）：由内容创建中心自行保存创建返回的 `post_id`，新建文章与分类标签支持 `slug` 留空自动提炼生成，写操作在内容写锁 `(20260909, 1)` 与同事务审计内以外部提交为唯一权威直接覆盖当前记录并令 `revision` 自增 `1`，文章删除继续执行软删除移入回收站。

## 数据与生命周期

- `posts` 保存当前文章；`post_type` 区分 `normal`（普通默认）、`pinned`（置顶）与 `recommended`（推荐），不限制置顶与推荐总数，隐藏或恢复文章时保留原类型且公开读取始终按 `public` 与 `deleted_at IS NULL` 过滤；`categories`、`tags` 各自维护唯一名称、slug 与显式排序值 `sort_order`（默认 `0`，范围 `-9999..9999`，管理端列表、文章关联标签及公开查询均按 `sort_order ASC, name ASC, id ASC` 稳定排序），其中 `categories` 另存可选的 `color_theme` 预设配色主题标识（固定 6 套受控枚举值，标签不支持单独配色），`tags` 另存 `is_featured` 首页推荐布尔标记（默认 `false`，分类不支持首页推荐设置）；`post_tags` 保存多标签关联；`post_assets` 保存正文与封面引用。
- 新文章只有点击发布才入库，初始状态为 `public`；修改正文不会改变状态。`hidden` 与独立 `deleted_at` 可以同时存在。
- 软删除保留正文、slug、分类标签和资产引用。恢复清空软删除字段并改为 `hidden`，首次发布时间不变。没有永久删除、自动清空或历史版本接口。
- slug 发布后不可修改，回收站继续占用。写文章、分类与标签支持人工输入或调用后台建议接口按关键词提炼与数据库查重自动生成（文章使用连字符分词，分类与标签仅保留名称自带连字符；重复时优先语义扩展，无词可补时递增数字后缀）。`revision` 是并发校验号，不是可回滚的文章版本。
- 服务端首次生成带时区的 `published_at`，后续保存、隐藏、再次公开均不重置；`updated_at` 单独变化。列表按首次发布时间和 UUID 倒序稳定分页。
- 北京时间筛选把开始日零点和结束日次日零点转换为 UTC 半开区间。后台展示显式使用 `Asia/Shanghai`，Windows 通过锁定的 `tzdata` 提供时区数据。

输入上限：标题 200 字符、摘要 500 字符、正文 200000 字符、slug 120 字符、分类标签名称 80 字符；每篇最多 20 个标签和 100 张不同正文图片；每次批量操作 1 至 100 个不同目标。

`posts.summary` 仅保存管理员输入。发布、编辑时若输入为空或全为空白，后端复用本次渲染的 Markdown 令牌生成 `generated_summary`。保留正文、链接文案和行内代码，跳过标题、代码块和图片，合并空白。超过 200 字时优先在第 150 至 200 字间的句末截断，否则保留前 199 字并加省略号。改用人工摘要时清空派生列。后台只读写人工值，公开接口的 `summary` 依次使用去除首尾空白的手写值、自动摘要、文章标题。搜索覆盖标题与生效摘要，不加载正文。

## 事务与并发

文章、分类和标签写入通过 `AuditCoordinator` 提交业务变更和成功审计，异常整体回滚。写事务首先获取 PostgreSQL 事务级 advisory lock `(20260909, 1)`，串行化内容写入，数据库锁等待上限为 5 秒。后续按需要锁文章、分类标签和按 UUID 排序的资产。资产删除只获取自己的资产行锁，不等待博客 advisory lock。

生图使用迁移 `20261219_01` 创建的 `cover_generations`。Admin 在提交前为一次操作创建 UUID，仅在当前标签页按管理员保存待确认编号，不存文章或密钥。接口可在未提供编号时分配新编号，调用方若需在断线后核对必须预先提供 `operation_id`。同一管理员和编号的唯一约束使重复提交返回 409。记录与审计开始事件在外部调用前落库，网络等待期间不占用内容写锁。

新资产、操作成功状态与成功审计在同一数据库事务提交，复用资产时也记录操作和审计。数据库提交结果不明时先保留文件，按资产编号核对后再清理。上游结果无法确认时标为 `unknown`，进程中断遗留的 `pending` 在上游预算加 30 秒后按 `unknown` 返回。`GET /api/v1/admin/blog/cover/generations/{operation_id}` 仅查询当前管理员的操作，成功返回可采用资产，已删除返回 `removed`。本地失败不代表上游未扣费。查询不重放请求，核对步骤见[写作手册](../operations/blog-writing.md#可选的-ai-封面)。

文章与分类标签编辑、状态修改、软删除和恢复检查客户端读取时的 `revision`；变化时返回 412，整批不执行。前端冻结编辑起点与输入，失败保留内容，由用户保留所需文字后重新加载。

分类标签删除先返回目标名称、包含回收站的受影响文章数及摘要。确认请求在写锁内重新计算目标 revision 和关联文章 revision 摘要，不同则返回 412，要求重新预览。确认一致后在同一事务清空分类或移除所选标签关联、更新受影响文章 revision，再删除分类标签；文章和其他标签保留。分类标签没有回收站。

## Markdown 与图片

文章标题占用页面唯一的 H1。预览和阅读共用 Markdown 渲染器，将正文中的一级标题输出为 H2，保留原始 Markdown 与代码块内容。

后台预览和公开展示共用后端 `render_markdown`。使用 `markdown-it-py`，明确关闭原始 HTML，支持代码块、表格和删除线。链接只接受相对地址及 HTTP、HTTPS、mailto，拒绝危险协议、协议相对地址和控制字符。无效链接不会产生可执行链接，不加载不受控渲染插件。

正文图片从 Markdown token 提取，覆盖引用式语法，排除代码块示例，并统一附加 `loading="lazy"` 与 `decoding="async"` 实现正文屏外按需加载。实际图片仅接受本站 `/static/uploads/article/` 受控路径，不接受外站、查询参数、片段和路径穿越。保存时确认图片是现存管理员 article 场景的图片资产，并把正文与封面资产集合写入 `post_assets`。

文章保存锁定新旧全部资产，资产删除持有同一资产行锁后检查引用，数据库外键提供最后约束。公开、隐藏和回收站文章均受到图片删除保护；软删除不会自动删除图片。正文编辑撤除引用并保存后，未被其他文章或头像引用的旧资产可由管理员确认清理。

已知图片直链始终按公开静态文件访问，隐藏或软删除文章不撤销直链。未提交文章中的上传图片已经独立落盘，不属于服务端草稿；放弃编辑后的未引用图片可从资产列表人工清理。文章编辑页支持调用 `POST /api/v1/admin/blog/cover/generate`，由服务端结合系统设置中的风格预设、提示词模板及清洗后的文章内容调用第三方 OpenAI 兼容生图接口，兼容 `b64_json` 与临时 `url` 下载并在需要时居中裁切为 `2.35:1`，随后经 `AssetService.upload` 以 `article` 场景转为无 EXIF WebP 主图与 720px 缩略图落盘；禁止保存外站临时链接。上传、引用和删除的存储补偿机制见 [文件资产架构](file-asset-storage.md)。

## 独立 HTML 单页面

`pages` 保存标题、当前一级地址、关键词、简述、自动摘要、源码、展示 HTML、标题开关、状态与并发版本。`page_redirects` 用唯一地址统一登记当前与历史地址，指向同一个页面 ID。改址后历史地址直接跳到当前地址，允许同一页面改回旧地址。回收后继续占用全部地址。`page_assets` 管理图片引用，详见[文件资产](file-asset-storage.md)。

管理入口 `/blog/pages`，新建与编辑使用 `/blog/pages/new` 和 `/blog/pages/{id}/edit`。页面 URL 填写小写字母、数字和分隔用的短横线，最长 120 字符，不填写域名和斜杠，系统路由保留。标题最多 200 字，关键词至多 20 个且每个最多 64 字，简述最多 500 字，留空取正文前 200 字或标题。新建默认隐藏。编辑器离开时提醒保存，未保存内容仅留在页面内存。

`/api/v1/admin/blog/pages` 提供列表、新建、详情、编辑、预览、状态切换、批量回收及恢复。权限前缀为 `pages`，独立检查 read、create、update、delete、restore。所有写入沿用 CSRF、审计、内容锁和修订号，回收恢复每批 1 至 100 个不同目标，恢复后隐藏。单页面不参与文章分类、标签、搜索、首页文章列表和 RSS。

编辑器支持 HTML 正文片段，最多 20 万字符。服务端 `page_html.py` 重建允许的标签和属性，使用 nh3 清洗 HTML，使用 tinycss2 解析内联样式与局部 `style`。允许基本排版、Flex、Grid、简单后代选择器与一层宽度媒体查询，类名和锚点附加命名空间，样式限定到 `#single-page-body`。不允许脚本、事件属性、嵌入框架、外部图片、CSS 外部资源或全局定位。错误返回 422，保留原始输入。预览使用隔离框架，只显示服务端生成的内容。保存时重新校验并写入展示片段，公开接口不返回源码。

`20261220_01` 在已有内容基础上只初始化 `/about`。旧介绍、专业领域、前三个分类及公开数量、前 15 个公开标签和订阅链接按迁移时可见内容保存，之后不再自动更新。唯一 `slot=about` 识别初始页面，导航和署名只读取此页的当前公开地址。其余页面不会自动加入导航。

## 公开读取、搜索与页面

普通文章存在下一页时，首页通过“查看更多文章”进入 `/?page=2`，首屏无分页条。公共导航只请求前 15 个公开标签，手机抽屉取前 12 个。首页单独使用 `featured_only=true` 分页获取全部公开推荐标签，其他分类类型传入该筛选返回 422。标签总览与标签归档按需读取完整标签云。

`app/db/repositories/public_blog.py` 是独立只读模型，`app/services/public_blog.py` 负责呈现与错误分类，`app/domains/blog/public_router.py` 只处理协议，使用独立匿名依赖。公开 DTO 单独定义在 `public_schemas.py`，排除状态、revision、删除时间、内部资产 ID、原始 Markdown 和内部文章 ID。字段及方法的机器权威来源仍为根 OpenAPI。

| 接口 | 用途 |
| --- | --- |
| `GET /api/v1/blog/home` | 公开首页聚合数据：按首次发布时间倒序返回最新 1 篇置顶、最新至多 2 篇推荐及普通类型最新文章分页（默认 9 条），缺位不自动补位 |
| `GET /api/v1/blog/posts` | 分页文章列表，默认 12 条、最多 100 条；page 从 1 开始，最大 1000000 |
| `GET /api/v1/blog/pages` | 分页列出公开单页面当前地址和更新时间，每页 100 项 |
| `GET /api/v1/blog/pages/{slug}` | 仅按当前地址读取公开单页面，隐藏、回收与不存在均返回 404 |
| `GET /api/v1/blog/page-location` | 省略 slug 查询关于入口，传入 slug 解析历史地址，不可见时返回空值。Web 在输出 HTML 前执行 301 |
| `GET /api/v1/blog/posts/{slug}` | 公开文章详情、安全渲染 HTML、同分类相邻上下篇（无分类回退全站）、至多 3 篇相关阅读与至多 6 篇右侧“同类文章”（严格排除当前文、上下篇与相关阅读，同分类优先且不区分文章类型，按当前文章 slug 固定哈希排序），不存在、隐藏、软删除统一 404 |
| `GET /api/v1/blog/taxonomy/{kind}` | 分页分类或标签及公开文章计数，kind 为 categories/tags；`kind=categories` 支持可选 `include_empty=true` 返回含 0 篇公开文章的全部后台分类（默认 `false` 仅返回有关联公开文章的分类）；`kind=tags` 支持可选 `category` 筛选该分类下相关标签并按分类内公开文章数倒序返回（传 `include_empty=true` 返回 422） |
| `GET /api/v1/blog/taxonomy/{kind}/{slug}` | 单个公开分类或标签；后台存在的分类即使公开文章数为 0 也返回 200（`post_count=0`），不存在的分类及没有关联公开文章的标签返回 404 |
| `GET /api/v1/blog/taxonomy/categories/{slug}/recommendations` | 分类页“跨栏推荐”公开文章（默认 6 篇，上限 12 篇）：严格排除当前分类，优先普通长尾文章、与当前分类共享标签的跨分类文章及有分类归属文章，同层级按当前分类 slug 与北京时间 ISO 周数做确定性 MD5 哈希轮换（一周内稳定、每周一自动换新），不存在的分类返回 404 |

列表接受 q、category、tag，筛选组合为交集。q 去除首尾空白后对标题和摘要执行大小写不敏感的字面包含搜索，最大 100 字符；SQLAlchemy 自动转义通配符并使用绑定参数，百分号和下划线不成为查询通配符，不检索正文。暂不引入全文搜索引擎或新的索引迁移。

列表、计数、详情、分类标签以及站点地图每次读取均过滤 public 且 deleted_at 为空。详情查询复用同一可见性过滤，在数据库侧按 `(published_at, id)` 全库计算同分类相邻的 `prev_post`（更新）与 `next_post`（更早，无分类文章回退全站），按“非相邻文章优先 -> 共同标签数倒序 -> 同分类优先 -> 首次发布时间倒序 -> ID 倒序”取至多 3 篇 `related_posts`（非相邻公开文章不足 3 篇时自动按同等相关性顺序补回相邻文章），并严格排除当前文章、上下篇与相关阅读后，按“同分类优先（同分类内不区分置顶/推荐/普通）-> 跨分类补位时共享标签数倒序 -> 按当前文章 slug 固定 MD5 哈希升序 -> ID 升序”计算至多 6 篇轻量 `sidebar_posts` 供详情页右侧目录下方展示，与正文一并批量装配分类、标签与封面后返回。列表不加载 Markdown，分类标签和封面使用批量查询，避免逐文章加载。数据库失败映射 503，失败与空数据严格区分；公开 API 的正常响应和已处理错误均设置 no-store。不能把运行前未执行内容表迁移的故障解释为暂无文章。

Web 路由为 `/`、`/posts/{slug}`、`/archives`、`/categories/{slug}`、`/tags`、`/tags/{slug}`、`/{slug}`、`/search?q=...` 与 `/rss.xml`，page 参数承载分页（含 `/tags?page=N`）。超过已有页数的后续页返回不存在，首页及空分类第 1 页正常显示空态提示。分类和标签页按名称自动生成标题与描述。

顶部导航与手机抽屉从首页开始，末尾仅在关于页公开时显示关于。中间通过 `include_empty=true` 分页读取全部后台文章分类（含 0 篇公开文章分类），按后端 `sort_order ASC, name ASC, id ASC` 完整展示不做数量截断。站点地图继续默认调用 `include_empty=false` 仅导出有关联公开文章的分类和标签。首页标签区优先展示全部 `is_featured` 为真的公开标签（不截断），若全站无推荐公开标签则按排序兜底展示前 12 个公开标签。分类页右侧栏依次展示“文章分类”（仅展示 `post_count > 0` 的公开分类、按后台排序固定位置并高亮当前分类）、“相关标签”（仅展示当前分类下关联的标签，按本分类公开文章数倒序，至多 12 个，无关联标签时隐藏）与“跨栏推荐”（调用 `/api/v1/blog/taxonomy/categories/{slug}/recommendations` 展示至多 6 篇按周轮换的跨分类公开文章，无则隐藏）。手机抽屉继续按排序展示前 12 个公开标签。

## 归档与历史地址

`/archives` 对全部公开文章分页，不按置顶或推荐类型截断。文章、分类和标签不保存后台手动 SEO 覆盖或专题编排，所有元信息均由已有业务字段自动生成。

`taxonomy_addresses` 以类型和标识为联合主键，记录原始归属。写操作在内容锁内登记，允许同一对象改回旧址，删除后原地址保持占用。`GET /api/v1/blog/taxonomy-location/{kind}/{slug}` 仅为可见的历史目标返回当前标识。Web 代理在 HTML 输出前以 301 保留查询参数。查询故障返回 503。

## SEO 与缓存边界

- 根布局维护公开 origin、站点标题模板、默认描述和 RSS 自动发现。各阅读页生成独立 canonical 时显式保留 RSS 类型链接。导航品牌取站点名称和公开地址的 host。搜索页 noindex，robots 保留抓取能力让搜索引擎读取 noindex。
- `/rss.xml` 每页读取 20 篇，按首次发布时间和 ID 倒序，保留文章绝对地址作为 GUID。通过 `prev` 和 `next` 访问历史页，越界返回 404，读取失败返回 503。`pubDate` 保留首次发布时间，`atom:updated` 记录更新。`dc:creator` 仅输出公开笔名，分类和标签按名称去重写入 `category`，封面及缩略图通过 Media RSS 输出绝对地址。摘要按纯文本展示，先处理 HTML 字符再转义外层 XML，不输出正文。
- 文章、分类和标签的搜索标题与描述均由已有标题、摘要（含自动提取摘要）及名称模板自动生成。Open Graph 与 Twitter Card 依次选用文章封面、站点 Logo 或站内品牌图。首页提供 `WebSite` 和 `Blog`，列表提供 `CollectionPage` 和 `ItemList`，文章提供 `BlogPosting` 与 `BreadcrumbList`。单页面使用 `WebPage`，公开关于页有署名时使用 `ProfilePage`。作者标识固定为根地址加 `#author`，仅在关于页公开时关联其当前网址。无公开署名不输出作者，不读取管理员资料。
- 文章首发时 `content_updated_at` 与 `published_at` 一致。标题、摘要、正文或封面变化才刷新内容时间。后台 `updated_at` 继续反映写操作。公开接口的 `updated_at` 投影自 `content_updated_at`，供阅读页、结构化数据、分享、RSS 与站点地图共同使用。`20261220_02` 用旧记录时间回填，无法还原历史操作类型。
- 非生产运行、非 HTTPS 或未显式设置 `WEB_INDEXING=true` 时，根页面元信息禁止索引。搜索、空分类和空归档不受允许索引选项覆盖。公开阅读与索引状态独立。爬虫、度量和通知操作见[发布手册](../operations/release-and-rollback.md)。
- 文章详情和 Metadata 使用相同请求级读取函数；Next.js 16 params 按 Promise 解包。标题使用根模板，不重复拼接站点名称。JSON-LD 序列化转义小于号及行分隔符，避免文章标题闭合 script；不伪造作者信息。
- `htmlLimitedBots: /.*/` 关闭流式 Metadata，对所有访问方先完成元信息和内容可见性检查，减少已输出成功状态后才判断文章不存在的风险。动态 HTTP 状态行为仍须通过获授权的浏览器或构建验收确认。
- Server Components 使用生成 SDK 的 Axios 客户端，具有 10 秒请求超时，不跟随重定向，不转发读者或管理员 Cookie。React cache 仅在本次服务端渲染内去重，不启用跨请求正文缓存、ISR 或 Redis 内容缓存。阅读链接使用原生文档导航，不预取或复用 RSC 历史内容；已下载页面及第三方副本不具备远程撤回能力。
- `/sitemap.xml` 列出根目录分片 `/sitemap-{kind}-{page}.xml`，由代理改写到内部读取路由，直接访问旧分片返回 301。每片读取至多 100 条记录，排除空分类和空标签。第一片列出首页，有文章时包含归档和标签总览。文章可附封面图片，文章与单页面的 `lastmod` 使用公开时间。索引最多 50000 个分片，超限或依赖失败明确返回 503，分片不存在返回 404。
- 站点配置失败不使用示例品牌或空内容，进入中文错误边界；根布局失败使用独立 global-error 保证最低限度可恢复操作。部署前必须配置正式 WEB_PUBLIC_ORIGIN。

## 迁移与验证边界

`20261219_02` 接续 `20261219_01`，新增可空的 `posts.generated_summary`。在线迁移按主键每批读取至多 25 篇，为缺少手写摘要的旧文生成摘要，保留原文、可见性、时间和修订号。`20261222_01` 接续 `20261220_02`，前向删除 `posts.seo`、`categories.seo`、`tags.seo`、`categories.share_asset_id`、`tags.share_asset_id` 及对应检查约束，保留 `assets.width/height`、`posts.content_updated_at` 与 `taxonomy_addresses`。迁移执行与备份核对见[写作手册](../operations/blog-writing.md)。

增量迁移 `20260909_01` 基于 `20260829_01` 增加五张表，不重建旧迁移。增量迁移 `20261215_01` 基于 `20260909_01` 为 `assets` 增加可空缩略图列（`thumb_file_key`、`thumb_url`、`thumb_file_size`），供公开文章摘要与详情返回 `cover_thumb_url` 并支持全站封面 `2.35:1` 比例及 PC/移动端分端按需加载。增量迁移 `20261216_01` 基于 `20261215_01` 在 `system_settings` 中初始化 `ai` 配置分组，用于后台配置第三方 OpenAI 兼容生图接口与提示词模板。增量迁移 `20261216_02` 基于 `20261216_01` 为 `categories` 表新增可空 `color_theme` 列与受控取值检查约束，供后台分类管理指定 6 套预设配色并在公开接口透出。增量迁移 `20261217_01` 基于 `20261216_02` 为 `posts` 表新增 `post_type` 列（默认 `normal`）、`ck_posts_post_type` 检查约束与 `ix_posts_type_reading` 复合索引，支撑后台类型筛选切换与公开首页按类型分栏读取。增量迁移 `20261217_02` 基于 `20261217_01` 为 `categories` 与 `tags` 表新增 `sort_order` 排序列（默认 `0`）、范围检查约束与排序索引，并为 `tags` 表新增 `is_featured` 首页推荐列（默认 `false`）与推荐排序复合索引。增量迁移 `20261224_01` 基于 `20261222_01` 在 `system_settings` 中初始化 `open_api` 配置分组，支撑外部内容开放接口开关、单密钥 HMAC 摘要存储与图床域名白名单。内容表降级入口明确拒绝自动删表，已有文章后采用前向修复或经授权的数据库及图片备份恢复。

Backend 安全规则、API 权限、数据库生命周期与并发，以及 Admin 关键交互已有测试源码。默认只运行项目轻量门禁；pytest、Vitest、数据库迁移、构建和浏览器验证必须按本次任务授权执行。测试源码和静态检查不能证明真实写作链路、迁移或页面体验通过。
