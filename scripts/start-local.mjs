import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// 本项目本地开发固定配置，统一使用 IPv4 环回地址避免与同机服务冲突
const scriptFile = fileURLToPath(import.meta.url);
const repositoryRoot = resolve(dirname(scriptFile), "..");
const DEV_DATABASE_NAME = "pinjie_blog_dev";
const LOOPBACK_HOST = "127.0.0.1";
const BACKEND_PORT = 18169;
const ADMIN_PORT = 3002;
const WEB_PORT = 3000;
const REDIS_PORT = 6382;
const DEFAULT_POSTGRES_PORT = 5432;
const BACKEND_URL = `http://${LOOPBACK_HOST}:${BACKEND_PORT}`;
const BACKEND_READY_URL = `${BACKEND_URL}/health/ready`;
const ADMIN_ORIGIN = `http://${LOOPBACK_HOST}:${ADMIN_PORT}`;
const WEB_ORIGIN = `http://${LOOPBACK_HOST}:${WEB_PORT}`;
const REDIS_URL = `redis://${LOOPBACK_HOST}:${REDIS_PORT}/0`;

const VALID_TARGETS = new Set(["all", "backend", "admin", "web"]);

/**
 * 解析命令行参数：支持位置参数 target（默认 all）及可选开关
 */
export function parseArguments(argv) {
  let target = "all";
  let targetAssigned = false;
  const options = {
    migrate: false,
    checkPermissions: false,
    applyPermissions: false,
    skipRedis: false,
    skipPgCheck: false,
    stopRedis: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--") {
      // 兼容 pnpm dev -- --migrate 透传的分隔符
      continue;
    }
    if (token === "--migrate" || token === "-Migrate") {
      options.migrate = true;
      continue;
    }
    if (token === "--check-permissions" || token === "-CheckPermissions") {
      options.checkPermissions = true;
      continue;
    }
    if (token === "--apply-permissions" || token === "-ApplyPermissions") {
      options.applyPermissions = true;
      continue;
    }
    if (token === "--skip-redis" || token === "-SkipRedis") {
      options.skipRedis = true;
      continue;
    }
    if (token === "--skip-pg-check" || token === "-SkipPgCheck") {
      options.skipPgCheck = true;
      continue;
    }
    if (token === "--stop-redis" || token === "-StopRedis") {
      options.stopRedis = true;
      continue;
    }
    if (token === "--target" || token === "-Target") {
      const nextValue = argv[index + 1];
      if (!nextValue) {
        throw new Error("缺少目标端名称，可选值：all、backend、admin、web");
      }
      target = nextValue.toLowerCase();
      targetAssigned = true;
      index += 1;
      continue;
    }
    if (!token.startsWith("-") && !targetAssigned) {
      target = token.toLowerCase();
      targetAssigned = true;
      continue;
    }
    throw new Error(`不支持的参数：${token}`);
  }

  if (!VALID_TARGETS.has(target)) {
    throw new Error(`无效的目标端 "${target}"，仅支持：all、backend、admin、web`);
  }

  return { target, ...options };
}

/**
 * 合并默认环境变量，优先保留调用方显式传入的值
 */
function buildEnvironment(defaults) {
  const merged = { ...process.env };
  for (const [key, value] of Object.entries(defaults)) {
    if (!merged[key] || merged[key].trim() === "") {
      merged[key] = value;
    }
  }
  return merged;
}

/**
 * 同步执行一次性命令，非零退出时立即报错中止
 */
function runCommandSync(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repositoryRoot,
    env: options.env ?? process.env,
    stdio: options.silent ? "ignore" : "inherit",
    shell: false,
    windowsHide: true,
  });

  if (result.error) {
    throw new Error(`无法执行命令 ${command}：${result.error.message}`);
  }
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`命令执行失败（退出码 ${result.status}）：${command} ${args.join(" ")}`);
  }
  return result.status ?? 1;
}

