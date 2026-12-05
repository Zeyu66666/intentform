#!/usr/bin/env node
/**
 * 将 Claude Code 本地会话 JSONL 流式导出为已脱敏的 Markdown 记录。
 *
 * 约束（AGENTS.md §2 & §5）：
 *   - 仅使用 Node 内置模块（node:*），禁止依赖业务包或第三方包；
 *   - 真实姓名/路径用户名/邮箱/密钥/手机号/身份证号以占位符替换，不整段删文；
 *   - 末尾附 `## 脱敏记录` 列明各类别替换次数。
 *
 * 用法：
 *   node scripts/export-session.mjs [--input <path>] [--output <path>] [--title <topic>] [--session-id <id>]
 */

import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const DEFAULT_PROJECT_DIR = join(homedir(), ".claude", "projects", "D--project1-intentform");
const ALLOWED_EMAIL_DOMAINS = new Set(["example.com", "example.org"]);

function printUsage() {
  process.stdout.write(
    [
      "用法: node scripts/export-session.mjs [选项]",
      "",
      "选项:",
      "  --input <path>       输入 JSONL 路径（默认读取默认会话目录中最新的 .jsonl）",
      "  --output <path>      输出 Markdown 路径（省略则写到 stdout）",
      "  --title <topic>      导出标题主题",
      "  --session-id <id>    指定或过滤会话 ID",
      "  -h, --help           显示帮助",
      "",
    ].join("\n"),
  );
}

