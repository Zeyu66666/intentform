#!/usr/bin/env node
/**
 * 意卷 IntentForm 一键启动脚本（Windows / macOS / Linux 通用）。
 *
 * 自动完成：
 *   1. 检查 Node.js 版本（要求 >= 24）；
 *   2. 首次启动自动安装依赖（自动探测 pnpm / corepack / npx）；
 *   3. 自动构建前端静态产物（仅缺失或源码更新时构建）；
 *   4. 首次启动自动初始化演示题库与教师账号（已有数据库直接保留复用）；
 *   5. 单端口启动前后端一体服务，健康检查就绪后自动打开浏览器。
 *
 * 用法：
 *   Windows 双击 start.bat / macOS & Linux 运行 ./start.sh / 命令行运行 pnpm start
 *   可选参数：--no-open | --rebuild | --port <端口> | --mode <replay|mock|live|record> | --db <路径>
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = resolve(import.meta.dirname, "..");
const DEFAULT_PORT = 8787;
const MAX_PORT_SCAN = 20;
const MIN_NODE_MAJOR = 24;
const VALID_MODES = new Set(["replay", "mock", "live", "record"]);
const DEFAULT_DB_REL = join("data", "intentform-demo.db");
const LOCAL_SECRET_PATH = join(ROOT, "data", ".local-session-secret");
const WEB_INDEX_HTML = join(ROOT, "web", "dist", "index.html");
const SERVER_ENTRY = join(ROOT, "server", "src", "main.ts");
const SEED_ENTRY = join(ROOT, "server", "src", "seed.ts");
const VITE_BIN = join(ROOT, "web", "node_modules", "vite", "bin", "vite.js");
const DEMO_EMAIL = "teacher@example.com";
const DEMO_PASSWORD = "intentform-demo";

const FRONTEND_INPUTS = [
  join(ROOT, "web", "src"),
  join(ROOT, "web", "index.html"),
  join(ROOT, "web", "package.json"),
  join(ROOT, "web", "vite.config.ts"),
  join(ROOT, "packages", "schema", "src"),
];

function printHelp() {
  process.stdout.write(
    [
      "意卷 IntentForm 一键启动工具",
      "",
      "用法：",
      "  pnpm start [选项]",
      "  node scripts/start.mjs [选项]",
      "",
      "常用选项：",
      "  --port <端口号>     指定服务端口（默认 8787，被占用时自动顺延）",
      "  --mode <模式>       指定运行模式：replay（默认离线回放）/ mock / live / record",
      "  --db <文件路径>     指定本地数据库路径（默认 ./data/intentform-demo.db）",
      "  --rebuild           强制重新构建网页前端",
      "  --no-open           启动后不自动打开浏览器",
      "  -h, --help          显示本帮助信息",
      "",
    ].join("\n"),
  );
}

function parsePortValue(raw, label) {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`${label} 无效：${String(raw)}（请输入 1–65535 之间的整数）`);
  }
  return num;
}

function parseArgs(argv) {
  const options = {
    help: false,
    noOpen: false,
    rebuild: false,
    port: null,
    mode: null,
    db: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "--no-open") {
      options.noOpen = true;
    } else if (arg === "--rebuild") {
      options.rebuild = true;
    } else if (arg === "--port") {
      const next = argv[i + 1];
      if (next === undefined) throw new Error("--port 缺少端口号参数");
      options.port = parsePortValue(next, "--port");
      i += 1;
    } else if (arg.startsWith("--port=")) {
      options.port = parsePortValue(arg.slice("--port=".length), "--port");
    } else if (arg === "--mode") {
      const next = argv[i + 1];
      if (next === undefined) throw new Error("--mode 缺少模式参数");
      options.mode = next.trim();
      i += 1;
    } else if (arg.startsWith("--mode=")) {
      options.mode = arg.slice("--mode=".length).trim();
    } else if (arg === "--db") {
      const next = argv[i + 1];
      if (next === undefined) throw new Error("--db 缺少数据库路径参数");
      options.db = next.trim();
      i += 1;
    } else if (arg.startsWith("--db=")) {
      options.db = arg.slice("--db=".length).trim();
    } else {
      throw new Error(`未知参数：${arg}（运行 node scripts/start.mjs --help 查看用法）`);
    }
  }

  return options;
}

function assertNodeVersion() {
  const major = Number(process.versions.node.split(".")[0]);
  if (!Number.isInteger(major) || major < MIN_NODE_MAJOR) {
    throw new Error(
      `当前 Node.js 版本为 v${process.versions.node}，需要 Node.js ${String(MIN_NODE_MAJOR)} LTS 或更高版本（下载地址：https://nodejs.org/）`,
    );
  }
}

function runSyncCommand(command, args, opts = {}) {
  const isWin = process.platform === "win32";
  const result = spawnSync(command, args, {
    cwd: opts.cwd ?? ROOT,
    env: opts.env ?? process.env,
    stdio: opts.stdio ?? "inherit",
    shell: opts.shell ?? (isWin && command !== process.execPath),
  });
  if (result.error !== undefined) {
    return { ok: false, status: 1, error: result.error };
  }
  return { ok: result.status === 0, status: result.status ?? 1, error: null };
}

function resolvePnpmRunner() {
  const candidates = [
    { command: "pnpm", prefix: [] },
    { command: "corepack", prefix: ["pnpm"] },
    { command: "npx", prefix: ["--yes", "pnpm@11.24.0"] },
  ];
  for (const item of candidates) {
    const probe = runSyncCommand(item.command, [...item.prefix, "--version"], { stdio: "ignore" });
    if (probe.ok) return item;
  }
  throw new Error(
    "未检测到 pnpm，无法自动安装依赖。请先执行 npm install -g pnpm@11.24.0 后重新运行。",
  );
}

function runtimeDepsInstalled() {
  return (
    existsSync(join(ROOT, "server", "node_modules", "better-sqlite3", "package.json")) &&
    existsSync(join(ROOT, "server", "node_modules", "@node-rs", "argon2", "package.json")) &&
    existsSync(join(ROOT, "packages", "schema", "node_modules", "zod", "package.json")) &&
    existsSync(join(ROOT, "packages", "schema", "node_modules", "katex", "package.json"))
  );
}

function buildDepsInstalled() {
  return existsSync(join(ROOT, "web", "node_modules", "vite", "package.json"));
}

function ensureDependencies(needBuild) {
  const ready = needBuild ? runtimeDepsInstalled() && buildDepsInstalled() : runtimeDepsInstalled();
  if (ready) return;

  const installArgs = needBuild
    ? ["install", "--frozen-lockfile"]
    : ["install", "--prod", "--frozen-lockfile"];
  process.stdout.write(
    needBuild
      ? "[1/3] 首次启动，正在安装项目依赖并准备构建前端（仅需一次，请稍候）...\n"
      : "[1/3] 首次启动，正在安装运行所需轻量依赖（仅需一次，请稍候）...\n",
  );
  const runner = resolvePnpmRunner();
  const res = runSyncCommand(runner.command, [...runner.prefix, ...installArgs]);
  if (!res.ok) {
    throw new Error(
      `依赖安装失败，请检查网络连接后重试（也可手动运行 pnpm ${installArgs.join(" ")}）。`,
    );
  }
}

function newestMtimeMs(targetPath) {
  if (!existsSync(targetPath)) return 0;
  const st = statSync(targetPath);
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = st.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue;
    }
    const childMtime = newestMtimeMs(join(targetPath, entry.name));
    if (childMtime > newest) newest = childMtime;
  }
  return newest;
}

function needsFrontendBuild(forceRebuild) {
  if (forceRebuild || !existsSync(WEB_INDEX_HTML)) return true;
  const distMtime = statSync(WEB_INDEX_HTML).mtimeMs;
  // 留 2 秒容差，避免 ZIP 解压或 FAT/NTFS 粗粒度时间戳误触发重复构建。
  for (const input of FRONTEND_INPUTS) {
    if (newestMtimeMs(input) > distMtime + 2000) return true;
  }
  return false;
}

function ensureFrontendBuilt(forceRebuild) {
  if (!needsFrontendBuild(forceRebuild)) return;
  process.stdout.write("[2/3] 正在构建网页前端静态产物...\n");
  let res;
  if (existsSync(VITE_BIN)) {
    res = runSyncCommand(process.execPath, [VITE_BIN, "build"], {
      cwd: join(ROOT, "web"),
      shell: false,
    });
  } else {
    const runner = resolvePnpmRunner();
    res = runSyncCommand(runner.command, [...runner.prefix, "build:web"]);
  }
  if (!res.ok || !existsSync(WEB_INDEX_HTML)) {
    throw new Error("前端构建失败，请检查上方错误信息或手动运行 pnpm build:web。");
  }
}

function databaseExists(dbPath) {
  return ["", "-journal", "-wal", "-shm"].some((suffix) => existsSync(`${dbPath}${suffix}`));
}

function ensureDemoDatabase(dbPath) {
  if (databaseExists(dbPath)) {
    process.stdout.write(`[3/3] 检测到已有本地数据库（${relative(ROOT, dbPath) || dbPath}），保留现有数据直接启动。\n`);
    return false;
  }
  process.stdout.write("[3/3] 首次启动，正在初始化演示题库与演示教师账号...\n");
  mkdirSync(dirname(dbPath), { recursive: true });
  const seedEnv = {
    ...process.env,
    NODE_ENV: "development",
    DATABASE_PATH: dbPath,
  };
  const res = runSyncCommand(process.execPath, ["--experimental-strip-types", SEED_ENTRY], {
    env: seedEnv,
    shell: false,
  });
  if (!res.ok) {
    throw new Error("演示数据库初始化失败，请查看上方错误输出。");
  }
  return true;
}

function resolveSessionSecret() {
  const fromEnv = process.env["SESSION_SECRET"]?.trim() ?? "";
  if (fromEnv !== "") return fromEnv;
  if (existsSync(LOCAL_SECRET_PATH)) {
    const saved = readFileSync(LOCAL_SECRET_PATH, "utf8").trim();
    if (saved.length >= 32) return saved;
  }
  mkdirSync(dirname(LOCAL_SECRET_PATH), { recursive: true });
  const generated = randomBytes(32).toString("hex");
  writeFileSync(LOCAL_SECRET_PATH, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    try {
      chmodSync(LOCAL_SECRET_PATH, 0o600);
    } catch {
      return generated;
    }
  }
  return generated;
}

function isPortAvailable(port) {
  return new Promise((resolvePort) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", () => {
      resolvePort(false);
    });
    probe.listen(port, () => {
      probe.close(() => {
        resolvePort(true);
      });
    });
  });
}

async function resolveLaunchPort(explicitPort) {
  if (explicitPort !== null) {
    const ok = await isPortAvailable(explicitPort);
    if (!ok) {
      throw new Error(`指定端口 ${String(explicitPort)} 已被占用，请更换端口（例如 --port 8788）。`);
    }
    return explicitPort;
  }
  for (let offset = 0; offset < MAX_PORT_SCAN; offset += 1) {
    const candidate = DEFAULT_PORT + offset;
    if (await isPortAvailable(candidate)) {
      if (offset > 0) {
        process.stdout.write(`提示：默认端口 ${String(DEFAULT_PORT)} 已被占用，自动改用端口 ${String(candidate)}。\n`);
      }
      return candidate;
    }
  }
  throw new Error(
    `端口 ${String(DEFAULT_PORT)}–${String(DEFAULT_PORT + MAX_PORT_SCAN - 1)} 均被占用，请用 --port 指定空闲端口。`,
  );
}

function detectLanIp() {
  const nets = networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (entries === undefined) continue;
    for (const info of entries) {
      if (info.family === "IPv4" && !info.internal) {
        return info.address;
      }
    }
  }
  return null;
}

async function waitForHealth(port, child, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${String(port)}/healthz`;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`服务进程提前退出（退出码 ${String(child.exitCode)}），请查看上方日志。`);
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        const body = await res.json();
        if (body !== null && typeof body === "object" && body.ok === true) {
          return body;
        }
      }
    } catch {
      await sleep(180);
      continue;
    }
    await sleep(180);
  }
  throw new Error(`等待服务就绪超时（${String(timeoutMs)} ms）：${url}`);
}

function openBrowser(url) {
  let command;
  let args;
  if (process.platform === "win32") {
    command = "cmd.exe";
    args = ["/d", "/c", "start", "", url];
  } else if (process.platform === "darwin") {
    command = "open";
    args = [url];
  } else {
    command = "xdg-open";
    args = [url];
  }
  try {
    const opener = spawn(command, args, { stdio: "ignore", detached: true });
    opener.on("error", () => {
      process.stdout.write(`提示：未能自动拉起浏览器，请手动打开 ${url}\n`);
    });
    opener.unref();
  } catch {
    process.stdout.write(`提示：未能自动拉起浏览器，请手动打开 ${url}\n`);
  }
}

function stopChild(child) {
  if (child.exitCode !== null || child.killed) return;
  child.kill("SIGTERM");
}

function modeDescription(mode) {
  if (mode === "replay") return "replay（免密钥离线回放；登录后可在顶栏「模型设置」切换联网）";
  if (mode === "mock") return "mock（内置本地演示脚本，无需网络与密钥）";
  if (mode === "live") return "live（实时联网调用大模型）";
  return "record（实时调用并录制回放夹具）";
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  assertNodeVersion();

  const rawEnvPort = process.env["PORT"]?.trim() ?? "";
  const explicitPort =
    options.port !== null
      ? options.port
      : rawEnvPort !== ""
        ? parsePortValue(rawEnvPort, "环境变量 PORT")
        : null;

  const mode = options.mode ?? (process.env["LLM_MODE"]?.trim() || "replay");
  if (!VALID_MODES.has(mode)) {
    throw new Error(`不支持的运行模式：${mode}（可选：replay / mock / live / record）`);
  }

  const dbInput = options.db ?? (process.env["DATABASE_PATH"]?.trim() || DEFAULT_DB_REL);
  const dbPath = resolve(ROOT, dbInput);

  process.stdout.write("\n正在启动 意卷 IntentForm ...\n");
  const needBuild = needsFrontendBuild(options.rebuild);
  ensureDependencies(needBuild);
  ensureFrontendBuilt(needBuild);
  const freshlySeeded = ensureDemoDatabase(dbPath);
  const sessionSecret = resolveSessionSecret();
  const port = await resolveLaunchPort(explicitPort);

  const serverEnv = {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    DATABASE_PATH: dbPath,
    WEB_INDEX_HTML,
    LLM_MODE: mode,
    SESSION_SECRET: sessionSecret,
    COOKIE_SECURE: process.env["COOKIE_SECURE"]?.trim() || "false",
    APP_ORIGIN: process.env["APP_ORIGIN"]?.trim() || "",
  };

  const child = spawn(process.execPath, ["--experimental-strip-types", SERVER_ENTRY], {
    cwd: ROOT,
    env: serverEnv,
    stdio: "inherit",
  });

  const handleSignal = () => {
    process.stdout.write("\n正在安全停止 意卷 IntentForm ...\n");
    stopChild(child);
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  try {
    await waitForHealth(port, child);
  } catch (error) {
    stopChild(child);
    throw error;
  }

  const localUrl = `http://127.0.0.1:${String(port)}`;
  const lanIp = detectLanIp();
  const dbDisplay = relative(ROOT, dbPath) || dbPath;

  const lines = [
    "",
    "============================================================",
    "  意卷 IntentForm 已启动就绪！",
    "------------------------------------------------------------",
    `  本机访问地址：${localUrl}`,
    ...(lanIp === null ? [] : [`  手机同网地址：http://${lanIp}:${String(port)}  （同 Wi-Fi 手机扫码/答题可用）`]),
    `  演示教师账号：${DEMO_EMAIL}`,
    `  演示教师密码：${DEMO_PASSWORD}${freshlySeeded ? "  （已自动初始化 2 份演示卷与 30 条记录）" : ""}`,
    `  当前运行模式：${modeDescription(mode)}`,
    `  本地数据文件：${dbDisplay}`,
    "------------------------------------------------------------",
    "  按 Ctrl+C（或直接关闭此窗口）即可安全停止服务",
    "============================================================",
    "",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);

  if (!options.noOpen) {
    openBrowser(localUrl);
  }

  await new Promise((resolveExit) => {
    child.once("exit", (code, signal) => {
      if (signal === null && code !== null && code !== 0) {
        process.exitCode = code;
      }
      resolveExit();
    });
  });
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`\n[启动失败] ${message}\n`);
  process.exitCode = 1;
});
