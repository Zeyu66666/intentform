#!/usr/bin/env node
/**
 * 单一事实源指标采集、文档同步与一致性校验（N-05）。
 *
 * 用法：
 *   node scripts/metrics.mjs          # 实跑 pnpm test + pnpm verify + git 统计并写入 docs/evidence/metrics.json
 *   node scripts/metrics.mjs --sync   # 同上，并同步更新 README.md 与 docs/deliverables/README.md 的受控区
 *   node scripts/metrics.mjs --check  # 只读快检：校验 metrics.json、两份 README 及作品介绍 DOCX/PDF 上下文指标、文件头/体积与时间戳鲜度
 */

import { checkBrowserReport } from "./browser-summary.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
const METRICS_PATH = join(ROOT, "docs", "evidence", "metrics.json");
const ROOT_README_PATH = join(ROOT, "README.md");
const DELIVERABLES_README_PATH = join(ROOT, "docs", "deliverables", "README.md");
const DELIVERABLES_DOCX_PATH = join(ROOT, "docs", "deliverables", "作品介绍-意卷IntentForm.docx");
const DELIVERABLES_PDF_PATH = join(ROOT, "docs", "deliverables", "作品介绍-意卷IntentForm.pdf");

const MARKER_START = "<!-- metrics:start -->";
const MARKER_END = "<!-- metrics:end -->";
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

const MAX_DELIVERABLE_BYTES = 32 * 1024 * 1024;
const MAX_INFLATED_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_INFLATED_BYTES = 32 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 4096;
const MAX_PDF_OBJECTS = 20_000;
const MAX_OBJSTM_ENTRIES = 5000;
const MAX_EXTRACTED_CHARS = 500_000;

function parseArgs(argv) {
  let sync = false;
  let check = false;
  for (const arg of argv) {
    if (arg === "--sync") {
      sync = true;
    } else if (arg === "--check") {
      check = true;
    } else {
      throw new Error(`未知参数：${arg}（仅支持 --sync 或 --check）`);
    }
  }
  if (sync && check) {
    throw new Error("--sync 与 --check 不能同时使用");
  }
  return { sync, check };
}

function stripAnsi(text) {
  return text.replace(ANSI_ESCAPE_RE, "");
}

function runPnpm(args) {
  const isWin = process.platform === "win32";
  const command = isWin ? "cmd.exe" : "pnpm";
  const finalArgs = isWin ? ["/d", "/s", "/c", "pnpm", ...args] : args;
  const result = spawnSync(command, finalArgs, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new Error(`执行 pnpm ${args.join(" ")} 失败：${result.error.message}`);
  }
  const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (result.status !== 0) {
    throw new Error(
      `pnpm ${args.join(" ")} 退出码 ${String(result.status)}：\n${stripAnsi(combined).trim().slice(-2000)}`,
    );
  }
  return stripAnsi(combined);
}

function runGit(args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
}

function parseVitestSummary(output) {
  const filesMatch = output.match(/Test Files\s+(\d+)\s+passed/);
  const testsMatch = output.match(/\bTests\s+(\d+)\s+passed/);
  if (filesMatch === null || testsMatch === null) {
    throw new Error("无法从 pnpm test 输出解析 Test Files / Tests 通过数量");
  }
  return {
    testFiles: Number.parseInt(filesMatch[1], 10),
    tests: Number.parseInt(testsMatch[1], 10),
  };
}

function parseVerifySummary(output) {
  const totalMatch = output.match(/\[verify\]\s+全部通过（(\d+)\/(\d+)）/);
  if (totalMatch === null) {
    throw new Error("无法从 pnpm verify 输出解析 `[verify] 全部通过（N/N）`");
  }
  const passed = Number.parseInt(totalMatch[1], 10);
  const total = Number.parseInt(totalMatch[2], 10);
  if (passed !== total || total <= 0) {
    throw new Error(`pnpm verify 通过数异常：${String(passed)}/${String(total)}`);
  }
  const vcNumbers = [];
  for (const match of output.matchAll(/\[verify\]\s+VC(\d+)\b/g)) {
    vcNumbers.push(Number.parseInt(match[1], 10));
  }
  if (vcNumbers.length !== total) {
    throw new Error(
      `pnpm verify 明细条目数（${String(vcNumbers.length)}）与汇总总数（${String(total)}）不一致`,
    );
  }
  const sorted = [...vcNumbers].sort((left, right) => left - right);
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i] !== i + 1) {
      throw new Error(
        `pnpm verify 存在跳号或重复 VC：预期第 ${String(i + 1)} 项为 VC${String(i + 1)}，实际为 VC${String(sorted[i])}`,
      );
    }
  }
  return {
    vcCount: total,
    vcRange: `VC1–VC${String(total)}`,
  };
}

