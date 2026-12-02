import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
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
const BACKEND_URL = `http://${LOOPBACK_HOST}:${BACKEND_PORT}`;
const ADMIN_ORIGIN = `http://${LOOPBACK_HOST}:${ADMIN_PORT}`;
const WEB_ORIGIN = `http://${LOOPBACK_HOST}:${WEB_PORT}`;
const REDIS_URL = `redis://${LOOPBACK_HOST}:${REDIS_PORT}/0`;

const VALID_TARGETS = new Set(["backend", "admin", "web"]);

/**
 * 解析命令行参数：支持位置参数 target 及可选开关
 */
export function parseArguments(argv) {
  let target = "backend";
  let targetAssigned = false;
  const options = {
    migrate: false,
    checkPermissions: false,
    applyPermissions: false,
    skipRedis: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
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
    if (token === "--target" || token === "-Target") {
      const nextValue = argv[index + 1];
      if (!nextValue) {
        throw new Error("缺少目标端名称，可选值：backend、admin、web");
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
    throw new Error(`无效的目标端 "${target}"，仅支持：backend、admin、web`);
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
 * 启动长驻开发进程并透传标准输入输出与退出码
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
 * 启动 Backend 开发服务
 */
async function startBackend(options) {
  if (!options.skipRedis) {
    await ensureLocalRedis();
  }

  await assertPortAvailable(LOOPBACK_HOST, BACKEND_PORT, "Backend");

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

  if (options.migrate) {
    process.stdout.write("[pinjie-blog] 正在执行数据库迁移（alembic upgrade head）...\n");
    runCommandSync("uv", ["run", "--no-sync", "alembic", "upgrade", "head"], {
      cwd: backendDirectory,
      env,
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
      { cwd: backendDirectory, env },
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
      { cwd: backendDirectory, env },
    );
  }

  process.stdout.write(
    `[pinjie-blog] 正在启动 Backend：${BACKEND_URL}（接口文档：${BACKEND_URL}/docs）\n`,
  );
  await runLongRunning(
    "uv",
    [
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
    { cwd: backendDirectory, env },
  );
}

/**
 * 启动 Admin 开发服务，严格复用 apps/admin/scripts/run-umi.mjs
 */
async function startAdmin() {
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
  if (Number.isInteger(effectivePort) && effectivePort > 0 && effectivePort <= 65535) {
    await assertPortAvailable(env.HOST, effectivePort, "Admin");
  }

  process.stdout.write(
    `[pinjie-blog] 正在启动 Admin：http://${env.HOST}:${env.PORT}（文章管理：http://${env.HOST}:${env.PORT}/blog/posts）\n`,
  );
  await runLongRunning(process.execPath, [adminEntry], {
    cwd: repositoryRoot,
    env,
  });
}

/**
 * 启动 Web 开发服务，直接使用 Node 运行 Next CLI
 */
async function startWeb() {
  await assertPortAvailable(LOOPBACK_HOST, WEB_PORT, "Web");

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

  process.stdout.write(`[pinjie-blog] 正在启动 Web：${WEB_ORIGIN}\n`);
  await runLongRunning(
    process.execPath,
    [nextCli, "dev", "--hostname", LOOPBACK_HOST, "--port", String(WEB_PORT)],
    { cwd: webDirectory, env },
  );
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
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