/**
 * 启动单端长驻开发进程并透传标准输入输出与退出码
 */
function runLongRunning(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? repositoryRoot,
      env: options.env ?? process.env,
      stdio: "inherit",
      shell: false,
      windowsHide: false,
    });

    child.once("error", (error) => {
      rejectPromise(new Error(`启动进程失败 ${command}：${error.message}`));
    });
    child.once("exit", (code, signal) => {
      if (signal) {
        process.exitCode = 1;
      } else {
        process.exitCode = code ?? 0;
      }
      resolvePromise();
    });
  });
}

/**
 * 将子进程流按行加上服务前缀后输出到主终端
 */
function attachPrefixedStream(stream, prefix, target) {
  if (!stream) {
    return;
  }
  let remainder = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const combined = remainder + chunk;
    const lines = combined.split(/\r?\n/);
    remainder = lines.pop() ?? "";
    for (const line of lines) {
      target.write(`[${prefix}] ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (remainder.length > 0) {
      target.write(`[${prefix}] ${remainder}\n`);
      remainder = "";
    }
  });
}

/**
 * 探测指定环回端口是否已被占用
 */
function assertPortAvailable(host, port, serviceName) {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = net.createServer();
    server.unref();
    server.once("error", (error) => {
      if (error && error.code === "EADDRINUSE") {
        rejectPromise(
          new Error(
            `${serviceName} 所需端口 ${host}:${port} 已被占用，请先确认并关闭占用该端口的进程。`,
          ),
        );
        return;
      }
      rejectPromise(error);
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close((closeError) => {
        if (closeError) {
          rejectPromise(closeError);
          return;
        }
        resolvePromise();
      });
    });
  });
}

/**
 * 探测指定 TCP 地址与端口是否可连通
 */
function isTcpPortReachable(host, port, timeoutMs = 2000) {
  return new Promise((resolvePromise) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (reachable) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolvePromise(reachable);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

/**
 * 检查本机 PostgreSQL 服务端口是否处于监听状态（不读取真实 .env 内容）
 */
async function assertPostgresReachable() {
  const host = (process.env.LOCAL_PG_HOST ?? LOOPBACK_HOST).trim() || LOOPBACK_HOST;
  const rawPort = Number(process.env.LOCAL_PG_PORT ?? DEFAULT_POSTGRES_PORT);
  const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535
    ? rawPort
    : DEFAULT_POSTGRES_PORT;

  const reachable = await isTcpPortReachable(host, port, 2000);
  if (!reachable) {
    throw new Error(
      `无法连接到本机 PostgreSQL（${host}:${port}）。请先确认 PostgreSQL Windows 服务已启动（可在 services.msc 或管理员 PowerShell 中启动 postgresql 服务）；若数据库位于其他地址，可传入 --skip-pg-check 跳过预检。`,
    );
  }
}

/**
 * 检查 Docker Engine 是否已就绪
 */
function isDockerReady() {
  const status = runCommandSync("docker", ["info"], {
    silent: true,
    allowFailure: true,
  });
  return status === 0;
}

function sleep(milliseconds) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, milliseconds);
  });
}

/**
 * Windows 下通过 PowerShell Start-Process（ShellExecute）拉起 Docker Desktop
 */
function launchDockerDesktopOnWindows(dockerDesktopPath) {
  runCommandSync(
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Start-Process -FilePath $env:PINJIE_DOCKER_DESKTOP_PATH",
    ],
    {
      env: {
        ...process.env,
        PINJIE_DOCKER_DESKTOP_PATH: dockerDesktopPath,
      },
    },
  );
}

/**
 * 等待 Redis 容器完成监听并响应 PING（有限重试，超限后明确失败）
 */
async function waitForRedisPing(maxAttempts = 10, intervalMs = 1000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const isLastAttempt = attempt === maxAttempts;
    const status = runCommandSync(
      "docker",
      ["compose", "exec", "-T", "redis", "redis-cli", "ping"],
      {
        silent: !isLastAttempt,
        allowFailure: !isLastAttempt,
      },
    );
    if (status === 0) {
      if (!isLastAttempt) {
        process.stdout.write("[pinjie-blog] Redis 探活成功：PONG\n");
      }
      return;
    }
    await sleep(intervalMs);
  }
}

/**
 * 确保本机 Docker Desktop 与博客专属 Redis 容器正常运行
 */
async function ensureLocalRedis() {
  const maxAttempts = 60;
  const pollIntervalMs = 2000;
  const totalWaitSeconds = (maxAttempts * pollIntervalMs) / 1000;

  if (!isDockerReady()) {
    if (process.platform === "win32") {
      const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
      const dockerDesktop = join(programFiles, "Docker", "Docker", "Docker Desktop.exe");
      if (!existsSync(dockerDesktop)) {
        throw new Error(`未找到 Docker Desktop：${dockerDesktop}`);
      }
      process.stdout.write("[pinjie-blog] 正在拉起 Docker Desktop，等待引擎就绪...\n");
      launchDockerDesktopOnWindows(dockerDesktop);
    } else {
      throw new Error("Docker Engine 未启动，请先启动 Docker 后重试。");
    }
  }

  let ready = false;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (isDockerReady()) {
      ready = true;
      break;
    }
    if (attempt % 5 === 0) {
      const elapsedSeconds = (attempt * pollIntervalMs) / 1000;
      process.stdout.write(
        `[pinjie-blog] 仍在等待 Docker Engine 就绪（${elapsedSeconds}s / ${totalWaitSeconds}s）...\n`,
      );
    }
    await sleep(pollIntervalMs);
  }

  if (!ready) {
    throw new Error("Docker Engine 启动超时，请检查 Docker Desktop 界面状态。");
  }

  runCommandSync("docker", ["compose", "up", "-d", "redis"]);
  runCommandSync("docker", ["compose", "ps", "redis"]);
  await waitForRedisPing();
}

/**
 * 按需停止博客专属 Redis 容器（保留命名数据卷）
 */
function stopLocalRedis() {
  process.stdout.write("[pinjie-blog] 正在停止博客 Redis 容器（保留数据卷）...\n");
  runCommandSync("docker", ["compose", "stop", "redis"], { allowFailure: true });
}

/**
 * 探测 HTTP 健康检查端点是否返回 200
 */
function checkHttpOk(url, timeoutMs = 2000) {
  return new Promise((resolvePromise) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      response.resume();
      resolvePromise(response.statusCode === 200);
    });
    request.once("timeout", () => {
      request.destroy();
      resolvePromise(false);
    });
    request.once("error", () => {
      resolvePromise(false);
    });
  });
}

/**
 * 轮询等待 Backend /health/ready 返回 200，若子进程提前退出则立即失败
 */
async function waitForBackendReady(
  backendChild,
  isShuttingDown,
  maxAttempts = 60,
  intervalMs = 1000,
) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (isShuttingDown()) {
      return;
    }
    if (backendChild.exitCode !== null || backendChild.signalCode !== null) {
      throw new Error("Backend 在就绪前提前退出，请检查上方 [backend] 日志。");
    }
    if (await checkHttpOk(BACKEND_READY_URL, 2000)) {
      return;
    }
    if (attempt % 10 === 0) {
      process.stdout.write(
        `[pinjie-blog] 仍在等待 Backend 健康检查就绪（${attempt}s / ${maxAttempts}s）...\n`,
      );
    }
    await sleep(intervalMs);
  }
  if (isShuttingDown()) {
    return;
  }
  throw new Error(`等待 Backend 就绪超时（${BACKEND_READY_URL} 未返回 200）。`);
}

/**
 * 轮询等待指定端口开始监听，若子进程提前退出则返回 false
 */
async function waitForPortListening(host, port, child, maxAttempts = 120, intervalMs = 1000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null) {
      return false;
    }
    if (await isTcpPortReachable(host, port, 1000)) {
      return true;
    }
    await sleep(intervalMs);
  }
  return false;
}

/**
 * 精准停止本次脚本创建的单个托管子进程及其派生子进程树
 */
function terminateManagedChild(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      shell: false,
      windowsHide: true,
    });
    return;
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // 子进程已退出时忽略
  }
}

/**
 * 校验并构建三端启动所需的路径与进程级环境变量
 */
function resolveBackendConfig() {
  const backendDirectory = join(repositoryRoot, "apps", "backend");
  const backendEnvFile = join(backendDirectory, ".env");
  if (!existsSync(backendEnvFile)) {
    throw new Error(
      "缺少 apps/backend/.env，请先按 docs/operations/local-dev-environment.md 完成本地配置。",
    );
  }
  const env = buildEnvironment({
    REDIS_URL: REDIS_URL,
    WEB_ORIGINS: JSON.stringify([WEB_ORIGIN]),
    ADMIN_ORIGINS: JSON.stringify([ADMIN_ORIGIN]),
  });
  return {
    cwd: backendDirectory,
    env,
    command: "uv",
    args: [
      "run",
      "--no-sync",
      "uvicorn",
      "app.main:app",
      "--reload",
      "--host",
      LOOPBACK_HOST,
      "--port",
      String(BACKEND_PORT),
    ],
  };
}

function resolveAdminConfig() {
  const adminEntry = join(repositoryRoot, "apps", "admin", "scripts", "run-umi.mjs");
  if (!existsSync(adminEntry)) {
    throw new Error(`未找到 Admin 启动入口：${adminEntry}`);
  }
  const env = buildEnvironment({
    HOST: LOOPBACK_HOST,
    PORT: String(ADMIN_PORT),
    BACKEND_INTERNAL_URL: BACKEND_URL,
  });
  const effectivePort = Number(env.PORT);
  const port = Number.isInteger(effectivePort) && effectivePort > 0 && effectivePort <= 65535
    ? effectivePort
    : ADMIN_PORT;
  return {
    cwd: repositoryRoot,
    env,
    host: env.HOST,
    port,
    command: process.execPath,
    args: [adminEntry],
  };
}

function resolveWebConfig() {
  const webDirectory = join(repositoryRoot, "apps", "web");
  const nextCli = join(webDirectory, "node_modules", "next", "dist", "bin", "next");
  if (!existsSync(nextCli)) {
    throw new Error(
      `未找到 Next.js 启动程序：${nextCli}，请先在仓库根目录执行 pnpm install --frozen-lockfile。`,
    );
  }
  const env = buildEnvironment({
    BACKEND_INTERNAL_URL: BACKEND_URL,
    WEB_PUBLIC_ORIGIN: WEB_ORIGIN,
  });
  return {
    cwd: webDirectory,
    env,
    host: LOOPBACK_HOST,
    port: WEB_PORT,
    command: process.execPath,
    args: [nextCli, "dev", "--hostname", LOOPBACK_HOST, "--port", String(WEB_PORT)],
  };
}

/**
 * 执行 Backend 启动前的可选迁移与权限目录核对（默认不自动改库）
 */
function prepareBackendDatabase(options, backendConfig) {
  if (options.migrate) {
    process.stdout.write("[pinjie-blog] 正在执行数据库迁移（alembic upgrade head）...\n");
    runCommandSync("uv", ["run", "--no-sync", "alembic", "upgrade", "head"], {
      cwd: backendConfig.cwd,
      env: backendConfig.env,
    });
  }

  if (options.applyPermissions) {
    process.stdout.write(`[pinjie-blog] 正在同步权限目录到 ${DEV_DATABASE_NAME}...\n`);
    runCommandSync(
      "uv",
      [
        "run",
        "--no-sync",
        "python",
        "-m",
        "scripts.sync_permissions",
        "--apply",
        "--confirm-database",
        DEV_DATABASE_NAME,
      ],
      { cwd: backendConfig.cwd, env: backendConfig.env },
    );
  }

  if (options.applyPermissions || options.checkPermissions) {
    process.stdout.write(`[pinjie-blog] 正在核对权限目录一致性（${DEV_DATABASE_NAME}）...\n`);
    runCommandSync(
      "uv",
      [
        "run",
        "--no-sync",
        "python",
        "-m",
        "scripts.sync_permissions",
        "--check",
        "--confirm-database",
        DEV_DATABASE_NAME,
      ],
      { cwd: backendConfig.cwd, env: backendConfig.env },
    );
  }
}

/**
 * 单终端统一编排启动：PostgreSQL 预检、Docker/Redis、Backend 就绪探测、并行 Admin 与 Web
 */
async function startAll(options) {
  const backendConfig = resolveBackendConfig();
  const adminConfig = resolveAdminConfig();
  const webConfig = resolveWebConfig();

  await assertPortAvailable(LOOPBACK_HOST, BACKEND_PORT, "Backend");
  await assertPortAvailable(adminConfig.host, adminConfig.port, "Admin");
  await assertPortAvailable(webConfig.host, webConfig.port, "Web");

  if (!options.skipPgCheck) {
    process.stdout.write("[pinjie-blog] 正在检查本机 PostgreSQL 服务...\n");
    await assertPostgresReachable();
    process.stdout.write("[pinjie-blog] PostgreSQL 端口连通正常。\n");
  }

  if (!options.skipRedis) {
    await ensureLocalRedis();
  }

  prepareBackendDatabase(options, backendConfig);

  const managed = [];
  let shuttingDown = false;
  let resolveRun = () => {};
  const runCompleted = new Promise((resolvePromise) => {
    resolveRun = resolvePromise;
  });

  const shutdownAll = (reason, exitCode = 0) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    if (reason) {
      process.stdout.write(`\n[pinjie-blog] ${reason}\n`);
    }
    for (const item of managed) {
      terminateManagedChild(item.child);
    }
    if (options.stopRedis) {
      stopLocalRedis();
    }
    if (exitCode !== 0) {
      process.exitCode = exitCode;
    }
    resolveRun();
  };

  const onSigInt = () => shutdownAll("收到停止信号（Ctrl+C），正在关闭三端服务...", 0);
  const onSigTerm = () => shutdownAll("收到终止信号，正在关闭三端服务...", 0);
  process.once("SIGINT", onSigInt);
  process.once("SIGTERM", onSigTerm);

  const spawnManaged = (name, config) => {
    const child = spawn(config.command, config.args, {
      cwd: config.cwd,
      env: config.env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
    });
    attachPrefixedStream(child.stdout, name, process.stdout);
    attachPrefixedStream(child.stderr, name, process.stderr);

    const record = { name, child };
    managed.push(record);

    child.once("error", (error) => {
      process.stderr.write(`[pinjie-blog] ${name} 启动异常：${error.message}\n`);
      shutdownAll(`${name} 启动失败，已停止其余本地服务。`, 1);
    });

    child.once("exit", (code, signal) => {
      if (shuttingDown) {
        return;
      }
      const detail = signal ? `信号 ${signal}` : `退出码 ${code ?? 0}`;
      process.stderr.write(`[pinjie-blog] ${name} 意外退出（${detail}）。\n`);
      shutdownAll("检测到服务异常退出，已停止其余本地服务。", code && code !== 0 ? code : 1);
    });

    return child;
  };

  try {
    process.stdout.write(
      `[pinjie-blog] 正在启动 Backend：${BACKEND_URL}（等待健康检查就绪）...\n`,
    );
    const backendChild = spawnManaged("backend", backendConfig);
    await waitForBackendReady(backendChild, () => shuttingDown);

    if (shuttingDown) {
      return;
    }

    process.stdout.write("[pinjie-blog] Backend 已就绪，正在并行启动 Admin 与 Web...\n");
    const adminChild = spawnManaged("admin", adminConfig);
    const webChild = spawnManaged("web", webConfig);

    // 后台等待两个前端端口监听完成后打印统一入口地址
    void Promise.all([
      waitForPortListening(adminConfig.host, adminConfig.port, adminChild),
      waitForPortListening(webConfig.host, webConfig.port, webChild),
    ]).then(([adminReady, webReady]) => {
      if (shuttingDown) {
        return;
      }
      if (adminReady && webReady) {
        process.stdout.write(
          [
            "",
            "============================================================",
            "[pinjie-blog] 本地三端已全部启动（按 Ctrl+C 一键停止）：",
            `  - Web 公开阅读站 : ${WEB_ORIGIN}/`,
            `  - Admin 管理后台 : http://${adminConfig.host}:${adminConfig.port}/blog/posts`,
            `  - Backend 接口   : ${BACKEND_URL}/docs`,
            "============================================================",
            "",
          ].join("\n"),
        );
      }
    });

    await runCompleted;
  } catch (error) {
    if (!shuttingDown) {
      shutdownAll("启动流程中止，正在清理已拉起的本地服务...", 1);
      throw error;
    }
  } finally {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
  }
}