// 浏览器记录单独生成。指标同步只读取已通过的逐步结果，不把脚本里的步骤数当成实测。
function browserStepCount() {
  const report = JSON.parse(readFileSync(join(ROOT, "docs/evidence/browser-fixes-20261222.json"), "utf8"));
  return checkBrowserReport(report);
}

function collectMetrics() {
  const testOutput = runPnpm(["test"]);
  const { testFiles, tests } = parseVitestSummary(testOutput);

  const verifyOutput = runPnpm(["verify"]);
  const { vcCount, vcRange } = parseVerifySummary(verifyOutput);

  const commitCountRaw = runGit(["rev-list", "--count", "HEAD"]);
  const commit = runGit(["rev-parse", "--short", "HEAD"]);
  const commitCount = Number.parseInt(commitCountRaw, 10);
  if (!Number.isInteger(commitCount) || commitCount <= 0) {
    throw new Error(`git rev-list --count HEAD 返回非法数值：${commitCountRaw}`);
  }
  if (!/^[0-9a-f]{4,40}$/i.test(commit)) {
    throw new Error(`git rev-parse --short HEAD 返回非法 commit：${commit}`);
  }

  return {
    generatedAt: new Date().toISOString().slice(0, 10),
    commit,
    commitCount,
    testFiles,
    tests,
    vcCount,
    vcRange,
    browserSteps: browserStepCount(),
  };
}

function validateMetrics(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("metrics.json 根节点必须是 JSON 对象");
  }
  const required = ["generatedAt", "commit", "commitCount", "testFiles", "tests", "vcCount", "vcRange", "browserSteps"];
  for (const key of required) {
    if (!Object.hasOwn(raw, key)) {
      throw new Error(`metrics.json 缺少必填字段：${key}`);
    }
  }
  if (typeof raw.generatedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.generatedAt)) {
    throw new Error(`metrics.json generatedAt 格式非法：${String(raw.generatedAt)}`);
  }
  const parsedDate = Date.parse(`${raw.generatedAt}T00:00:00Z`);
  if (Number.isNaN(parsedDate) || new Date(parsedDate).toISOString().slice(0, 10) !== raw.generatedAt) {
    throw new Error(`metrics.json generatedAt 不是有效公历日期：${raw.generatedAt}`);
  }
  if (typeof raw.commit !== "string" || !/^[0-9a-f]{4,40}$/i.test(raw.commit)) {
    throw new Error(`metrics.json commit 格式非法：${String(raw.commit)}`);
  }
  for (const numKey of ["commitCount", "testFiles", "tests", "vcCount", "browserSteps"]) {
    const val = raw[numKey];
    if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
      throw new Error(`metrics.json ${numKey} 必须是正整数，实际：${String(val)}`);
    }
  }
  const expectedRange = `VC1–VC${String(raw.vcCount)}`;
  if (raw.vcRange !== expectedRange) {
    throw new Error(
      `metrics.json vcRange 与 vcCount 语义不一致（期望 ${expectedRange}，实际 ${String(raw.vcRange)}）`,
    );
  }
  return raw;
}

function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function replaceMarkerBlock(text, innerContent, fileLabel) {
  const startIdx = text.indexOf(MARKER_START);
  const endIdx = text.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`${fileLabel} 缺少受控标记 ${MARKER_START} … ${MARKER_END}`);
  }
  const before = text.slice(0, startIdx + MARKER_START.length);
  const after = text.slice(endIdx);
  return `${before}\n${innerContent}\n${after}`;
}

function renderRootReadmeMarker(metrics) {
  return `> 指标单一事实源：[\`docs/evidence/metrics.json\`](docs/evidence/metrics.json)（更新于 ${metrics.generatedAt} · ${String(metrics.testFiles)} 个测试文件 / ${String(metrics.tests)} 条用例 · HTTP 闭环 ${metrics.vcRange}，由 \`node scripts/metrics.mjs --sync\` 同步）。`;
}

