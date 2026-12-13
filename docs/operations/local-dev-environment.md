# Windows 与 VS Code 本地运行指南

> 文档归属：`docs/operations/local-dev-environment.md`
> 适用仓库：独立博客 `pinjie-fullstack-blog`
> 架构决策：[ADR 0003：本地开发环境架构决策](../adr/0003-本地开发环境架构决策.md)
> 延伸阅读：[uv 使用指南](uv使用指南.md)；[pnpm 使用指南](pnpm使用指南.md)

根与三端 `.env` 的职责、VS Code 工作区方式和 Backend 的标准启动顺序见[环境变量分层与 Backend 本地运行手册](environment-variables-and-backend-local-run.md)。

## 一、最终方案

本地开发采用“本机应用进程 + 本机 PostgreSQL + Docker Desktop Redis”：

```text
Windows 本机
├── Backend：uv + 标准 CPython 3.14 + 项目 .venv，127.0.0.1:18169
├── Web：pnpm + Next.js，127.0.0.1:3000
├── Admin：pnpm + Umi Max，127.0.0.1:3002
└── PostgreSQL：本机服务，端口 5432

Docker Desktop
└── Redis 8.10.0：根目录 compose.yml，宿主端口 6382（容器内 6379）
```

Anaconda 或 Miniconda 不属于本项目的前置依赖。日常后端命令统一使用 `uv sync` 和 `uv run`，不要在主流程中混用 Conda 环境。