/**
 * 启动 Backend 单端开发服务
 */
async function startBackend(options) {
  const backendConfig = resolveBackendConfig();
  await assertPortAvailable(LOOPBACK_HOST, BACKEND_PORT, "Backend");

  if (!options.skipPgCheck) {
    await assertPostgresReachable();
  }

  if (!options.skipRedis) {
    await ensureLocalRedis();
  }

  prepareBackendDatabase(options, backendConfig);

  process.stdout.write(
    `[pinjie-blog] 正在启动 Backend：${BACKEND_URL}（接口文档：${BACKEND_URL}/docs）\n`,
  );
  try {
    await runLongRunning(backendConfig.command, backendConfig.args, {
      cwd: backendConfig.cwd,
      env: backendConfig.env,
    });
  } finally {
    if (options.stopRedis) {
      stopLocalRedis();
    }
  }
}

/**
 * 启动 Admin 单端开发服务，严格复用 apps/admin/scripts/run-umi.mjs
 */
async function startAdmin() {
  const adminConfig = resolveAdminConfig();
  await assertPortAvailable(adminConfig.host, adminConfig.port, "Admin");

  process.stdout.write(
    `[pinjie-blog] 正在启动 Admin：http://${adminConfig.host}:${adminConfig.port}（文章管理：http://${adminConfig.host}:${adminConfig.port}/blog/posts）\n`,
  );
  await runLongRunning(adminConfig.command, adminConfig.args, {
    cwd: adminConfig.cwd,
    env: adminConfig.env,
  });
}

/**
 * 启动 Web 单端开发服务，直接使用 Node 运行 Next CLI
 */
async function startWeb() {
  const webConfig = resolveWebConfig();
  await assertPortAvailable(webConfig.host, webConfig.port, "Web");

  process.stdout.write(`[pinjie-blog] 正在启动 Web：${WEB_ORIGIN}\n`);
  await runLongRunning(webConfig.command, webConfig.args, {
    cwd: webConfig.cwd,
    env: webConfig.env,
  });
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.target === "all") {
    await startAll(options);
    return;
  }
  if (options.target === "backend") {
    await startBackend(options);
    return;
  }
  if (options.target === "admin") {
    await startAdmin();
    return;
  }
  await startWeb();
}

if (process.argv[1] && resolve(process.argv[1]) === scriptFile) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[pinjie-blog] 启动失败：${message}\n`);
    process.exitCode = 1;
  });
}