function renderDeliverablesReadmeMarker(metrics) {
  return `- 最新指标事实源（\`docs/evidence/metrics.json\`，更新于 ${metrics.generatedAt}）：${String(metrics.testFiles)} 个测试文件 / ${String(metrics.tests)} 条用例，HTTP 闭环 ${metrics.vcRange}（${String(metrics.vcCount)}/${String(metrics.vcCount)}），由 \`node scripts/metrics.mjs --sync\` 自动同步；\`build_intro_v3.py\` 生成 \`作品介绍-意卷IntentForm.docx\` 时直接读取该文件。`;
}

function replaceRequired(text, pattern, replacement, label) {
  if (!pattern.test(text)) {
    throw new Error(`README.md 缺少预期指标段落（${label}），无法静默跳过同步`);
  }
  return text.replace(pattern, replacement);
}

function transformRootReadme(rawText, metrics) {
  const eol = detectEol(rawText);
  let normalized = rawText.replace(/\r\n/g, "\n");
  normalized = replaceMarkerBlock(normalized, renderRootReadmeMarker(metrics), "README.md");
  normalized = replaceRequired(
    normalized,
    /(# = node scripts\/verify\.mjs，)VC\d+–VC\d+/,
    `$1${metrics.vcRange}`,
    "命令行 verify VC 范围",
  );
  normalized = replaceRequired(
    normalized,
    /(\| `pnpm test` \| )\d+ 个测试文件 \/ \d+ 条用例/,
    `$1${String(metrics.testFiles)} 个测试文件 / ${String(metrics.tests)} 条用例`,
    "测试模块与用例数表行",
  );
  normalized = replaceRequired(
    normalized,
    /(\| `node scripts\/verify\.mjs` \| HTTP 语义闭环 )VC\d+–VC\d+/,
    `$1${metrics.vcRange}`,
    "verify 表行 VC 范围",
  );
  normalized = replaceRequired(
    normalized,
    /(\[verify\] 全部通过（)\d+\/\d+(）)/,
    `$1${String(metrics.vcCount)}/${String(metrics.vcCount)}$2`,
    "verify 期望输出通过数",
  );
  return eol === "\r\n" ? normalized.replace(/\n/g, "\r\n") : normalized;
}

function transformDeliverablesReadme(rawText, metrics) {
  const eol = detectEol(rawText);
  let normalized = rawText.replace(/\r\n/g, "\n");
  normalized = replaceMarkerBlock(
    normalized,
    renderDeliverablesReadmeMarker(metrics),
    "docs/deliverables/README.md",
  );
  return eol === "\r\n" ? normalized.replace(/\n/g, "\r\n") : normalized;
}

function writeMetricsFile(metrics) {
  mkdirSync(dirname(METRICS_PATH), { recursive: true });
  writeFileSync(METRICS_PATH, `${JSON.stringify(metrics, null, 2)}\n`, "utf8");
}

function syncDocs(metrics) {
  const rootRaw = readFileSync(ROOT_README_PATH, "utf8");
  const rootNext = transformRootReadme(rootRaw, metrics);
  if (rootNext !== rootRaw) {
    writeFileSync(ROOT_README_PATH, rootNext, "utf8");
  }

  const delivRaw = readFileSync(DELIVERABLES_README_PATH, "utf8");
  const delivNext = transformDeliverablesReadme(delivRaw, metrics);
  if (delivNext !== delivRaw) {
    writeFileSync(DELIVERABLES_README_PATH, delivNext, "utf8");
  }
}

function decodeUtf16Hex(hex) {
  const clean = hex.length % 2 === 1 ? `0${hex}` : hex;
  const bytes = Buffer.from(clean, "hex");
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return out === "" && bytes.length === 1 ? String.fromCharCode(bytes[0]) : out;
}

function parseToUnicodeCmap(cmapText) {
  const map = new Map();
  let codeBytes = 1;
  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/gu)) {
    for (const entry of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/gu)) {
      if (entry[1].length >= 4) codeBytes = 2;
      map.set(Number.parseInt(entry[1], 16), decodeUtf16Hex(entry[2]));
    }
  }
  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/gu)) {
    for (const entry of block[1].matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/gu,
    )) {
      if (entry[1].length >= 4) codeBytes = 2;
      const lo = Number.parseInt(entry[1], 16);
      const hi = Number.parseInt(entry[2], 16);
      if (entry[3] !== undefined) {
        const base = Number.parseInt(entry[3], 16);
        for (let c = lo; c <= hi && c - lo <= 4096; c += 1) {
          map.set(c, String.fromCodePoint(base + (c - lo)));
        }
      } else {
        const targets = [...entry[4].matchAll(/<([0-9a-fA-F]+)>/gu)].map((item) =>
          decodeUtf16Hex(item[1]),
        );
        for (let i = 0; i < targets.length && lo + i <= hi; i += 1) {
          map.set(lo + i, targets[i]);
        }
      }
    }
  }
  return { map, codeBytes };
}

