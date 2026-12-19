# Pinjie Fullstack Blog

个人博客全栈工程：一个管理员后台和一个公开阅读网站，采用 FastAPI、Next.js、React、pnpm 和 Turborepo。

本项目独立维护，只配置博客自己的 origin，不依赖母版目录、不追踪母版版本、不执行上游同步。项目名称与网站显示名称分别管理。

## 当前范围

博客工程独立化已完成，用户反馈基础工程本地可以启动。第二阶段提供后台写作、分类标签、图片引用保护和回收站。第三阶段已接入公开文章接口、首页、分类标签页、搜索、阅读页和独立 SEO，使用统一 Tailwind/shadcn/Radix 组件体系。Web 读者登录注册和账户页面关闭，后台认证保留。本机开发库已完成表结构迁移和权限目录核对。其他环境需独立确认数据库版本。真实业务测试、生产构建、浏览器验收和部署尚未执行。

## 技术与目录

| 目录 | 职责 |
| --- | --- |
| apps/backend | FastAPI、SQLAlchemy async、PostgreSQL、Redis、Alembic |
| apps/admin | Umi Max、React、Ant Design、ProComponents、TanStack Query |
| apps/web | Next.js App Router、React、Tailwind CSS、公开阅读网站 |
| packages | 本仓库维护的 API Client、ESLint 与 TypeScript 公共包 |
| docs | 产品、架构、决策和操作文档 |
| plans | 博客实施计划、计划规范与永久登记 |

内部 @pinjie workspace 包均从本仓库解析，与外部母版无运行依赖。

## 本地开始

按 [Windows 与 VS Code 本地运行指南](docs/operations/local-dev-environment.md)初始化环境并启动三端。已有开发库和管理员的工作区可以直接执行指南的日常启动命令。

```powershell
pnpm install --frozen-lockfile
Set-Location apps/backend
uv sync --locked
```

本机应用统一使用 `127.0.0.1`。Web 使用 `3000`，Admin 使用 `3002`，Backend 使用 `18169`，Redis 宿主端口为 `6382`。PostgreSQL 使用本机 `5432` 上的独立数据库和账号。环境变量和初始化管理员见 [环境变量与 Backend 手册](docs/operations/environment-variables-and-backend-local-run.md)。

日常本地开发在仓库根目录执行一条命令即可自动检查 PostgreSQL 端口、拉起 Docker Desktop 与博客 Redis、等待 Backend 就绪并并行启动 Admin 与 Web（按一次 `Ctrl+C` 一键停止；底层入口为 `scripts/start-local.mjs`，同时提供 `scripts/start-local.ps1`）：

```powershell
pnpm dev
```

需要单独排查某一端时，仍可在独立终端分别执行：

```powershell
pnpm dev:backend
pnpm dev:admin
pnpm dev:web
```

已有本地环境启用文章后台的增量迁移、权限同步和日常写作步骤见 [博客后台启用与写作](docs/operations/blog-writing.md)。

## 项目导航

- [项目身份与活动计划](PROJECT_INDEX.md)
- [博客需求与验收](docs/PROJECT_REQUIREMENTS.md)
- [计划规范](plans/README.md)与[计划登记](plans/INDEX.md)
- [文档索引](docs/README.md)
- [独立维护决策](docs/adr/0016-博客独立工程与维护边界决策.md)
- [变更记录](CHANGELOG.md)与[安全规则](SECURITY.md)

## 开发与交付

公开契约只从 Backend 导出到根 openapi.json，再通过 pnpm generate-api 生成客户端。默认执行三端轻量检查和适用治理门禁，重型测试、构建和浏览器验证单独授权。现存计划永久保护，AI 不删除计划。

CI 保留轻量检查；博客发布目标尚未配置，原发布入口明确阻断。操作边界见 [发布与回滚](docs/operations/release-and-rollback.md)。提交、推送、发布和部署分别授权，继承的历史记录不作为博客已验证或已部署的证据。
