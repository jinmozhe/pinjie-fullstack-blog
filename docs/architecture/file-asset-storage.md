# 文件与多媒体资产存储架构

## 1. 适用范围

本文说明本博客统一文件资产能力的领域边界、存储流程、安全策略和一致性语义。当前实现提供本地磁盘驱动；后续云对象存储扩展须保持同一 `StorageProvider` 契约。

## 2. 组件与职责

| 组件 | 职责 |
| --- | --- |
| `app/domains/assets/` | 声明上传、分页查询、删除的 HTTP 契约与资产 Schema |
| `app/services/assets.py` | 执行场景策略、主体授权、去重、元数据事务和删除补偿 |
| `app/services/storage/` | 定义存储端口并实现本地文件的暂存、图片转 WebP 优化、提交、恢复和清理 |
| `app/db/models/asset.py` | 保存资产主体、存储键、真实 MIME、大小、哈希、URL 与场景 |
| Admin/Web 上传组件 | 选择文件、调用双域上传端点、回填站内资源路径并展示结果 |

Router 不处理文件系统或数据库事务。Repository 只读写资产元数据，文件副作用由 Service 通过存储端口编排。

## 3. 上传流程

1. `/api/v1/assets/upload` 根据精确 `Origin` 选择 Web 或 Admin Cookie Profile。
2. 依赖层验证访问 Cookie、权威会话、CSRF Cookie/Header 配对和 Session 中的 CSRF 摘要。
3. Service 校验受控 `scene`、扩展名、场景体积上限和上传主体可用场景。
4. 本地驱动以 64 KiB 分块在线程池读取，计算 SHA-256，并通过 Magic Number 与 OOXML ZIP 结构探测真实类型。对 `avatar`、`article`、`product` 场景的静态图片（JPEG、PNG、WebP），在受并发信号量与排队超时保护的线程池中执行完整解码、防解压缩炸弹校验、EXIF 方向固化、有效透明通道检测、sRGB 规范化、按场景只缩不放等比缩放及无 EXIF 的阶梯质量 WebP 编码，最终以压缩后的 WebP 主图字节重新计算大小与 SHA-256；对配置了缩略图规格且主图宽度超过 `720px` 的场景（`article`、`product`），同步派生 `720px` 宽的 `*_thumb.webp` 缩略图；`article` 场景的 GIF 动图保持原样透传。
5. 主图与可选缩略图先写入私有 staging，完成 `fsync` 后以 `os.replace` 原子提交到公开根目录；任一步骤失败回滚已提交文件。
6. 元数据（含可选 `thumb_file_key`、`thumb_url`、`thumb_file_size`）写入 PostgreSQL。确认事务失败时补偿删除本次新写的主图与缩略图。若提交结果未知则保留文件，按日志中的资产 ID 与数据库记录核对后再处理。AI 生图在资产事务内完成操作确认和成功审计，命中重复资产时也执行确认，不清理既有文件。
7. 返回 `/static/uploads/{scene}/{YYYYMMDD}/{hash}_{uuid}.{ext}` 主图站内路径（静态图片场景统一输出 `.webp`）及可选缩略图路径 `/static/uploads/{scene}/{YYYYMMDD}/{hash}_{uuid}_thumb.webp`。

同一上传主体、场景和 SHA-256 哈希命中唯一约束时复用已有资产。去重不跨主体，避免共享物理对象导致授权和删除引用不明确。

## 4. 本地目录与持久卷

本地开发默认公开根为 `apps/backend/uploads`。生产容器使用以下布局：

```text
/app/storage/
├── uploads/
│   └── {scene}/{YYYYMMDD}/{hash}_{uuid}.{ext}
├── .uploads-staging/
└── .uploads-trash/
```

生产命名卷挂载 `/app/storage`，`UPLOAD_LOCAL_ROOT` 为 `/app/storage/uploads`。staging、trash 和公开文件因此位于同一文件系统，原子移动不会跨卷；FastAPI 只挂载 `uploads/`，两个私有目录不进入静态路由。

## 5. 场景与安全边界