function extractNestedDict(source, key) {
  const idx = source.indexOf(key);
  if (idx < 0) return "";
  const afterKey = source.slice(idx + key.length).trimStart();
  if (!afterKey.startsWith("<<")) return "";
  let depth = 0;
  for (let i = 0; i < afterKey.length - 1; i += 1) {
    if (afterKey[i] === "<" && afterKey[i + 1] === "<") {
      depth += 1;
      i += 1;
    } else if (afterKey[i] === ">" && afterKey[i + 1] === ">") {
      depth -= 1;
      i += 1;
      if (depth === 0) return afterKey.slice(0, i + 1);
    }
  }
  return "";
}

function resolvePdfSubdict(objs, container, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const ref = new RegExp(`${escaped}\\s+(\\d+)\\s+\\d+\\s+R`, "u").exec(container);
  if (ref !== null) {
    return objs.get(Number.parseInt(ref[1], 10))?.dict ?? "";
  }
  return extractNestedDict(container, key);
}

function decodePdfHexString(hex, font) {
  const step = font.codeBytes * 2;
  let out = "";
  for (let i = 0; i + step <= hex.length; i += step) {
    const code = Number.parseInt(hex.slice(i, i + step), 16);
    out += font.map.get(code) ?? (code >= 32 && code < 127 ? String.fromCharCode(code) : "");
  }
  return out;
}

function decodePdfLiteralString(text, font) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (text[i] === "\\" && i + 1 < text.length) {
      i += 1;
      const ch = text[i];
      if (ch >= "0" && ch <= "7") {
        const oct = /^[0-7]{1,3}/u.exec(text.slice(i, i + 3))?.[0] ?? ch;
        i += oct.length - 1;
        code = Number.parseInt(oct, 8);
      } else {
        const escaped = { n: 10, r: 13, t: 9, b: 8, f: 12 }[ch];
        code = escaped ?? text.charCodeAt(i);
      }
    }
    out += font.map.get(code) ?? (code >= 32 && code < 127 ? String.fromCharCode(code) : "");
  }
  return out;
}

/**
 * 仅提取 PDF 间接对象的顶层字典内容，剥离嵌套 `<< ... >>`、字面串 `(...)`、十六进制串 `<...>` 与 `%` 注释，
 * 避免 `/Type /ObjStm`、`/N`、`/First` 被嵌套字典或字符串中的同名片段误匹配。
 */
function extractTopLevelPdfDict(raw) {
  const start = raw.indexOf("<<");
  if (start < 0) return "";
  let depth = 0;
  let out = "";
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (ch === "%") {
      while (i < raw.length && raw[i] !== "\n" && raw[i] !== "\r") i += 1;
      if (depth === 1) out += " ";
      continue;
    }
    if (ch === "(") {
      let parenDepth = 1;
      i += 1;
      while (i < raw.length && parenDepth > 0) {
        if (raw[i] === "\\") {
          i += 2;
          continue;
        }
        if (raw[i] === "(") parenDepth += 1;
        else if (raw[i] === ")") parenDepth -= 1;
        if (parenDepth > 0) i += 1;
      }
      if (depth === 1) out += " ";
      continue;
    }
    if (ch === "<" && next === "<") {
      depth += 1;
      i += 1;
      if (depth === 2) out += " ";
      continue;
    }
    if (ch === ">" && next === ">") {
      depth -= 1;
      i += 1;
      if (depth <= 0) break;
      continue;
    }
    if (ch === "<") {
      i += 1;
      while (i < raw.length && raw[i] !== ">") i += 1;
      if (depth === 1) out += " ";
      continue;
    }
    if (depth === 1) out += ch;
  }
  return out;
}

