# 博客后台启用与写作

## 当前范围

后台提供文章、分类标签、Markdown 预览、图片与回收站管理。公开文章接口和访客阅读页面已接入：配置并启动 Backend/Web 后，公开且未删除文章可从首页与 `/posts/{slug}` 访问，分类标签与标题摘要搜索同步读取公开内容。代码已接入不代表数据库迁移、真实写作或浏览器验收已经执行，启用前仍须完成下文环境步骤。

以下步骤由操作人员在本机执行，命令逐条运行并核对结果。已有本地环境不需要重新创建数据库、管理员或覆盖 `.env`。项目路径为 `E:\fastapi\pinjie-fullstack-blog`。

## 一次性启用

1. 先停止自己正在运行的 Backend 开发终端，核对 `apps/backend/.env` 的目标是博客开发库 `pinjie_blog_dev`。有需要保留的数据时，先按 [数据库备份恢复手册](database-backup-restore.md) 备份数据库与图片。不要将密码、密钥粘贴到终端命令、聊天或 Git。
2. 同步锁定依赖：

   ```powershell
   Set-Location E:\fastapi\pinjie-fullstack-blog
   pnpm install --frozen-lockfile
   Set-Location apps\backend
   uv sync --locked
   ```

3. 核对当前迁移，确认目标库后执行升级，再核对版本：

   ```powershell
   uv run alembic current
   uv run alembic upgrade head
   uv run alembic current
   ```

   以 `uv run alembic heads` 的唯一版本为升级目标。文章初始迁移之后还包括缩略图、AI 设置、分类配色、文章类型、排序推荐及生图核对记录（`20261219_01`）。`alembic upgrade` 使用 `.env` 数据库，命令本身不会要求输入确认库名。任何失败先排障，不执行 downgrade、删表或重建库。

4. 查看权限目录差异：

   ```powershell
   uv run python -m scripts.sync_permissions --check --confirm-database pinjie_blog_dev
   ```

   核对文章、分类、标签及 `settings:ai:read`、`settings:ai:update` 等权限。目录版本更新也可能使原权限计入 changed。检测到差异时脚本退出码为 1。若有数据库连接或执行异常，先修复异常。

5. 若 `missing`、`changed` 和 `obsolete` 都为零，跳过权限写入。存在差异时，核对变更并取得权限同步授权后再执行以下命令：

   ```powershell
   uv run python -m scripts.sync_permissions --apply --confirm-database pinjie_blog_dev
   uv run python -m scripts.sync_permissions --check --confirm-database pinjie_blog_dev
   ```

   最后应无目录差异。沿用已有超级管理员，不重复创建或重置密码；普通管理员需要由已有权限管理功能显式分配所需内容权限。重新登录后台以刷新菜单与权限信息。

## 可选的 AI 封面

1. 启用前确认服务商可以接收文章标题、摘要、分类与截取后的正文。将独立随机主密钥 `SETTINGS_ENCRYPTION_KEY` 安全注入 Backend，至少 32 个 UTF-8 字节，与数据库分开保管。重启 Backend 后在系统设置填写可信的 HTTPS 地址和 API Key，测试模型或手动填写模型 ID，保存并启用。切换接口地址时需重新输入对应密钥才能测试或启用。若暂时没有新密钥，先清除旧密钥并保持停用，再保存新地址。
2. `AI_IMAGE_TIMEOUT_SECONDS` 默认 90 秒，覆盖生成和下载。内置 Admin Nginx 读取上限 120 秒，外层代理也需留足时间。`AI_ALLOW_PRIVATE_NETWORK` 保持默认关闭，只有明确批准的内网服务才单独评估。
3. 在文章编辑器检查提示词和尺寸后生成。生成与保存文章是独立操作，预览后选择采用，再保存文章。每次主动重新生成均可能计费。
4. 超时或断线时保留操作编号，选择“核对生成结果”。同一标签页刷新后可再次打开弹窗。`pending` 时继续等待，`succeeded` 可找回图片，`removed` 表示资产已删除。`unknown` 或未找到记录时先比对服务商任务、账单和本站资产，确认后才结束核对并决定是否重新生成。查询只读本地记录，无法代替服务商对账。
5. 关闭标签页可能丢失本地编号。保留的编号可由原管理员通过 `GET /api/v1/admin/blog/cover/generations/{operation_id}` 核对。丢失编号时按请求时间核查审计与生图记录，禁止盲目重发。

## 日常启动

已有数据库和管理员时，在 VS Code 按 [本地运行指南的日常启动](local-dev-environment.md#六日常启动)运行 Redis 和三端。使用现有管理员登录 [后台文章管理](http://127.0.0.1:3002/blog/posts)，用 [公开博客](http://127.0.0.1:3000/)检查发布结果。

## 写作操作

1. 按需创建分类、标签，也可以都不选。
2. 进入“写文章”，填写标题、固定网址标识和 Markdown，可选摘要与封面。工具栏支持插入图片和代码块，预览由 Backend 渲染。
3. 点击“发布”后文章才保存；关闭或离开未保存页面会提示。发布失败保留输入，没有自动草稿恢复功能。
4. 编辑文章点击“保存”立即更新当前内容，保持原公开或隐藏状态。网址标识与首次发布时间保持不变。
5. 列表可切换公开/隐藏，按分类、标签和北京时间日期筛选。删除需确认；回收站支持单条、批量恢复，恢复后隐藏，再单独公开。
6. 删除分类或标签先查看目标与受影响文章数，确认后解除关联并删除。文章保留，其他标签保留，回收站里的关联也同步处理。

图片上传即保存为独立资产。隐藏、删除文章不撤销已知图片直链；在用图片不能从资产列表删除。取消写作后未引用图片可人工清理。图片更换和引用规则见 [博客内容架构](../architecture/blog-content.md)。

## 常见情况

| 情况 | 处理 |
| --- | --- |
| 接口提示数据表不存在或内容服务不可用 | 先核对数据库与迁移版本，不重复发布，不清空数据库 |
| 后台没有内容菜单或提示权限不足 | 核对权限目录同步，重新登录；检查账号实际权限 |
| 保存返回 412 | 保留当前文字，再重新加载文章核对；不要循环提交旧数据 |
| 分类标签删除返回 412 | 取消原确认，重新预览影响再决定 |
| 图片删除返回 409 | 先从包括回收站在内的文章解除引用并保存，再决定是否删除图片 |
| Markdown 图片保存被拒绝 | 通过文章上传按钮插入本站图片，正文不支持外站图片 |

完成上述启用后，可人工检查“写作、上传、发布、编辑、隐藏、删除、恢复”。数据库版本和权限核对只适用于当前目标库。正式上线前另行明确专项验证与发布部署范围。