- `avatar`：JPEG、PNG、WebP，原图最多 10 MB，自动缩放至最大 `400x400` 并转为无 EXIF 的 WebP（目标预算 60 KB）。
- `article`：JPEG、PNG、WebP 原图最多 20 MB，主图自动缩放至最大 `1600x3200` 并转为无 EXIF 的 WebP（目标预算 500 KB），宽于 `720px` 时同步派生 `720px` 宽 WebP 缩略图（目标预算 60 KB）；GIF 动图最多 5 MB，保持原样透传。
- `product`：JPEG、PNG、WebP，原图最多 20 MB，主图自动缩放至最大 `1440x1440` 并转为无 EXIF 的 WebP（目标预算 400 KB），宽于 `720px` 时同步派生 `720px` 宽 WebP 缩略图（目标预算 60 KB）。
- `document`：PDF、DOC、DOCX、XLS、XLSX，最多 30 MB。
- `attachment` 与 `temp`：受全局扩展名和总大小上限控制。
- Web 用户只允许 `avatar`、`attachment` 和 `temp`；Admin 可以使用全部场景。
- SVG 始终不在默认白名单中，避免同源静态脚本执行风险。
- 客户端声明的 `Content-Type` 不作为信任来源，响应带 `X-Content-Type-Options: nosniff`。
- 文件名只保存为元数据；落盘键由场景、日期、哈希和 UUID 生成，禁止使用原始路径。

## 6. 删除一致性

管理员单条或批量删除资产必须具有 `assets:delete` 权限并写审计事件。两类物理硬删除在 Admin 统一使用标准警告弹窗确认操作者意图，Backend 校验管理员会话、权限和 CSRF，不提供或消费密码二次确认 Token。批量请求每次接受 1 至 100 个唯一资产 ID，Repository 按 UUID 固定顺序锁定全部目标；任一目标缺失时整批拒绝。

Service 使用同一套补偿编排处理单删和批量删除：

1. 在同一数据库事务中锁定并验证全部目标，建立批量审计意图。
2. 依次把每个公开文件原子移动到私有 trash，并记录恢复所需句柄。
3. 全部文件暂存成功后删除对应元数据并提交数据库与审计结果。
4. 文件暂存、数据库写入或提交前审计失败时，按相反顺序恢复已经暂存的文件并回滚数据库。
5. 数据库提交成功后逐个清理 trash；清理失败不翻转已提交结果，保留私有残留并记录可定位的 Critical 日志供运维核查。

恢复失败时返回需要人工核查的存储错误并记录目标资产，禁止返回假成功或静默重试整个删除请求。

## 7. 头像资产引用

用户头像通过 `PUT /api/v1/users/me/avatar` 绑定已上传的 `avatar` 场景资产。Backend 在事务内锁定用户和目标资产，并确认资产上传主体是当前用户、场景为 `avatar` 且 URL 属于受控上传路径；客户端不能直接写入任意头像 URL。`asset_id=null` 只解除绑定，不删除资产文件或元数据。

资产硬删除前会查询 `users.avatar` 和 `admins.avatar` 的引用。只要仍被任一用户或管理员引用，单条和批量删除均返回 `409`，不移动文件、不删除元数据。更换或移除头像产生的未引用旧资产由管理员按现有资产清理流程处理。

## 8. 文章和单页面资产引用

文章分享图复用 `post_assets` 引用保护，分类和标签分享图各自使用 `share_asset_id` 外键。保存时校验管理员上传的本站文章图片并锁定资产。删除资产前检查上述引用。新转码的主图将真实像素宽高存入 `assets.width` 与 `assets.height`，预览和公开正文按图片路径批量读取并预留空间。没有尺寸记录的既有图片保留原有自适应显示。

单页面复用管理员 `article` 图片。`page_assets` 根据服务端解析后的图片路径维护，保存时按 ID 排序锁定新旧图片。资产单删和批量删除同时检查单页面引用，隐藏与回收站仍受保护。所有内容解除引用后才允许人工清理，页面不可见不撤销已知静态文件直链。

文章正文与封面引用保存在 `post_assets`。资产单条及批量删除在锁定目标后检查文章引用，公开、隐藏和回收站中的文章均受保护；被引用时返回 409，不进入文件暂存删除。文章保存与资产删除使用同一资产行锁和数据库外键约束，避免保存成功后图片被并发删除。

文章隐藏、软删除不解除图片引用，也不撤销已知静态图片直链。未提交文章的图片上传独立于文章发布，放弃写作后的未引用资产由管理员人工清理。详细机制见 [博客内容架构](blog-content.md)。

## 9. 扩展边界

站点 LOGO 等固定系统配置媒体不属于统一文件资产。它们没有上传主体、业务场景、资产列表和去重生命周期，使用独立 `settings-media` 目录、固定槽位、设置权限和操作清单恢复机制，详见[系统设置架构](system-settings.md)。禁止为复用上传页面而把配置媒体写入 `assets` 表。

新增 S3、OSS、COS 或 MinIO 驱动时必须实现同等的暂存/确认、存在检查、删除恢复或等价补偿语义，并通过专项计划说明幂等、结果未知、公开 URL、权限、加密、保留期和故障恢复。禁止在配置中声明未实现驱动后静默回退本地磁盘。