/**
 * 有界受控文本抽取器：仅面向本仓库 `build_intro_v3.py` 生成并经 Word/LibreOffice 导出的
 * `作品介绍-意卷IntentForm.pdf`（非通用不可信 PDF 解析器）。
 * 强制限制输入体积、解压上限、对象数与字符上限，拒绝加密文件与越界 ObjStm。
 */
function readPdfPlainText(pdfBuffer) {
  if (pdfBuffer.length > MAX_DELIVERABLE_BYTES) {
    throw new Error(`PDF 体积超过上限（${String(MAX_DELIVERABLE_BYTES)} 字节）`);
  }
  const raw = pdfBuffer.toString("latin1");
  if (/\/Encrypt\b/u.test(raw)) {
    throw new Error("不支持加密 PDF 交付物");
  }
  const objs = new Map();
  let totalInflatedBytes = 0;
  for (const match of raw.matchAll(/(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/gu)) {
    if (objs.size >= MAX_PDF_OBJECTS) {
      throw new Error(`PDF 间接对象超过上限（${String(MAX_PDF_OBJECTS)}）`);
    }
    const id = Number.parseInt(match[1], 10);
    const body = match[2];
    const streamMatch = /stream\r?\n([\s\S]*?)\r?\nendstream/u.exec(body);
    let stream = null;
    if (streamMatch !== null) {
      const rawBytes = Buffer.from(streamMatch[1], "latin1");
      if (/\/Filter\s*(?:\[\s*)?\/FlateDecode\b/u.test(body)) {
        try {
          stream = inflateSync(rawBytes, { maxOutputLength: MAX_INFLATED_BYTES });
        } catch {
          stream = null;
        }
      } else if (rawBytes.length <= MAX_INFLATED_BYTES) {
        stream = rawBytes;
      }
      if (stream !== null) {
        totalInflatedBytes += stream.length;
        if (totalInflatedBytes > MAX_TOTAL_INFLATED_BYTES) {
          throw new Error(`PDF 解压流累计体积超过上限（${String(MAX_TOTAL_INFLATED_BYTES)} 字节）`);
        }
      }
    }
    const dict = streamMatch !== null ? body.slice(0, streamMatch.index) : body;
    objs.set(id, { dict, stream });
    const topDict = extractTopLevelPdfDict(dict);
    if (/\/Type\s*\/ObjStm\b/u.test(topDict)) {
      if (stream === null) {
        throw new Error("PDF /ObjStm 缺少可读流");
      }
      const nMatches = [...topDict.matchAll(/\/N\s+([^\s/<>[\]()]+)/gu)];
      const firstMatches = [...topDict.matchAll(/\/First\s+([^\s/<>[\]()]+)/gu)];
      if (
        nMatches.length !== 1 ||
        firstMatches.length !== 1 ||
        !/^\d+$/u.test(nMatches[0][1]) ||
        !/^\d+$/u.test(firstMatches[0][1])
      ) {
        throw new Error("PDF /ObjStm 缺少或损坏 /N / /First 头部");
      }
      const count = Number.parseInt(nMatches[0][1], 10);
      const first = Number.parseInt(firstMatches[0][1], 10);
      if (
        !Number.isInteger(count) ||
        count <= 0 ||
        count > MAX_OBJSTM_ENTRIES ||
        !Number.isInteger(first) ||
        first < 0 ||
        first >= stream.length
      ) {
        throw new Error("PDF /ObjStm 头部数量或偏移越界");
      }
      const headerTokens = stream
        .subarray(0, first)
        .toString("latin1")
        .trim()
        .split(/\s+/u)
        .filter((token) => token !== "");
      if (headerTokens.length !== count * 2) {
        throw new Error("PDF /ObjStm 索引表长度异常");
      }
      const bodyText = stream.subarray(first).toString("latin1");
      const pairs = [];
      for (let i = 0; i < count * 2; i += 2) {
        const idToken = headerTokens[i];
        const offsetToken = headerTokens[i + 1];
        if (!/^\d+$/u.test(idToken) || !/^\d+$/u.test(offsetToken)) {
          throw new Error("PDF /ObjStm 索引表包含非法整数");
        }
        const subId = Number.parseInt(idToken, 10);
        const offset = Number.parseInt(offsetToken, 10);
        if (
          !Number.isInteger(subId) ||
          subId <= 0 ||
          !Number.isInteger(offset) ||
          offset < 0 ||
          offset >= bodyText.length
        ) {
          throw new Error("PDF /ObjStm 条目偏移越界");
        }
        if (pairs.length > 0 && offset <= pairs[pairs.length - 1][1]) {
          throw new Error("PDF /ObjStm 索引偏移必须严格递增");
        }
        pairs.push([subId, offset]);
      }
      for (let i = 0; i < pairs.length; i += 1) {
        if (objs.size >= MAX_PDF_OBJECTS) {
          throw new Error(`PDF 间接对象超过上限（${String(MAX_PDF_OBJECTS)}）`);
        }
        const [subId, offset] = pairs[i];
        const nextOffset = i + 1 < pairs.length ? pairs[i + 1][1] : bodyText.length;
        if (nextOffset <= offset || nextOffset > bodyText.length) {
          throw new Error("PDF /ObjStm 索引非严格递增或越界");
        }
        const entrySlice = bodyText.slice(offset, nextOffset);
        if (entrySlice.trim() === "") {
          throw new Error("PDF /ObjStm 条目内容为空");
        }
        if (!objs.has(subId)) {
          objs.set(subId, { dict: entrySlice, stream: null });
        }
      }
    }
  }

  const fontCache = new Map();
  const resolveFont = (fontObjId) => {
    if (fontCache.has(fontObjId)) return fontCache.get(fontObjId);
    const entry = objs.get(fontObjId);
    let info = { map: new Map(), codeBytes: 1 };
    if (entry !== undefined) {
      const toUnicode = /\/ToUnicode\s+(\d+)\s+\d+\s+R/u.exec(entry.dict);
      if (toUnicode !== null) {
        const cmapStream = objs.get(Number.parseInt(toUnicode[1], 10))?.stream;
        if (cmapStream !== null && cmapStream !== undefined) {
          info = parseToUnicodeCmap(cmapStream.toString("latin1"));
        }
      }
      if (/\/Subtype\s*\/Type0\b|\/Identity-H\b/u.test(entry.dict)) {
        info = { map: info.map, codeBytes: 2 };
      }
    }
    fontCache.set(fontObjId, info);
    return info;
  };

  let extracted = "";
  const appendText = (chunk) => {
    if (chunk === "") return;
    if (extracted.length + chunk.length > MAX_EXTRACTED_CHARS) {
      throw new Error(`PDF 提取文本超过上限（${String(MAX_EXTRACTED_CHARS)} 字符）`);
    }
    extracted += chunk;
  };
  for (const [, obj] of objs) {
    if (!/\/Type\s*\/Page\b/u.test(obj.dict) || /\/Type\s*\/Pages\b/u.test(obj.dict)) continue;
    const resources = resolvePdfSubdict(objs, obj.dict, "/Resources");
    const fontDict = resolvePdfSubdict(objs, resources, "/Font");
    const pageFonts = new Map();
    for (const fontRef of fontDict.matchAll(/\/([A-Za-z0-9_.-]+)\s+(\d+)\s+\d+\s+R/gu)) {
      pageFonts.set(fontRef[1], resolveFont(Number.parseInt(fontRef[2], 10)));
    }
    const contentIds = [];
    const singleRef = /\/Contents\s+(\d+)\s+\d+\s+R/u.exec(obj.dict);
    const arrayRef = /\/Contents\s*\[([^\]]+)\]/u.exec(obj.dict);
    if (singleRef !== null) {
      const targetId = Number.parseInt(singleRef[1], 10);
      const target = objs.get(targetId);
      if (target !== undefined && target.dict.trimStart().startsWith("[")) {
        for (const ref of target.dict.matchAll(/(\d+)\s+\d+\s+R/gu)) {
          contentIds.push(Number.parseInt(ref[1], 10));
        }
      } else {
        contentIds.push(targetId);
      }
    } else if (arrayRef !== null) {
      for (const ref of arrayRef[1].matchAll(/(\d+)\s+\d+\s+R/gu)) {
        contentIds.push(Number.parseInt(ref[1], 10));
      }
    }
    let currentFont = { map: new Map(), codeBytes: 1 };
    for (const contentId of contentIds) {
      const stream = objs.get(contentId)?.stream?.toString("latin1");
      if (stream === undefined) continue;
      const opRe =
        /\/([A-Za-z0-9_.-]+)\s+[\d.-]+\s+Tf|<([0-9a-fA-F]+)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:<[^>]*>|\((?:\\.|[^\\)])*\)|[^\]])*)\]\s*TJ/gu;
      for (const token of stream.matchAll(opRe)) {
        if (token[1] !== undefined) {
          currentFont = pageFonts.get(token[1]) ?? currentFont;
        } else if (token[2] !== undefined) {
          appendText(decodePdfHexString(token[2], currentFont));
        } else if (token[3] !== undefined) {
          appendText(decodePdfLiteralString(token[3], currentFont));
        } else if (token[4] !== undefined) {
          for (const part of token[4].matchAll(/<([0-9a-fA-F]+)>|\(((?:\\.|[^\\)])*)\)/gu)) {
            appendText(
              part[1] !== undefined
                ? decodePdfHexString(part[1], currentFont)
                : decodePdfLiteralString(part[2], currentFont),
            );
          }
        }
      }
    }
  }
  if (extracted.trim() === "") {
    throw new Error("未能提取到可读文字层");
  }
  return extracted;
}