function findNewestJsonl(projectDir) {
  if (!existsSync(projectDir)) {
    throw new Error(`默认会话目录不存在：${projectDir}`);
  }
  const candidates = [];
  for (const name of readdirSync(projectDir)) {
    if (!name.endsWith(".jsonl")) continue;
    const fullPath = join(projectDir, name);
    const st = statSync(fullPath);
    if (!st.isFile()) continue;
    candidates.push({ fullPath, name, mtimeMs: st.mtimeMs });
  }
  if (candidates.length === 0) {
    throw new Error(`默认会话目录下未找到 .jsonl 文件：${projectDir}`);
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  return candidates[0].fullPath;
}

function resolveInputPath(inputFlag, sessionIdFlag) {
  if (inputFlag !== undefined) {
    const resolved = resolve(inputFlag);
    if (!existsSync(resolved)) {
      throw new Error(`输入文件不存在：${resolved}`);
    }
    return resolved;
  }
  if (sessionIdFlag !== undefined && sessionIdFlag.length > 0) {
    const direct = join(DEFAULT_PROJECT_DIR, `${sessionIdFlag}.jsonl`);
    if (existsSync(direct)) {
      return direct;
    }
  }
  return findNewestJsonl(DEFAULT_PROJECT_DIR);
}

function createRedactionCounts() {
  return {
    path: 0,
    email: 0,
    secret: 0,
    phone: 0,
    id: 0,
  };
}

/**
 * 按类别脱敏并累计替换次数。
 * 注意顺序：先密钥与邮箱，再路径，最后身份证（18位）与手机号（11位），避免跨规则误截断。
 */
function redactText(input, counts) {
  if (!input) return input;
  let text = input;

  // 1. 密钥 / 私钥块 / 凭据赋值（与 scripts/secret-scan.mjs 同源语义）
  const secretPatterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
    /\bsk-[A-Za-z0-9_-]{20,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\b[A-Z][A-Z0-9_]*(?:API_KEY|ACCESS_KEY|SECRET_KEY|AUTH_TOKEN|TOKEN|SECRET|PASSWORD|PASSWD)\s*=\s*["']?[A-Za-z0-9_.-]{16,}["']?/g,
    /\b(?:api[_-]?key|secret|token)["']?\s*[:=]\s*["'][A-Za-z0-9_.-]{24,}["']/gi,
  ];
  for (const regex of secretPatterns) {
    text = text.replace(regex, () => {
      counts.secret += 1;
      return "[REDACTED-SECRET]";
    });
  }

  // 2. 邮箱（保留 @example.com / @example.org 示例占位域名）
  text = text.replace(/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, (match, domain) => {
    if (ALLOWED_EMAIL_DOMAINS.has(String(domain).toLowerCase())) {
      return match;
    }
    counts.email += 1;
    return "[REDACTED-EMAIL]";
  });

  // 3. 本机路径（Windows 用户目录、macOS /Users、Linux /home、D:\project1 变体）
  const pathPatterns = [
    /[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)[^\\\s/"'`<>]+/g,
    /\/Users\/[^/\s"'`<>]+/g,
    /\/home\/[^/\s"'`<>]+/g,
    /[Dd]:(?:\\\\|\\|\/)project1(?:(?:\\\\|\\|\/)intentform)?(?=[\\/\s"'`.,;:!?()[\]{}<>\u4e00-\u9fff]|$)/g,
  ];
  for (const regex of pathPatterns) {
    text = text.replace(regex, () => {
      counts.path += 1;
      return "[REDACTED-PATH]";
    });
  }

  // 4. 中国大陆身份证号（18 位）与手机号（11 位）
  text = text.replace(/(?<!\d)\d{17}[\dXx](?!\d)/g, () => {
    counts.id += 1;
    return "[REDACTED-ID]";
  });
  text = text.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, () => {
    counts.phone += 1;
    return "[REDACTED-PHONE]";
  });

  return text;
}

function summarizeNonTextBlocks(kinds) {
  const tally = new Map();
  for (const kind of kinds) {
    tally.set(kind, (tally.get(kind) ?? 0) + 1);
  }
  return [...tally.entries()]
    .map(([kind, n]) => (n > 1 ? `${kind}×${n}` : kind))
    .join("、");
}

function extractMessageContent(content) {
  if (typeof content === "string") {
    const trimmed = content.trim();
    return {
      text: trimmed,
      nonTextKinds: [],
    };
  }
  if (!Array.isArray(content)) {
    return { text: "", nonTextKinds: [] };
  }

  const textParts = [];
  const nonTextKinds = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") {
      const t = block.text.trim();
      if (t.length > 0) textParts.push(t);
    } else if (block.type === "tool_use") {
      const toolName = typeof block.name === "string" && block.name.length > 0 ? block.name : "tool";
      nonTextKinds.push(`tool_use(${toolName})`);
    } else if (typeof block.type === "string" && block.type.length > 0) {
      nonTextKinds.push(block.type);
    } else {
      nonTextKinds.push("unknown");
    }
  }

  return {
    text: textParts.join("\n\n"),
    nonTextKinds,
  };
}

function formatTimestamp(ts) {
  if (typeof ts !== "string" || ts.length === 0) return "";
  return ts.replace("T", " ").replace(/\.\d+Z$/, "Z");
}

async function parseJsonlFile(inputPath, filterSessionId) {
  const rl = createInterface({
    input: createReadStream(inputPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  const turns = [];
  let detectedSessionId = filterSessionId ?? "";
  let firstTimestamp = "";
  let lastTimestamp = "";
  let totalLines = 0;
  let malformedLines = 0;

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    totalLines += 1;

    let record;
    try {
      record = JSON.parse(line);
    } catch {
      malformedLines += 1;
      continue;
    }
    if (!record || typeof record !== "object") continue;

    const recordSessionId =
      typeof record.sessionId === "string"
        ? record.sessionId
        : typeof record.session_id === "string"
          ? record.session_id
          : "";

    if (filterSessionId && recordSessionId && recordSessionId !== filterSessionId) {
      continue;
    }
    if (!detectedSessionId && recordSessionId) {
      detectedSessionId = recordSessionId;
    }

    const ts = typeof record.timestamp === "string" ? record.timestamp : "";
    if (ts) {
      if (!firstTimestamp) firstTimestamp = ts;
      lastTimestamp = ts;
    }

    if (record.type !== "user" && record.type !== "assistant") continue;
    const { text, nonTextKinds } = extractMessageContent(record.message?.content);
    if (text.length === 0 && nonTextKinds.length === 0) continue;

    turns.push({
      role: record.type,
      timestamp: ts,
      text,
      nonTextKinds,
      isSidechain: Boolean(record.isSidechain),
    });
  }

  if (!detectedSessionId) {
    detectedSessionId = basename(inputPath, ".jsonl");
  }

  return {
    turns,
    sessionId: detectedSessionId,
    firstTimestamp,
    lastTimestamp,
    totalLines,
    malformedLines,
  };
}

function renderMarkdown({
  inputPath,
  title,
  sessionId,
  firstTimestamp,
  lastTimestamp,
  turns,
  malformedLines,
}) {
  const counts = createRedactionCounts();
  const dateStr = (firstTimestamp || new Date().toISOString()).slice(0, 10);
  const safeTitle = title ? redactText(title, counts) : "Claude Code 会话原始导出";
  const safeSourceName = redactText(basename(inputPath), counts);

  const bodyLines = [];
  let userTextCount = 0;
  let assistantTextCount = 0;
  let collapsedTurnBuffer = [];

  const flushCollapsed = () => {
    if (collapsedTurnBuffer.length === 0) return;
    const allKinds = [];
    for (const item of collapsedTurnBuffer) {
      allKinds.push(...item.nonTextKinds);
    }
    const summary = summarizeNonTextBlocks(allKinds);
    bodyLines.push(`> _[折叠 ${collapsedTurnBuffer.length} 条工具/非文本交互：${summary}]_`);
    bodyLines.push("");
    collapsedTurnBuffer = [];
  };

  for (const turn of turns) {
    if (turn.text.length === 0) {
      collapsedTurnBuffer.push(turn);
      continue;
    }
    flushCollapsed();

    const roleLabel = turn.role === "user" ? "User" : "Assistant";
    if (turn.role === "user") userTextCount += 1;
    else assistantTextCount += 1;

    const tsLabel = formatTimestamp(turn.timestamp);
    const metaParts = [];
    if (tsLabel) metaParts.push(tsLabel);
    if (turn.isSidechain) metaParts.push("sidechain");
    const headingSuffix = metaParts.length > 0 ? ` (${metaParts.join(" · ")})` : "";

    bodyLines.push(`### ${roleLabel}${headingSuffix}`);
    bodyLines.push("");
    bodyLines.push(redactText(turn.text, counts));
    if (turn.nonTextKinds.length > 0) {
      bodyLines.push("");
      bodyLines.push(`> _[附带非文本块：${summarizeNonTextBlocks(turn.nonTextKinds)}]_`);
    }
    bodyLines.push("");
  }
  flushCollapsed();

  const totalRedactions = counts.path + counts.email + counts.secret + counts.phone + counts.id;
  const headerLines = [
    `# raw · ${dateStr} · ${safeTitle}`,
    "",
    "> 本文件由 `scripts/export-session.mjs` 从 Claude Code 本地 `.jsonl` 原始会话流式导出并脱敏。",
    "",
    `- 会话 ID：\`${sessionId}\``,
    `- 来源文件：\`${safeSourceName}\``,
    `- 时间范围：${formatTimestamp(firstTimestamp) || "未知"} ～ ${formatTimestamp(lastTimestamp) || "未知"}`,
    `- 文本轮次：User ${userTextCount} 轮 / Assistant ${assistantTextCount} 轮（共采集 ${turns.length} 条记录${malformedLines > 0 ? `，跳过 ${malformedLines} 行损坏 JSON` : ""}）`,
    "",
    "---",
    "",
    "## 对话实录",
    "",
  ];

  const redactionFooter = [
    "---",
    "",
    "## 脱敏记录",
    "",
    totalRedactions === 0
      ? "无需替换：经扫描未命中需脱敏信息（共 0 处）。"
      : `共完成 **${totalRedactions}** 处占位符替换（保留原文结构，未整段删文）：`,
    "",
    "| 类别 | 占位符 | 替换次数 |",
    "|---|---|---:|",
    `| 本机路径 | \`[REDACTED-PATH]\` | ${counts.path} |`,
    `| 邮箱地址（不含 \`@example.com\` / \`@example.org\`） | \`[REDACTED-EMAIL]\` | ${counts.email} |`,
    `| 密钥与凭据（\`sk-*\` / \`gh*_\` / \`AKIA*\` / 环境变量赋值） | \`[REDACTED-SECRET]\` | ${counts.secret} |`,
    `| 手机号码（中国大陆 11 位） | \`[REDACTED-PHONE]\` | ${counts.phone} |`,
    `| 身份证号（中国大陆 18 位） | \`[REDACTED-ID]\` | ${counts.id} |`,
    "",
  ];

  return [...headerLines, ...bodyLines, ...redactionFooter].join("\n");
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        input: { type: "string" },
        output: { type: "string" },
        title: { type: "string" },
        "session-id": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    });
  } catch (error) {
    process.stderr.write(`参数错误：${error instanceof Error ? error.message : String(error)}\n`);
    printUsage();
    process.exitCode = 2;
    return;
  }

  const { values } = parsed;
  if (values.help) {
    printUsage();
    return;
  }

  let inputPath;
  try {
    inputPath = resolveInputPath(values.input, values["session-id"]);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
    return;
  }

  const parsedSession = await parseJsonlFile(inputPath, values["session-id"]);
  const markdown = renderMarkdown({
    inputPath,
    title: values.title ?? "",
    sessionId: parsedSession.sessionId,
    firstTimestamp: parsedSession.firstTimestamp,
    lastTimestamp: parsedSession.lastTimestamp,
    turns: parsedSession.turns,
    malformedLines: parsedSession.malformedLines,
  });

  if (values.output) {
    const outPath = resolve(values.output);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, markdown, "utf8");
    process.stdout.write(`已导出至 ${outPath}\n`);
  } else {
    process.stdout.write(markdown);
  }
}

await main();
