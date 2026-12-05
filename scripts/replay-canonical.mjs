#!/usr/bin/env node
/**
 * 规范化回放一致性校验（N-04）。
 *
 * 对同一段预置需求（`math-quadratic`）连续发起两次 `POST /api/generate`（`LLM_MODE=replay`），
 * 解析 SSE 帧（忽略 `:` 心跳注释），递归剥离挥发性计时字段（`ts`、`tMs`、`ms`，含 `stats.ms`）
 * 并按键名确定性排序序列化，断言两次规范化输出逐字节相等且 SHA-256 一致。
 *
 * 用法：
 *   node scripts/replay-canonical.mjs [--json] [--base-url <url>]
 */

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = resolve(import.meta.dirname, "..");
const SERVER_ENTRY = join(ROOT, "server", "src", "main.ts");

/**
 * 与 `packages/schema/src/presets.ts` 中的 `math-quadratic` 预置需求逐字一致，
 * 对应 `fixtures/replays/` 中 `generate.v7` + `deepseek-chat` 录制文件。
 */
const MATH_QUADRATIC_REQUIREMENT =
  "出一份初二数学《二次函数》的入门测验，8 道题：4 道单选、2 道填空、2 道简答，覆盖开口方向、顶点坐标、对称轴三个知识点，难度偏基础，每题 5 分。";

const VOLATILE_KEYS = new Set(["ts", "tMs", "ms"]);

function parseArgs(argv) {
  let json = false;
  let baseUrl = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--base-url") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new Error("--base-url 需要提供有效的 URL");
      }
      baseUrl = value.replace(/\/+$/, "");
      index += 1;
    } else if (arg.startsWith("--base-url=")) {
      const value = arg.slice("--base-url=".length).trim();
      if (value === "") throw new Error("--base-url 不能为空");
      baseUrl = value.replace(/\/+$/, "");
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return { json, baseUrl };
}

async function findFreePort() {
  const probe = createServer();
  probe.unref();
  await new Promise((done, fail) => {
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", done);
  });
  const address = probe.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise((done) => probe.close(done));
  if (port === 0) throw new Error("拿不到空闲端口");
  return port;
}

async function spawnReplayServer() {
  const workDir = mkdtempSync(join(tmpdir(), "intentform-replay-canonical-"));
  const dbPath = join(workDir, "replay.db");
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${String(port)}`;
  const sessionSecret = `replay-canonical-${randomUUID()}`;
  const env = {
    ...process.env,
    PORT: String(port),
    DATABASE_PATH: dbPath,
    SESSION_SECRET: sessionSecret,
    SESSION_TTL_HOURS: "1",
    COOKIE_SECURE: "false",
    APP_ORIGIN: baseUrl,
    LLM_MODE: "replay",
    LLM_REPLAY_SPEED: "instant",
    LLM_CHAT_MODEL: "deepseek-chat",
    LLM_API_KEY: "",
    ARGON2_MEMORY_KIB: "8192",
  };

  const child = spawn(process.execPath, ["--experimental-strip-types", SERVER_ENTRY], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });

  const cleanup = async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, "exit").catch(() => undefined);
    }
    rmSync(workDir, { recursive: true, force: true });
  };

  const deadline = Date.now() + 20_000;
  while (!stdout.includes(`127.0.0.1:${String(port)}`)) {
    if (child.exitCode !== null) {
      await cleanup();
      throw new Error(`回放服务启动失败（exit ${String(child.exitCode)}）：\n${stderr || stdout}`);
    }
    if (Date.now() > deadline) {
      await cleanup();
      throw new Error(`回放服务 20s 内未就绪：\n${stdout}\n${stderr}`);
    }
    await sleep(50);
  }

  return { baseUrl, cleanup };
}

/** 递归剥离挥发计时键，并按字典序稳定排列对象键。 */
function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (VOLATILE_KEYS.has(key)) continue;
      const entry = value[key];
      if (entry === undefined) continue;
      out[key] = canonicalizeValue(entry);
    }
    return out;
  }
  return value;
}

/** 解析 SSE 文本：忽略 `:` 注释（心跳），保留有序事件与 JSON 载荷。 */
function parseSseFrames(text) {
  const normalized = text.replace(/\r\n/g, "\n");
  const frames = [];
  for (const block of normalized.split("\n\n")) {
    let eventName = null;
    const dataLines = [];
    for (const rawLine of block.split("\n")) {
      if (rawLine === "" || rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) {
        eventName = rawLine.slice("event:".length).trim();
      } else if (rawLine.startsWith("data:")) {
        const payload = rawLine.slice("data:".length);
        dataLines.push(payload.startsWith(" ") ? payload.slice(1) : payload);
      }
    }
    if (dataLines.length === 0) continue;
    const payload = JSON.parse(dataLines.join("\n"));
    frames.push({ event: eventName ?? String(payload.type ?? ""), data: payload });
  }
  return frames;
}

function serializeCanonicalFrames(frames) {
  return frames
    .map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(canonicalizeValue(frame.data))}\n\n`)
    .join("");
}