function readDocxPlainText(docxPath) {
  const fileStat = statSync(docxPath);
  if (fileStat.size > MAX_DELIVERABLE_BYTES) {
    throw new Error(`DOCX 体积超过上限（${String(MAX_DELIVERABLE_BYTES)} 字节）`);
  }
  const buf = readFileSync(docxPath);
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("DOCX 缺少 ZIP EOCD 目录尾");
  }
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount > MAX_ZIP_ENTRIES || cdOffset >= buf.length) {
    throw new Error("DOCX ZIP 目录条目数或偏移越界");
  }
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("DOCX ZIP Central Directory 损坏");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const entryEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (entryEnd > buf.length) {
      throw new Error("DOCX ZIP Central Directory 条目越界");
    }
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor = entryEnd;
    if (name !== "word/document.xml") continue;

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error("DOCX 本地文件头损坏（word/document.xml）");
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (compressedSize > MAX_INFLATED_BYTES || dataStart + compressedSize > buf.length) {
      throw new Error("DOCX word/document.xml 压缩区块越界或超限");
    }
    const compressed = buf.subarray(dataStart, dataStart + compressedSize);
    const xmlBuffer =
      method === 0
        ? compressed
        : method === 8
          ? inflateRawSync(compressed, { maxOutputLength: MAX_INFLATED_BYTES })
          : null;
    if (xmlBuffer === null) {
      throw new Error(`DOCX word/document.xml 使用了不支持的压缩方式：${String(method)}`);
    }
    if (xmlBuffer.length > MAX_INFLATED_BYTES) {
      throw new Error("DOCX word/document.xml 解压体积超限");
    }
    return xmlBuffer.toString("utf8").replace(/<[^>]+>/gu, "");
  }
  throw new Error("DOCX 缺少 word/document.xml");
}

