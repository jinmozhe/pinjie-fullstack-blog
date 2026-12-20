# 博客发布与回滚

## 当前状态

博客尚未配置域名、镜像仓库、CNB 目标、服务器或生产数据。GitHub 轻量 CI 保留；Publish Images、Deploy Production、Validate Candidate Images 和 CNB 镜像入口第一步均明确失败，CNB 不导入任何外部 Secrets 文件。

现有容器、镜像检查和发布工具保留供后续接入。根 .env.example 的镜像名和零 digest 仅为公开模板，不能用于实际部署。其余发布手册中的历史环境和验证数字只作为继承参考。

## 启用条件

1. 在博客首版全栈计划中明确博客自己的域名、镜像仓库、部署目录、数据库角色、Redis 隔离、媒体卷、备份目标及恢复方式。
2. 更新博客工作流、CNB 与脚本中的目标校验、镜像名称和授权环境；禁止复用母版 Secrets、镜像或生产目录。
3. 为博客仓库单独配置最小权限凭据，真实值不得入库或写入日志。
4. 完成静态检查和用户明确授权的测试、构建、数据库及恢复验收，记录实际结果。
5. 在同一经评审修改中移除阻断步骤并补齐独立目标检查；不能仅删除 exit 1 后直接触发继承链路。
6. 分别取得发布、部署授权后才运行相应入口。

## 交付顺序

源码修改、提交推送、质量检查、镜像发布、生产部署和回滚分别授权。默认 CI 只执行轻量检查及线上 Security；重型验证需明确授权，不能通过调用其他 Workflow 间接运行。

发布记录保存博客完整 Commit SHA、实际 Workflow Run、镜像 digest、扫描与来源证据。生产只使用固定 digest，不使用 latest 或分支标签。

## 部署与恢复

生产 Compose 使用项目名 pinjie-fullstack-blog 和独立媒体卷。数据库可以位于共享 PostgreSQL 实例，但必须使用博客自己的数据库和最小权限账号；Redis 必须有独立命名空间与权限边界。

部署前保存上一组镜像 digest、数据库 revision、数据库及媒体备份。迁移遵守 Alembic 链和目标确认，不因应用启动自动执行。

故障时先记录影响范围、当前版本和恢复点。镜像回退不能替代数据库恢复，也不能恢复已删除图片。数据库与媒体必须按同一可核对时间点恢复并验证记录、引用和读取链路。回滚与恢复生产数据继续单独授权。

## 搜索与引用上线检查

1. 确认唯一 HTTPS 主域与 `WEB_PUBLIC_ORIGIN` 一致。只在生产 Web 容器启用 `WEB_INDEXING=true`。预发布环境必须覆盖该开关并在入口限制访问。后台响应统一使用 `X-Robots-Tag: noindex, nofollow`。爬虫规则不能替代鉴权。
2. 在 1Panel 的 OpenResty 为已登记域名单独配置 HTTP 和 HTTPS 别名跳转。以下示例中的域名和证书目录须按实际部署替换。主站保留 Web 的缓存和错误状态，禁止在代理缓存文章正文。未知 Host 交给独立默认站拒绝。

   ```nginx
   server {
       listen 80;
       server_name example.com www.example.com;
       return 301 https://www.example.com$request_uri;
   }
   server {
       listen 443 ssl;
       server_name example.com;
       ssl_certificate /etc/nginx/certs/example.com/fullchain.pem;
       ssl_certificate_key /etc/nginx/certs/example.com/privkey.pem;
       return 301 https://www.example.com$request_uri;
   }
   ```

3. 核对首页、归档、文章、主题、专题和关于页的 HTML、canonical、JSON-LD、图片和分页。确认旧地址一次 301、隐藏内容 404、搜索页和空分类禁止索引。抓取 `/robots.txt`、`/sitemap.xml` 及全部分片，核对 200 和公开范围。检查 CDN 没有对搜索引擎返回验证码。默认对所有爬虫开放公开路径，禁止 `/api/`。搜索与训练访问分开决策，未经授权不变更训练策略。
4. 验证正式域名归属后，在 Google Search Console、Bing Webmaster Tools 和适用的国内站长平台登记站点地图。按月观察收录、曝光、点击、抓取失败、代表网址、AI 引用页面与来源访问。将爬虫访问、引用和读者点击分开统计。

### 可选性能采集

默认不发送性能数据。启用前在主域的 OpenResty `http` 段建立以下专用日志格式和限流区，单独配置日志轮转和保留期限。

```nginx
log_format reading_metrics '$time_iso8601 $arg_group $arg_viewport $arg_name $arg_value';
map $status $record_metric {
    default 0;
    204 1;
}
limit_req_zone $binary_remote_addr zone=reading_metrics:10m rate=5r/s;
```

主域 HTTPS 的 `server` 段加入以下位置。使用 OpenResty 的内容处理阶段响应，确保先执行限流。核对配置语法、有效请求返回 204、无效参数返回 400、超限返回 429，确认只有成功样本写入专用日志。确认各层日志都不记录 Cookie、来源、查询词和读者标识后，才为 Web 容器单独注入 `WEB_VITALS=true`。按页面类型和视口宽度分组，窄屏为 767px 及以下。按第 75 百分位观察 LCP、INP、CLS，结合 TTFB 定位服务端等待。关闭开关并重启 Web 即可停止新页面采集。

```nginx
location = /metrics/vitals {
    client_max_body_size 1k;
    if ($request_method != POST) { return 405; }
    if ($arg_group !~ "^(home|posts|categories|tags|archives|series|search|page)$") { return 400; }
    if ($arg_viewport !~ "^(narrow|wide)$") { return 400; }
    if ($arg_name !~ "^(LCP|INP|CLS|TTFB)$") { return 400; }
    if ($arg_value !~ "^[0-9]{1,10}[.][0-9]{4}$") { return 400; }
    limit_req zone=reading_metrics burst=10 nodelay;
    limit_req_status 429;
    access_log /var/log/nginx/reading_metrics.log reading_metrics if=$record_metric;
    content_by_lua_block {
        return ngx.exit(204)
    }
}
```

### 可选 IndexNow 通知

正式主域根路径 `/indexnow.txt` 由运维单独托管站点验证值，使用 UTF-8 纯文本，禁止复用应用密钥。将当前 PowerShell 的 `WEB_PUBLIC_ORIGIN` 设为已验证的正式 HTTPS 主域，无末尾斜杠。每次发布、实质更新、改址或撤下公开内容后，按实际变更路径执行离线预览。

```powershell
node scripts/operations/indexnow.mjs /posts/example /categories/example
```

确认所有路径曾经或当前公开且已获外部提交授权后，才在命令末尾追加 `--submit`。工具校验本站公开验证文件，再向 IndexNow 提交一次，不自动重试。结果未知先查询平台记录，HTTP 200 或 202 均不代表已收录。