博客 Compose 使用独立项目名 `pinjie-fullstack-blog-local` 和独立 Redis 卷。浏览器统一使用 `127.0.0.1`，与 Backend 的精确 Origin 配置一致。该端口安排避开同机服务使用的 `18168`、`3001` 和 `6381`。已有依赖、开发库和管理员的工作区直接从[日常启动](#六日常启动)开始。

## 二、本地与生产环境区别

博客尚未配置生产目标。生产容器端口为 Backend `8100`、Web `3100`、Admin `3101`。同一服务器按项目分配宿主映射端口，并将映射地址配置为 OpenResty 的代理上游。

以下是保留的 Linux x86_64 / 1Panel 部署参考拓扑，其中 8100/3100/3101 是该项目示例宿主映射端口，实际部署必须按博客发布计划重新核对：

```text
1Panel
├── OpenResty
│   ├── api.yourdomain.com   → 127.0.0.1:8100
│   ├── admin.yourdomain.com → 127.0.0.1:3101
│   └── www.yourdomain.com   → 127.0.0.1:3100
├── 共享 PostgreSQL 18.4：每项目独立数据库、角色和密码
├── 共享 Redis 8.10.0：每项目独立逻辑库编号；高隔离场景使用独立 ACL 用户
└── 项目 Compose：backend、web、admin 和可选日志消费者
```

| 维度 | 本地开发 | 生产环境 |
| --- | --- | --- |
| 应用运行方式 | Windows 本机进程 | Docker 应用容器 |
| PostgreSQL | 本机安装，`localhost:5432` | 1Panel 共享 PostgreSQL 18.4，通过外部网络访问 |
| Redis | Docker Desktop，`127.0.0.1:6382` | 1Panel 共享 Redis 8.10.0，通过外部网络访问 |
| HTTP 入口 | 直接访问 `127.0.0.1` | OpenResty 域名反向代理 |
| TLS | 不启用 | 1Panel 自动管理证书 |
| 环境变量 | 应用目录内本地文件 | 1Panel 或 Compose 注入 |
| 数据用途 | 开发和自动化测试 | 真实业务数据 |

生产 Backend 和可选日志消费者同时接入项目默认网络与外部 `1panel-network`，通过 `postgresql:5432` 和 `redis:6379` 访问共享服务；容器内连接地址不能使用 `localhost`。共享实例的项目隔离和生产迁移步骤见 [1Panel 单机生产运行手册](1panel-production-runbook.md)。

## 三、方案对比

### 方案 A：PostgreSQL 与 Redis 全部使用 Docker

```text
Docker Desktop
├── PostgreSQL 容器
└── Redis 容器

Windows 本机
├── Backend
├── Web
└── Admin
```

优点：数据库隔离完整，版本容易锁定，新人环境容易复制。

缺点：与本机 PostgreSQL 和生产单实例多数据库模式存在额外差异，需要管理独立端口、连接和数据卷。当前 `compose.yml` 没有 PostgreSQL 服务，不能直接使用此方案。

### 方案 B：本机 PostgreSQL、Docker Redis、应用本机运行（采用）

优点：本地与生产都采用 PostgreSQL 单实例多数据库思路；后端和前端热重载、调试路径短；Compose 只管理 Redis，职责清晰。

缺点：开发者需要维护本机 PostgreSQL 服务；删除项目时需要单独确认并删除数据库和用户。

### 方案 C：完整 Dev Container

优点：工具链和系统依赖隔离最彻底。

缺点：全栈 Monorepo 在 Windows 上的挂载、热重载、多端口调试和 IDE 集成更复杂，当前阶段不采用。

## 四、前置条件

安装并确认以下工具可用：

| 工具 | 要求 | 用途 |
| --- | --- | --- |
| Git | 当前稳定版本 | 版本控制 |
| uv | 当前稳定版本 | Python、虚拟环境和后端依赖 |
| Node.js | 24 或更高版本 | 前端运行时，使用当前 Active LTS 或后续受支持版本 |
| pnpm | 11.17.0 或更高的 11.x | Monorepo 依赖管理，与根 `packageManager` 保持一致 |
| PostgreSQL | 主版本尽量与生产一致 | 本地数据库 |
| Docker Desktop | 包含 Docker Compose | 本地 Redis |

在 PowerShell 中检查：

```powershell
git --version
uv --version
node --version
pnpm --version
psql --version
docker version
docker compose version
```

如果 Docker Desktop 尚未启动，先启动并等待引擎进入 Running 状态。

## 五、首次初始化

新工作区先用 VS Code 打开仓库文件夹，在集成终端选择 PowerShell。以下首次初始化命令默认从仓库根目录执行。已有环境只补齐缺失项。

### 1. 安装前端依赖

```powershell
pnpm install --frozen-lockfile
```

pnpm workspace 只在仓库根目录维护一份 `pnpm-lock.yaml`，不要进入各应用分别生成锁文件。

### 2. 初始化后端 Python 环境

```powershell
Set-Location apps/backend
uv sync --locked
Set-Location ../..
```

- 按现有 `.python-version` 安装标准 CPython，不修改锁定版本，不使用 free-threaded `3.14t`。
- `uv sync` 默认创建 `apps/backend/.venv` 并同步项目依赖。
- `uv run` 后续直接在该项目环境中运行命令，无需手动激活。
- 如果当前 PowerShell 自动激活了 Conda base 环境，可以先执行 `conda deactivate`，或新开一个未激活 Conda 的 PowerShell。

使用 `uv run python -c "import sys; assert sys.version_info[:2] == (3, 14); print(sys.version)"` 确认实际解释器。生产由 Backend 容器携带 Python，1Panel 宿主机 Python 版本不参与本项目运行时选择。

### 3. 初始化本机 PostgreSQL

先确认 PostgreSQL Windows 服务已经启动，然后使用管理员账号连接：

```powershell
psql -U postgres
```

在 `psql` 中执行一次：

```sql
CREATE USER pinjie_blog WITH PASSWORD 'your_local_password';
CREATE DATABASE pinjie_blog_dev OWNER pinjie_blog;
CREATE USER pinjie_blog_test WITH PASSWORD 'your_test_password' CREATEDB;
CREATE DATABASE pinjie_blog_test OWNER pinjie_blog_test;
GRANT ALL PRIVILEGES ON DATABASE pinjie_blog_dev TO pinjie_blog;
GRANT ALL PRIVILEGES ON DATABASE pinjie_blog_test TO pinjie_blog_test;
```

`CREATEDB` 只授予本机测试角色，用于创建和删除名称以 `_test` 结尾的临时迁移与恢复数据库。开发角色和生产角色不需要该权限。

退出 `psql`：

```text
\q
```

真实本地密码只写入被 Git 忽略的 `.env`，不得写回 `.env.example` 或提交到仓库。

### 4. 创建应用环境变量文件

```powershell
if (-not (Test-Path apps/backend/.env)) {
    Copy-Item apps/backend/.env.example apps/backend/.env
}
if (-not (Test-Path apps/web/.env.local)) {
    Copy-Item apps/web/.env.example apps/web/.env.local
}
if (-not (Test-Path apps/admin/.env.local)) {
    Copy-Item apps/admin/.env.example apps/admin/.env.local
}
```

后端 `apps/backend/.env` 至少确认：

```dotenv
DATABASE_URL=postgresql+asyncpg://pinjie_blog:your_local_password@localhost:5432/pinjie_blog_dev
TEST_DATABASE_URL=postgresql+asyncpg://pinjie_blog_test:your_test_password@localhost:5432/pinjie_blog_test
REDIS_URL=redis://127.0.0.1:6382/0
TEST_REDIS_URL=redis://127.0.0.1:6382/15
WEB_ORIGINS=["http://127.0.0.1:3000"]
ADMIN_ORIGINS=["http://127.0.0.1:3002"]
```

前端公开变量会进入浏览器构建产物，禁止在 `NEXT_PUBLIC_` 或 `VITE_` 变量中保存密钥。

应用配置与四个独立认证密钥必须按[环境变量手册](environment-variables-and-backend-local-run.md)填写。运行前对新建的 `pinjie_blog_dev` 执行经确认的 Alembic 升级、权限同步和初始管理员创建；不要在每次启动时自动迁移。测试库创建、迁移及测试命令不在日常自动执行范围。

### 5. 启动 Redis

```powershell
docker compose up -d redis
docker compose ps
docker compose exec redis redis-cli ping
```

预期 Redis 返回：

```text
PONG
```

## 六、日常启动

在 VS Code 打开 `E:\fastapi\pinjie-fullstack-blog`，用“终端 → 新建终端”打开 PowerShell。仓库根目录已提供统一编排脚本 `scripts/start-local.mjs`（配套 PowerShell 入口 `scripts/start-local.ps1`），只在当前子进程注入默认端口和 Origin，不会改写 `apps/backend/.env` 中的数据库连接与密钥。

### 一键全端启动（推荐）

在仓库根目录执行一条命令即可在单终端内完成全链路启动：

```powershell
pnpm dev
```

执行顺序如下：

1. 自动检查 `18169`、`3002`、`3000` 端口是否空闲，检查 `apps/backend/.env` 及前端启动入口是否就绪。
2. 探测本机 PostgreSQL（`127.0.0.1:5432`，可通过环境变量 `LOCAL_PG_HOST` / `LOCAL_PG_PORT` 覆盖）是否处于监听状态；未启动时立即报错并提示检查服务。
3. 自动检测 Docker Engine，未启动时拉起 Docker Desktop 并等待引擎就绪，随后启动并探活博客 Redis（`6382`）。
4. 启动 Backend（`127.0.0.1:18169`）并轮询 `/health/ready` 确认就绪，再并行启动 Admin（`127.0.0.1:3002`）与 Web（`127.0.0.1:3000`），三端日志分别带 `[backend]`、`[admin]`、`[web]` 前缀。
5. 按一次 `Ctrl+C` 一键关闭本次启动的三端进程；若需要退出时一并停止博客 Redis，传入 `--stop-redis`：

```powershell
# 退出时自动停止博客 Redis 容器（保留数据卷）
pnpm dev -- --stop-redis

# 需要时显式执行迁移与权限同步后再一键启动三端（日常默认不自动改库）
pnpm dev -- --migrate --apply-permissions
```

### 分端快捷命令（按需单端排查）

需要分开观察单端日志或只启动某一端时，可在独立终端分别执行：

```powershell
# 终端一：自动拉起 Docker Desktop 与博客 Redis（6382），再启动 Backend（127.0.0.1:18169）
pnpm dev:backend

# 终端二：启动 Admin 管理后台（127.0.0.1:3002）
pnpm dev:admin

# 终端三：启动 Web 公开阅读站（127.0.0.1:3000）
pnpm dev:web
```

也可以在仓库根目录直接运行 PowerShell 脚本并按需传入开关（无参数默认执行 `all`）：

```powershell
# 一键全端或单端启动
.\scripts\start-local.ps1
.\scripts\start-local.ps1 backend
.\scripts\start-local.ps1 admin
.\scripts\start-local.ps1 web

# 需要时显式执行迁移或权限同步后再启动
.\scripts\start-local.ps1 all -Migrate -ApplyPermissions
.\scripts\start-local.ps1 backend -Migrate -ApplyPermissions

# 仅核对权限目录差异、跳过 Redis 或跳过本机 PostgreSQL 端口预检
.\scripts\start-local.ps1 backend -CheckPermissions
.\scripts\start-local.ps1 all -SkipRedis
.\scripts\start-local.ps1 all -SkipPgCheck
.\scripts\start-local.ps1 all -StopRedis
```

全部启动模式都会在启动前检测目标端口是否已被占用，避免端口冲突。需要排查单步问题时，可按下方手动分步命令执行。

### 准备终端：检查端口并启动 Redis

```powershell
Set-Location 'E:\fastapi\pinjie-fullstack-blog'
Get-NetTCPConnection -State Listen |
    Where-Object { $_.LocalPort -in 18169, 3002, 3000, 6382 } |
    Format-Table LocalAddress, LocalPort, OwningProcess

docker compose up -d redis
docker compose exec redis redis-cli ping
```

首次启动前，端口检查通常没有输出。若端口已被占用，先根据 `OwningProcess` 确认归属。Redis 返回 `PONG` 后继续。旧博客 Redis 容器更新端口时会沿用原来的命名卷。

### 终端一：启动 Backend

```powershell
Set-Location 'E:\fastapi\pinjie-fullstack-blog\apps\backend'
$env:REDIS_URL = 'redis://127.0.0.1:6382/0'
$env:WEB_ORIGINS = '["http://127.0.0.1:3000"]'
$env:ADMIN_ORIGINS = '["http://127.0.0.1:3002"]'
uv run --no-sync uvicorn app.main:app --reload --host 127.0.0.1 --port 18169
```

`--no-sync` 使用首次初始化时已安装的依赖。另开终端执行 `Invoke-RestMethod 'http://127.0.0.1:18169/health/ready'`，确认就绪后再启动两个前端。接口见 [Backend Swagger 文档](http://127.0.0.1:18169/docs)。

### 终端二：启动 Admin

```powershell
Set-Location 'E:\fastapi\pinjie-fullstack-blog'
$env:HOST = '127.0.0.1'
$env:PORT = '3002'
$env:BACKEND_INTERNAL_URL = 'http://127.0.0.1:18169'
node .\apps\admin\scripts\run-umi.mjs
```

打开 [Admin 文章管理](http://127.0.0.1:3002/blog/posts)，使用已有管理员账号登录。

### 终端三：启动 Web

```powershell
Set-Location 'E:\fastapi\pinjie-fullstack-blog\apps\web'
$env:BACKEND_INTERNAL_URL = 'http://127.0.0.1:18169'
$env:WEB_PUBLIC_ORIGIN = 'http://127.0.0.1:3000'
node .\node_modules\next\dist\bin\next dev --hostname 127.0.0.1 --port 3000
```

打开 [公开博客首页](http://127.0.0.1:3000/)。两个前端命令直接使用工作区已安装的开发入口，依赖仍通过根目录的 pnpm workspace 管理。首次安装或依赖异常时，在 VS Code 交互终端执行 `pnpm install --frozen-lockfile`。

### 停止本次运行

使用 `pnpm dev` 一键启动时，在终端按一次 `Ctrl+C` 即可同时停止三端；若启动时带了 `--stop-redis` 参数，退出时会一并停止博客 Redis。使用分端或手动命令启动时，在三个应用终端各按一次 `Ctrl+C`。如需手动停止博客 Redis，在仓库根目录执行 `docker compose stop redis`，数据卷会保留。

## 七、常用维护命令

### 后端

```powershell
Set-Location apps/backend
uv sync --locked
uv run ruff check .
uv run ruff format --check .
uv run mypy app
```

pytest、测试数据库迁移和测试 Redis 不属于日常自动检查。只有用户在当前任务中明确授权 Backend 测试时才运行被点名的测试范围。

新增依赖：

```powershell
uv add package-name
uv add --dev package-name
```

### 前端

```powershell
pnpm lint
pnpm lint:md
pnpm typecheck
```

### Redis

查看状态和日志：

```powershell
docker compose ps
docker compose logs redis
```

停止 Redis 但保留容器：

```powershell
docker compose stop redis
```

删除本项目 Redis 容器并保留命名数据卷：

```powershell
docker compose down
```

日常操作不要使用 `docker compose down -v`，该命令会删除 Redis 数据卷。

## 八、数据与迁移边界

正常开发过程中，本地测试数据不迁移到生产环境：

- 表结构通过 Alembic 迁移文件同步。
- 初始基础数据通过种子脚本填充。
- 生产数据不得下载到普通本地开发环境。

确需迁移指定的非敏感基础数据时，先确认表范围、外键顺序、脱敏和回滚方案，再执行受控导出。例如：

```powershell
pg_dump -U pinjie_blog -d pinjie_blog_dev -t categories --data-only --file seed.sql
```

生成的 `seed.sql` 可能包含业务数据，不得默认提交到 Git。

## 九、生产数据库初始化参考

生产环境密码通过 1Panel 安全注入，下面只保留模板值：

```sql
CREATE USER pinjie_blog WITH PASSWORD 'strong_production_password';
CREATE DATABASE pinjie_blog_prod OWNER pinjie_blog;
GRANT ALL PRIVILEGES ON DATABASE pinjie_blog_prod TO pinjie_blog;
```

生产部署、备份、恢复和 OpenResty 配置应记录在后续的 `docs/operations/1panel-production-runbook.md` 中。

## 十、常见问题

### `uv` 使用了错误的 Python 环境

```powershell
Set-Location apps/backend
uv run python -c "import sys; print(sys.executable)"
```

输出路径应位于 `apps/backend/.venv`。如果输出指向 Conda 环境，关闭当前终端中的 Conda 激活状态后重新执行 `uv sync`。

### 后端无法连接 PostgreSQL

依次检查 PostgreSQL Windows 服务、5432 端口、数据库用户、数据库名和 `apps/backend/.env` 中的 `DATABASE_URL`。

### 后端无法连接 Redis

```powershell
docker compose ps redis
docker compose exec redis redis-cli ping
```

如果容器未运行，执行 `docker compose up -d redis`。

### 前端依赖或 workspace 链接异常

在仓库根目录重新执行：

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
```

## 十一、Codex Windows 沙箱基线

本项目使用 Windows 原生 ChatGPT/Codex 桌面端和 PowerShell，不以 Docker 或 WSL 作为 Codex 文件操作的默认运行边界。OpenAI 官方将 `elevated` 作为更强的首选沙箱，将 `unelevated` 作为从当前用户派生受限 Token 的备选实现。

本项目由当前用户个人使用，长期采用 `elevated + Custom (config.toml)`、`workspace-write`、默认联网、精确 uv Cache 可写根和代理环境过滤。网络开启不扩大文件写入范围，也不构成提交、推送、发布或部署授权。`CodexSandbox*` Owner 在实际工具操作正常时不属于故障，不通过 `unelevated`、完整访问权限或递归 `FullControl` 消除 Owner 差异。

Windows `curl.exe` 或 PowerShell HTTPS 在专用沙箱账户下返回 `SEC_E_NO_CREDENTIALS` 时，先使用 Node 或 Python HTTPS 对照诊断。Node 或 Python 正常时按当前 Schannel 兼容边界处理，确需系统客户端时只升级准确宿主命令，不修改沙箱 Profile、注册表 Hive、证书或 TLS 校验。

`config.toml` 位置、推荐模板、桌面端选项、同机多项目、跨电脑迁移、Cache、代理、受保护路径、正反向验证和最小 ACL 修复统一见 [Codex Windows 配置与 ACL 治理标准](codex-windows-config-acl-governance.md)。AI 任务读取和独立授权流程继续见 [AI 助手开发与文档读取指南](ai-assisted-development-workflow.md)。
