# 全栈实施计划索引

本文件是所有实施计划的唯一永久登记入口。计划规则和生命周期见 [README.md](README.md)，当前项目阶段和活动计划见 [../PROJECT_INDEX.md](../PROJECT_INDEX.md)。

`README.md` 和 `INDEX.md` 是计划治理文件，不属于实施计划，不进入下表。`plans/` 下每份 `YYYY-MM-DD_*计划.md` 都必须唯一登记；计划结束后只更新状态和结果，不删除登记。

## 维护规则

1. 新建实施计划时，在同一次修改中加入本索引。
2. 计划状态或结果变化时，同步计划原文和本索引；只有活动计划发生变化时才同步根目录 `PROJECT_INDEX.md`。
3. 已完成、已取消和已替代计划永久保留原文件及登记记录。
4. 删除、移动和重命名计划文件只能由用户人工处理。
5. 本索引只保存路径、状态、结果、影响范围和一句话用途，不复制计划正文。
6. 待确认、待实施和实施中的计划结果填写 `不适用`；已结束计划结果必须以 `已完成`、`已取消` 或 `已替代` 开头。

## 计划永久登记

| 路径 | 状态 | 结果 | 影响范围 | 用途 |
| --- | --- | --- | --- | --- |
| `plans/2026-12-24_外部内容开放接口全栈实施计划.md` | 已结束 | 已完成；Backend、API Client、Admin、Nginx 反代与文档全栈实现、轻量门禁及本机开发库升级至 `20261224_01` 与权限目录 `2026-12-24.1` 同步核验通过，重型测试按策略未执行 | Backend、Admin、API Client、Database、Deployment、Documentation | 新增系统设置单密钥摘要管理与外部开放接口，支持双通道文章图片转存及文章、分类、标签免修订号权威覆盖操作 |
| `plans/2026-12-22_精简手动SEO与专题设置全栈计划.md` | 已结束 | 已完成；三端与文档精简、轻量门禁及本机开发库备份升级至 `20261222_01` 通过，重型测试按策略未执行 | Backend、Admin、Web、API Client、Database、Deployment、Documentation | 移除文章与分类/标签的手动 SEO 扩展和专题编排，保留底层全自动 SEO 并同步升级本机开发库 |
| `plans/2026-12-19_全栈一致性与工程治理整改计划.md` | 已结束 | 已完成 | Backend、Admin、Web、API Client、Database、Deployment、Documentation | 修复全仓审查发现的功能冲突、外部调用确认和文档偏差 |
| `plans/2026-09-09_博客首版全栈实施计划.md` | 实施中 | 不适用 | Backend、Admin、Web、API Client、Database、Deployment、Documentation | 独立化、后台写作、公开阅读、单页面、搜索与引用优化已有源码，本机开发库已升级至 `20261220_02` 并核验，真实交互验收未执行 |
| `plans/2026-12-15_图片上传WebP处理计划.md` | 已结束 | 已完成；静图转 WebP 与轻量门禁通过，重型测试按策略未执行 | Backend、Admin、Documentation | 静态图片上传缩放压缩为无 EXIF 的 WebP 落盘（文章、头像、站点 LOGO），GIF 动图原样透传 |
| `plans/2026-12-15_封面统一比例与WebP缩略图全栈计划.md` | 已结束 | 已完成；封面 2.35:1 统一、720px 缩略图、迁移与三端轻量门禁通过，重型测试与真实迁移按策略未执行 | Backend、Database、API Client、Web、Admin、Documentation | 全站封面统一 2.35:1 比例，新增 720px WebP 缩略图及 PC/移动端分端按需加载 |
| `plans/2026-12-16_第三方AI生图与文章封面生成全栈计划.md` | 已结束 | 已完成；Backend、API Client、Admin 与文档全栈实现及轻量门禁通过，重型测试、真实迁移与权限同步按策略未执行 | Backend、Database、API Client、Admin、Deployment、Documentation | 后台配置 OpenAI 兼容第三方 AI 接口与可编辑多风格提示词模板，支持文章封面一键 AI 生成并入库本站 WebP 资产 |
| `plans/2026-12-16_分类预设配色方案配置全栈计划.md` | 已结束 | 已完成；Backend、Database 迁移脚本、API Client、Admin、Web 与文档全栈实现及轻量门禁通过，重型测试与真实迁移按策略未执行 | Backend、Database、API Client、Admin、Web、Documentation | 固定 6 套“近墨者”协调分类预设配色方案，支持后台分类管理自主指定并同步公开站渲染 |
| `plans/2026-12-17_首页置顶推荐与最新文章分栏全栈计划.md` | 已结束 | 已完成；Backend、Database 迁移脚本、API Client、Admin、Web 与文档全栈实现及轻量门禁通过，重型测试与真实数据库迁移按策略未执行 | Backend、Database、API Client、Admin、Web、Documentation | 文章新增类型字段（普通/置顶/推荐，不限数量）与公开首页聚合接口，严格按状态展示最新 1 篇置顶大图、最新 2 篇推荐及下方普通最新文章 |
| `plans/2026-12-17_分类标签排序与首页推荐标签全栈计划.md` | 已结束 | 已完成；Backend、Database 迁移脚本、API Client、Admin、Web 与文档全栈实现及轻量门禁通过，重型测试与真实数据库迁移按策略未执行 | Backend、Database、API Client、Admin、Web、Documentation | 为分类与标签新增显式排序值（升序、默认 0），为标签新增首页推荐标记并实现后台行内快捷编辑与公开首页推荐优先兜底展示 |
| `plans/2026-12-17_分类页相关标签与全部标签页分页优化全栈计划.md` | 已结束 | 已完成；Backend、API Client、Web 与文档全栈实现及轻量门禁通过，重型测试按策略未执行 | Backend、API Client、Web、Documentation | 公开标签接口支持按分类聚合相关标签并按本分类文章数倒序返回，分类页右侧改用当前分类相关标签（无则隐藏），并修复全部标签页分页停留在 `/tags?page=N` |
| `plans/2026-12-17_文章详情相邻文章与相关阅读规则优化全栈计划.md` | 已结束 | 已完成；Backend、API Client、Web 与文档全栈实现及轻量门禁通过，重型测试按策略未执行 | Backend、API Client、Web、Documentation | 文章详情接口聚合返回同分类相邻上下篇（无分类回退全站）与按共同标签优先、同分类补齐、全站兜底且优先排除上下篇的相关阅读（至多 3 篇），Web 详情页直接消费 |