async function runGenerateOnce(baseUrl, runIndex) {
  const origin = new URL(baseUrl).origin;
  const response = await fetch(`${baseUrl}/api/generate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      "x-intentform-csrf": "1",
    },
    body: JSON.stringify({ requirement: MATH_QUADRATIC_REQUIREMENT }),
  });

  const text = await response.text();
  if (response.status !== 200) {
    throw new Error(`第 ${String(runIndex)} 次 POST /api/generate 返回 ${String(response.status)}：${text.slice(0, 300)}`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("text/event-stream")) {
    throw new Error(`第 ${String(runIndex)} 次响应不是 SSE：${contentType}`);
  }
  const llmMode = response.headers.get("x-intentform-llm-mode");
  if (llmMode !== "replay") {
    throw new Error(`第 ${String(runIndex)} 次响应模式头应为 replay，实际 ${String(llmMode)}`);
  }

  const frames = parseSseFrames(text);
  if (frames.length === 0) {
    throw new Error(`第 ${String(runIndex)} 次 SSE 未解析出任何事件`);
  }
  for (const [offset, frame] of frames.entries()) {
    if (frame.data.seq !== offset + 1) {
      throw new Error(
        `第 ${String(runIndex)} 次第 ${String(offset + 1)} 帧 seq 应为 ${String(offset + 1)}，实际 ${String(frame.data.seq)}`,
      );
    }
  }
  const terminal = frames.at(-1)?.data;
  if (terminal?.type !== "done") {
    throw new Error(
      `第 ${String(runIndex)} 次未正常结束于 done，终态为 ${String(terminal?.type)}：${JSON.stringify(terminal)}`,
    );
  }
  const fieldCount = frames.filter((frame) => frame.data.type === "field").length;
  if (fieldCount === 0) {
    throw new Error(`第 ${String(runIndex)} 次回放未产出任何 field 事件`);
  }

  const canonical = serializeCanonicalFrames(frames);
  const sha256 = createHash("sha256").update(canonical, "utf8").digest("hex");
  const bytes = Buffer.byteLength(canonical, "utf8");
  return { canonical, sha256, events: frames.length, bytes };
}

async function main() {
  const { json, baseUrl } = parseArgs(process.argv.slice(2));
  const managed = baseUrl === null ? await spawnReplayServer() : null;
  const targetUrl = managed === null ? baseUrl : managed.baseUrl;

  try {
    const first = await runGenerateOnce(targetUrl, 1);
    const second = await runGenerateOnce(targetUrl, 2);

    if (first.canonical !== second.canonical || first.sha256 !== second.sha256) {
      throw new Error(
        `两次回放规范化输出不一致：run1=${first.sha256} (${String(first.bytes)}B/${String(first.events)} events) vs run2=${second.sha256} (${String(second.bytes)}B/${String(second.events)} events)`,
      );
    }

    const summary = {
      ok: true,
      sha256: first.sha256,
      events: first.events,
      bytes: first.bytes,
    };
    if (json) {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    } else {
      process.stdout.write(
        `[replay-canonical] PASS sha256=${summary.sha256} events=${String(summary.events)} bytes=${String(summary.bytes)}\n`,
      );
    }
  } finally {
    if (managed !== null) {
      await managed.cleanup();
    }
  }
}

await main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[replay-canonical] FAIL: ${message}\n`);
  process.exit(1);
});