function checkAll() {
  if (!existsSync(METRICS_PATH)) {
    throw new Error(`缺少 ${METRICS_PATH}，请先运行 node scripts/metrics.mjs --sync`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(METRICS_PATH, "utf8"));
  } catch (error) {
    throw new Error(`metrics.json 解析失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const metrics = validateMetrics(parsed);

  const mismatches = [];
  if (metrics.browserSteps !== browserStepCount()) mismatches.push("浏览器步骤数不一致");

  const rootRaw = readFileSync(ROOT_README_PATH, "utf8");
  const rootExpected = transformRootReadme(rootRaw, metrics);
  if (rootRaw !== rootExpected) {
    mismatches.push("README.md 与 docs/evidence/metrics.json 不一致");
  }

  const delivRaw = readFileSync(DELIVERABLES_README_PATH, "utf8");
  const delivExpected = transformDeliverablesReadme(delivRaw, metrics);
  if (delivRaw !== delivExpected) {
    mismatches.push("docs/deliverables/README.md 与 docs/evidence/metrics.json 不一致");
  }

  const requiredPhrases = [
    ["概览", `截至${metrics.generatedAt}，代码库有${metrics.commitCount}次提交。${metrics.testFiles}个测试文件中的${metrics.tests}项测试通过，${metrics.vcCount}项接口验收通过`],
    ["全书导读", `${metrics.tests}项自动化测试、${metrics.browserSteps}步浏览器操作`],
    ["第五章命令清单", `启动针对服务接口与实时流的${metrics.vcCount}项端到端自动化验收`],
    ["第六章验证范围", `${metrics.tests}项测试检查代码逻辑，${metrics.vcCount}项接口验收检查`],
    ["第六章6.1节统计", `${metrics.generatedAt}的统计覆盖${metrics.testFiles}个测试文件，共${metrics.tests}项测试`],
    ["第六章浏览器步骤", `生产版在Chrome中通过${metrics.browserSteps}步自动化操作`],
  ];

  if (!existsSync(DELIVERABLES_DOCX_PATH)) {
    mismatches.push("缺少 docs/deliverables/作品介绍-意卷IntentForm.docx（请运行 python docs/deliverables/build_intro_v3.py 重建）");
  } else {
    const docxCompact = readDocxPlainText(DELIVERABLES_DOCX_PATH).replace(/\s+/gu, "");
    for (const [label, phrase] of requiredPhrases) {
      if (!docxCompact.includes(phrase)) {
        mismatches.push(
          `作品介绍-意卷IntentForm.docx ${label} 与最新指标不符（请重跑 python docs/deliverables/build_intro_v3.py）`,
        );
      }
    }
  }

  if (!existsSync(DELIVERABLES_PDF_PATH)) {
    mismatches.push("缺少 docs/deliverables/作品介绍-意卷IntentForm.pdf（请重新导出 PDF）");
  } else {
    const pdfStat = statSync(DELIVERABLES_PDF_PATH);
    if (pdfStat.size <= 10_000 || pdfStat.size > MAX_DELIVERABLE_BYTES) {
      mismatches.push(
        pdfStat.size > MAX_DELIVERABLE_BYTES
          ? `作品介绍-意卷IntentForm.pdf 体积超过上限（${String(MAX_DELIVERABLE_BYTES)} 字节）`
          : "作品介绍-意卷IntentForm.pdf 文件体积异常（请重新导出 PDF）",
      );
    } else {
      const pdfBuffer = readFileSync(DELIVERABLES_PDF_PATH);
      const pdfHead = pdfBuffer.subarray(0, 5).toString("latin1");
      if (!pdfHead.startsWith("%PDF-")) {
        mismatches.push("作品介绍-意卷IntentForm.pdf 文件头异常（请重新导出 PDF）");
      } else {
        if (existsSync(DELIVERABLES_DOCX_PATH)) {
          const docxStat = statSync(DELIVERABLES_DOCX_PATH);
          if (pdfStat.mtimeMs + 1000 < docxStat.mtimeMs) {
            mismatches.push("作品介绍-意卷IntentForm.pdf 旧于 .docx（请重新导出 PDF）");
          }
        }
        try {
          const pdfCompact = readPdfPlainText(pdfBuffer).replace(/\s+/gu, "");
          for (const [label, phrase] of requiredPhrases) {
            if (!pdfCompact.includes(phrase)) {
              mismatches.push(
                `作品介绍-意卷IntentForm.pdf ${label} 与最新指标不一致（请从最新 .docx 重新导出 PDF）`,
              );
            }
          }
        } catch (error) {
          mismatches.push(
            `作品介绍-意卷IntentForm.pdf 文本提取失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
  }

  if (mismatches.length > 0) {
    throw new Error(`${mismatches.join("；")}（同步后请重跑 node scripts/metrics.mjs --sync 与交付物构建）`);
  }

  process.stdout.write(
    `[metrics] OK (${metrics.generatedAt} · commit ${metrics.commit} #${String(metrics.commitCount)} · ${String(metrics.testFiles)} files / ${String(metrics.tests)} tests · ${metrics.vcRange})\n`,
  );
}

function main() {
  const { sync, check } = parseArgs(process.argv.slice(2));
  if (check) {
    checkAll();
    return;
  }

  const metrics = validateMetrics(collectMetrics());
  writeMetricsFile(metrics);
  if (sync) {
    syncDocs(metrics);
  }
  process.stdout.write(
    `[metrics] ${sync ? "SYNCED" : "WRITTEN"} docs/evidence/metrics.json (${metrics.generatedAt} · commit ${metrics.commit} #${String(metrics.commitCount)} · ${String(metrics.testFiles)} files / ${String(metrics.tests)} tests · ${metrics.vcRange})\n`,
  );
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[metrics] FAIL: ${message}\n`);
  process.exit(1);
}
