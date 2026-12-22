#!/usr/bin/env node
/**
 * 浏览器闭环脚本：用**真 Chrome** 走一遍「登录 → 生成 → 发布 → 学生填 → 看板」。
 *
 * 为什么要有它：`scripts/verify.mjs` 用 fetch 证明了接口对得上，但证不了**前端真的渲染、
 * 真的能点**。评审看到的"跑通"如果只存在于 curl 输出里，那就不是最小浏览器闭环。
 * 原始截图和导出只留在本地。确认可公开的画面后，另存到 `docs/evidence/`。
 *
 * 用法（在仓库根）：
 *   node scripts/browser-closed-loop.mjs
 *
 * 环境变量：
 *   CHROME_PATH      Chrome/Edge 可执行文件；缺省按 Windows 常见安装路径逐个试。
 *   EVIDENCE_DIR     截图目录，缺省 `.tmp/browser-evidence`（相对仓库根）。
 *   KEEP_RUN_DIR=1   保留临时目录（库文件、vite 日志、chrome 用户目录），默认跑完删掉。
 *
 * 它自己起两个进程，跑完全部收掉：
 *   1. `server/src/seed.ts`（一次性写入演示教师 + 2 张表单 + 30 条提交，库在临时目录）；
 *   2. `server/src/main.ts`，`NODE_ENV=production` + `WEB_INDEX_HTML=web/dist/index.html`
 *     （生产构建由同一个 Node 服务托管，确定性生成流不联网、不花额度）；
 * 然后启动 headless Chrome，用 **CDP**（WebSocket + JSON-RPC）驱动页面。
 * 不装任何依赖：`fetch` 与全局 `WebSocket` 都是 Node 内置。
 *
 * 端口全是临时找的空闲端口：服务端口、vite 端口、Chrome 调试端口互不复用，
 * 所以本机已经跑着 8787/5173 的时候也能并行跑这个脚本。
 *
 * 退出码：0 = 全绿；1 = 某步断言失败（会打印失败的那一步与原因）；2 = 找不到浏览器。
 */

import { suiteDigest } from "./browser-summary.mjs";
import { checkEditableFigures } from "./browser-figure-checks.mjs";
import { checkReviewPanel, localReviewProvider } from "./browser-review-checks.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = resolve(import.meta.dirname, "..");
const SERVER_ENTRY = join(ROOT, "server", "src", "main.ts");
const SEED_ENTRY = join(ROOT, "server", "src", "seed.ts");
const EVIDENCE_DIR = resolve(ROOT, process.env["EVIDENCE_DIR"] ?? join(".tmp", "browser-evidence"));

/** 演示账号：`server/src/seed.ts` 里写死的那个（密码只在本机演示库生效）。 */
const DEMO_EMAIL = "teacher@example.com";
const DEMO_PASSWORD = "intentform-demo";

/**
 * 生成用的需求文本。刻意不含「问卷/调查/反馈」这类词：`inferFormKind` 见到就会把表单
 * 判成 survey，而 survey 不许有答案与分值（R3），学生页就没有"作答→判分"可走了。
 */
// 需求写全（题量 / 题型 / 分值 / 知识点都点明）：第 2 步只验流式渲染，
// 澄清交互单独放在第 9 步，两件事不挤在同一个步骤里互相掩盖。
const REQUIREMENT = "出一份数学基础练习，2 道单选，填空、数值和简答各 1 道，共 25 分，包含四则运算、平方根和面积";

/**
 * 第 10 步（R-09）的问卷需求。
 *
 * 两个刻意的约束：
 * - 带「问卷」二字且点明题量/题型：`inferFormKind` 与蓝图都会判成 survey，
 *   需求本身也过得了澄清（0 条追问）——这一步只验收集页链路，不验澄清；
 * - 题量写「3 道题」：mock 问卷脚本恰好出 3 个字段（2 简答 + 1 量表），
 *   蓝图对照因此能对上，时间线上不会出现"结构与蓝图有偏差"的噪声。
 */
const SURVEY_REQUIREMENT = "做一份课程反馈问卷，3 道题：2 道简答题收集收获与建议、1 道量表题打分，不判分";

/**
 * 第 14 步（A-02「先看蓝图」开关关掉时）用的需求。
 *
 * 槽位写全（场景 / 题量 / 题型 / 分值 / 知识点）：澄清因此 0 追问，关掉开关后
 * 点「生成表单」会直接进入字段流——这一步要证明的就是"不出现蓝图卡"。
 */
const DIRECT_REQUIREMENT = "出一份二次函数随堂测：5 道单选，共 25 分，覆盖顶点坐标";

const SCORED_TYPES = new Set(["single", "multi", "fill", "number", "short"]);

/** 桌面视口（教师侧）与学生手机视口（学生侧）。 */
const DESKTOP_VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
const MOBILE_VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };

const DEFAULT_CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  join(process.env["LOCALAPPDATA"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  join(process.env["PROGRAMFILES"] ?? "", "Google", "Chrome", "Application", "chrome.exe"),
  // Chromium 系都讲 CDP，本机只装了 Edge 时也能跑（脚本不依赖 Chrome 私有行为）。
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

// ── 进程与端口 ────────────────────────────────────────────────────────────

function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("拿不到空闲端口"));
        return;
      }
      const { port } = address;
      probe.close(() => {
        resolvePort(port);
      });
    });
  });
}

const sleepMs = sleep;

async function waitFor(check, label, timeoutMs = 20_000, intervalMs = 120) {
  const startedAt = Date.now();
  for (;;) {
    const value = await check();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error(`等待超时（${String(timeoutMs)}ms）：${label}`);
    }
    await sleepMs(intervalMs);
  }
}

/** 把子进程连同它的子树一起杀掉：Windows 上 Chrome 会 fork 一堆渲染进程。 */
function killTree(child) {
  if (child === undefined || child.exitCode !== null || child.killed) return;
  if (process.platform === "win32" && child.pid !== undefined) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  child.kill("SIGTERM");
}

function collect(child, sink) {
  child.stdout?.on("data", (chunk) => sink.stdout.push(String(chunk)));
  child.stderr?.on("data", (chunk) => sink.stderr.push(String(chunk)));
}

/**
 * 尽力删除临时目录，**绝不让清理失败拖垮一次成功的运行**。
 *
 * Windows 上 Chrome 刚被 `taskkill /T /F` 杀掉时，句柄释放有延迟：目录里还剩着
 * `DevToolsActivePort`、`SingletonLock`、缓存文件，`rmSync` 会抛 `EPERM`。
 * 这个错误唯一的具体后果是"临时目录没删掉"——把它变成 exit 1 会让一次 6 步全绿
 * 的验证看起来像失败，比不删脏得多。所以：多试几次；还不行就打印路径，让人自己删。
 */
async function removeDirQuietly(dir) {
  const attempts = 6;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
      return true;
    } catch (error) {
      const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
      if (attempt === attempts) {
        process.stderr.write(
          `[loop] 警告：临时目录删不掉（${code}），已保留：${dir}\n` +
            "[loop] 这不影响本次验证结果；可以稍后手动删除，或下次用 KEEP_RUN_DIR=1 直接保留。\n",
        );
        return false;
      }
      await sleepMs(300 * attempt);
    }
  }
  return false;
}

async function runToCompletion(entry, env, label) {
  const sink = { stdout: [], stderr: [] };
  const child = spawn(process.execPath, ["--experimental-strip-types", entry], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  collect(child, sink);
  const code = await new Promise((resolveCode) => {
    child.on("exit", (exitCode) => {
      resolveCode(exitCode);
    });
  });
  if (code !== 0) {
    throw new Error(`${label} 失败（exit ${String(code)}）：\n${sink.stderr.join("")}${sink.stdout.join("")}`);
  }
}

async function spawnServer(env, port) {
  const sink = { stdout: [], stderr: [] };
  const child = spawn(process.execPath, ["--experimental-strip-types", SERVER_ENTRY], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  collect(child, sink);
  const banner = `127.0.0.1:${String(port)}`;
  await waitFor(
    () => sink.stdout.join("").includes(banner),
    `服务启动（等启动横幅里出现 ${banner}；stderr=${sink.stderr.join("").slice(-400)}）`,
    30_000,
  );
  return { child, sink };
}

async function buildWeb() {
  const command = process.platform === "win32" ? (process.env["ComSpec"] ?? "cmd.exe") : "pnpm";
  const args =
    process.platform === "win32"
      ? ["/d", "/s", "/c", "pnpm.cmd --filter @intentform/web build"]
      : ["--filter", "@intentform/web", "build"];
  const sink = { stdout: [], stderr: [] };
  const child = spawn(command, args, {
    cwd: ROOT,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  collect(child, sink);
  const code = await new Promise((resolveCode) => child.on("exit", resolveCode));
  if (code !== 0) {
    throw new Error(`生产前端构建失败（exit ${String(code)}）：\n${sink.stderr.join("")}${sink.stdout.join("")}`);
  }
}

async function spawnProductionServer(env, port) {
  const server = await spawnServer(env, port);
  return server;
}

function resolveChrome() {
  const explicit = process.env["CHROME_PATH"];
  if (explicit !== undefined && explicit !== "") {
    if (!existsSync(explicit)) {
      throw new MissingBrowserError(`CHROME_PATH 指向的文件不存在：${explicit}`);
    }
    return explicit;
  }
  for (const candidate of DEFAULT_CHROME_CANDIDATES) {
    if (candidate !== "" && existsSync(candidate)) return candidate;
  }
  throw new MissingBrowserError(
    [
      "找不到 Chrome/Edge。按顺序试过：",
      ...DEFAULT_CHROME_CANDIDATES.filter((path) => path !== "").map((path) => `  - ${path}`),
      "用 CHROME_PATH=<可执行文件> 显式指定一个 Chromium 系浏览器。",
    ].join("\n"),
  );
}

class MissingBrowserError extends Error {}

async function spawnChrome(executable, debugPort, userDataDir) {
  const args = [
    "--headless=new",
    // 当前 Windows 受限运行环境无法为独立临时 profile 建立 Chromium sandbox；
    // profile 与端口仍然完全隔离，去掉此参数会在 Page.enable 前关闭 page target。
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    // Chrome 111+ 拒绝带 Origin 的 CDP WebSocket；脚本直连调试端口，所以放开来源检查。
    "--remote-allow-origins=*",
    `--remote-debugging-port=${String(debugPort)}`,
    `--user-data-dir=${userDataDir}`,
    "--window-size=1280,800",
    "about:blank",
  ];
  const sink = { stdout: [], stderr: [] };
  const child = spawn(executable, args, { stdio: ["ignore", "pipe", "pipe"] });
  collect(child, sink);
  const listUrl = `http://127.0.0.1:${String(debugPort)}/json/list`;
  const target = await waitFor(
    async () => {
      const response = await fetch(listUrl).catch(() => null);
      if (response === null || !response.ok) return null;
      const targets = await response.json();
      return targets.find((item) => item.type === "page" && typeof item.webSocketDebuggerUrl === "string") ?? null;
    },
    `Chrome 调试端口就绪（stderr=${sink.stderr.join("").slice(-400)}）`,
    30_000,
    200,
  );
  return { child, sink, target };
}

// ── 极简 CDP 客户端（JSON-RPC over WebSocket）──────────────────────────────

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (typeof message.id !== "number") {
        if (typeof message.method === "string") {
          const handlers = this.listeners.get(message.method);
          if (handlers !== undefined) {
            for (const handler of handlers) handler(message.params ?? {});
          }
        }
        return;
      }
      const entry = this.pending.get(message.id);
      if (entry === undefined) return;
      this.pending.delete(message.id);
      if (message.error === undefined) entry.resolve(message.result);
      else entry.reject(new Error(`CDP ${entry.method} 失败：${JSON.stringify(message.error)}`));
    });
    socket.addEventListener("close", () => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error(`CDP 连接在 ${entry.method} 之前关闭`));
      }
      this.pending.clear();
    });
  }

  on(method, handler) {
    const list = this.listeners.get(method);
    if (list === undefined) this.listeners.set(method, [handler]);
    else list.push(handler);
  }

  static async connect(wsUrl) {
    const socket = new WebSocket(wsUrl);
    await new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener("open", () => {
        resolveOpen();
      }, { once: true });
      socket.addEventListener("error", () => {
        rejectOpen(new Error(`连不上 CDP：${wsUrl}`));
      }, { once: true });
    });
    return new Cdp(socket);
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolveCall, rejectCall) => {
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

/**
 * 页面内可用的几个小工具，注入到每次 `evaluate` 的 IIFE 里。
 *
 * `setValue` 必须走原型上的原生 setter：React 给 `input` 挂了受控的 `value`，
 * 直接 `el.value = x` 只会改 DOM 不改 state，提交出去的还是空答案。
 */
const PAGE_HELPERS = `
  function bySelector(selector) { return document.querySelector(selector); }
  function byTestId(id) { return document.querySelector('[data-testid="' + id + '"]'); }
  function clickSelector(selector) {
    var el = bySelector(selector);
    if (el === null) return false;
    el.click();
    return true;
  }
  function setValue(selector, value) {
    var el = bySelector(selector);
    if (el === null) return { ok: false, reason: 'missing ' + selector };
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    descriptor.set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return { ok: true, value: el.value };
  }
  function setSelectAt(selector, index, value) {
    var el = document.querySelectorAll(selector)[index];
    if (el === undefined) return { ok: false, reason: 'missing ' + selector + '[' + index + ']' };
    var descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    descriptor.set.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, value: el.value };
  }
  function bodyText() { return document.body === null ? '' : document.body.innerText; }
  function buttonLabels() {
    return Array.prototype.map.call(document.querySelectorAll('button'), function (button) {
      return (button.textContent || '').trim();
    });
  }
  function clickButtonByText(pattern) {
    var re = new RegExp(pattern);
    var buttons = document.querySelectorAll('button');
    for (var index = 0; index < buttons.length; index += 1) {
      if (re.test((buttons[index].textContent || '').trim())) {
        buttons[index].click();
        return true;
      }
    }
    return false;
  }
`;

class Page {
  constructor(cdp) {
    this.cdp = cdp;
  }

  async evaluate(body) {
    const response = await this.cdp.send("Runtime.evaluate", {
      expression: `(() => { ${PAGE_HELPERS}\n${body} })()`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (response.exceptionDetails !== undefined) {
      const detail = response.exceptionDetails;
      throw new Error(`页面内脚本抛错：${detail.exception?.description ?? detail.text ?? "未知"}`);
    }
    return response.result.value;
  }

  async viewport(metrics) {
    await this.cdp.send("Emulation.setDeviceMetricsOverride", metrics);
  }

  async goto(url) {
    await this.cdp.send("Page.navigate", { url });
    await waitFor(
      async () => (await this.evaluate("return document.readyState")),
      `页面加载 ${url}`,
    );
    await waitFor(
      async () => (await this.evaluate("return document.readyState === 'complete'")),
      `页面加载完成 ${url}`,
    );
  }

  async text() {
    return await this.evaluate("return bodyText()");
  }

  /**
   * 真的"点"一下：取元素中心坐标，发 `Input.dispatchMouseEvent`。
   *
   * 为什么不用 `element.click()` 而要走 CDP 鼠标事件：
   * 1. **可信度**：`Input.dispatchMouseEvent` 是浏览器认可的输入，和真人手指同一条路径
   *    （命中测试、`:active`、默认行为、事件顺序全都真实）。`element.click()` 只发一个
   *    `isTrusted=false` 的合成事件，绕过了命中测试——它证明不了"这个控件点得到"。
   * 2. **能顺带量触控目标**：取到元素的 `getBoundingClientRect()` 才能断言 ≥44px 的热区，
   *    这正是学生页要求的可点性指标。
   *
   * 一次归因修正（别再被我上一版注释误导）：学生页曾出现"点完之后 `input.checked` 恒为
   * false、整组 `input[name=x]` 全是 0"。那不是合成事件的问题，而是 web 侧
   * `selectedValues()` 只认数组、而单选在 state 里存的是字符串，导致 `checked` 永远算成
   * false；修在 `f63613d fix(web): make single-choice selection visible on the student page`。
   * 也就是说现在 `element.click()` 也能点亮，本脚本仍然用可信点击，理由是上面那两条。
   */
  async tap(selector) {
    const box = await this.evaluate(`
      var el = bySelector(${JSON.stringify(selector)});
      if (el === null) return null;
      el.scrollIntoView({ block: 'center' });
      var rect = el.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, w: rect.width, h: rect.height, text: (el.textContent || '').trim().slice(0, 24) };
    `);
    if (box === null) return { ok: false, reason: `找不到元素 ${selector}` };
    if (box.w < 1 || box.h < 1) return { ok: false, reason: `元素不可见 ${selector}（${String(box.w)}×${String(box.h)}）` };
    await this.cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: box.x,
      y: box.y,
      button: "left",
      clickCount: 1,
    });
    await this.cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: box.x,
      y: box.y,
      button: "left",
      clickCount: 1,
    });
    return { ok: true, heightPx: Math.round(box.h), widthPx: Math.round(box.w), text: box.text };
  }

  async path() {
    return await this.evaluate("return location.pathname");
  }

  /**
   * 切「媒体类型 / 系统颜色偏好」：打印样式与暗色模式都只能在这里验。
   * `Emulation.setEmulatedMedia` 是 CDP 的正规入口，比改 DOM 类名更接近真实环境。
   */
  async emulateMedia({ media = "", colorScheme = null } = {}) {
    const features = colorScheme === null ? [] : [{ name: "prefers-color-scheme", value: colorScheme }];
    await this.cdp.send("Emulation.setEmulatedMedia", { media, features });
  }

  /**
   * 给 `<input type="file">` 塞一个真实文件路径（CDP 的 DOM 域会派发 change 事件，
   * 与教师点「选择文件」走同一条 React 路径）。
   */
  async setFiles(selector, files) {
    const document = await this.cdp.send("DOM.getDocument", { depth: -1 });
    const query = await this.cdp.send("DOM.querySelector", {
      nodeId: document.root.nodeId,
      selector,
    });
    if (query.nodeId === 0) return { ok: false, reason: `找不到文件输入框 ${selector}` };
    await this.cdp.send("DOM.setFileInputFiles", { nodeId: query.nodeId, files });
    return { ok: true };
  }

  /** 真出一份 PDF：打印版考卷的证据不是「看起来像」，而是可打开的成品。 */
  async printToPdf(fileName) {
    const pdf = await this.cdp.send("Page.printToPDF", {
      printBackground: true,
      preferCSSPageSize: true,
    });
    const target = join(EVIDENCE_DIR, fileName);
    writeFileSync(target, Buffer.from(pdf.data, "base64"));
    return target;
  }

  async screenshot(fileName, region = null) {
    // 只检查页面可见文字。题目编号、事件名等仍可用于测试定位，不应成为教师或学生读到的内容。
    const jargon = await this.evaluate(String.raw`
      const pattern = /\b(?:mock|replay|live|record|schema|prompt|bloom|seq|itemId|ADMIN_EMAIL|LLM_MODE|E_[A-Z_]+|q_[a-z0-9_]+|kp_[a-z0-9_]+|sec_[a-z0-9_]+|(?:plan|patch|generate|figure|supplement)\.v\d+)\b|[MPC]0\d · |逐字段|同步落盘|写库|仅用于联调|修复环|故意写坏|上游请求|回显|配图配方|题位|未继承|未兑现|逐题规格|个节点|坏帧|未落位|可回收字段|^字段$|渲染预览|草稿 v\d+|轻量名单|覆盖缺口|原待同步|蓝图满分|发布门禁|String must|Number must|Invalid enum|需匹配 \^\[/gmu;
      return [...new Set(document.body.innerText.match(pattern) ?? [])];
    `);
    must(jargon.length === 0, `${fileName} 出现不应展示的内部文字：${jargon.join("、")}`);

    // 公开文档直接截取业务区，避开顶部账号与学生链接，不改页面内容。
    const clip = region === null ? null : await this.evaluate(`
      const target = document.querySelector(${JSON.stringify(region)});
      if (!target) return null;
      const rect = target.getBoundingClientRect();
      const x = Math.max(0, Math.ceil(rect.left));
      const y = Math.max(0, Math.ceil(rect.top));
      const width = Math.floor(Math.min(rect.right, innerWidth)) - x;
      const height = Math.floor(Math.min(rect.bottom, innerHeight)) - y;
      if (width <= 0 || height <= 0) return null;
      return { x: x + scrollX, y: y + scrollY, width, height, scale: 1 };
    `);
    must(region === null || clip !== null, "截图区域不可见：" + fileName);
    const shot = await this.cdp.send("Page.captureScreenshot", {
      format: "png", captureBeyondViewport: false, ...(clip ? { clip } : {}),
    });
    const target = join(EVIDENCE_DIR, fileName);
    writeFileSync(target, Buffer.from(shot.data, "base64"));
    return target;
  }
}

// ── 测试数据读取与运行时配置 ──────────────────────────────────────────

function makeApi(baseUrl, appOrigin) {
  return async function request(method, path, options = {}) {
    const headers = { origin: appOrigin, "x-intentform-csrf": "1" };
    if (options.json !== undefined) headers["content-type"] = "application/json";
    if (options.cookie !== undefined) headers.cookie = options.cookie;
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(options.json === undefined ? {} : { body: JSON.stringify(options.json) }),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text === "" ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    return { status: response.status, text, json: parsed, headers: response.headers };
  };
}

/**
 * 构造一份最小 `.docx` 作为「上传参考试卷」的真实文件。
 *
 * 只写 `word/document.xml`：服务端提取器只读这一份部件。ZIP 用存储模式，
 * CRC 填 0（读取器不校验）；目的是给上传路径一个**可打开、可解析**的文件，
 * 而不是模拟一个假的 File 对象。
 */
function makeReferenceDocx(marker) {
  const escapeXml = (text) =>
    text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  const paragraphs = [
    marker,
    "一、选择题（每题 5 分）",
    "1. 已知函数 f(x)=x^2，求顶点坐标。",
  ]
    .map(
      (line) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`,
    )
    .join("");
  const xml = `<w:document><w:body>${paragraphs}</w:body></w:document>`;
  const name = Buffer.from("word/document.xml", "utf8");
  const data = Buffer.from(xml, "utf8");
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(0, 8);
  local.writeUInt16LE(0, 10);
  local.writeUInt16LE(0x21, 12);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);

  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(0, 10);
  central.writeUInt16LE(0, 12);
  central.writeUInt16LE(0x21, 14);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  name.copy(central, 46);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length + data.length, 16);
  return Buffer.concat([local, data, central, end]);
}

// 160×100 无损 WebP 测试图，白底、蓝边框与斜线。
const QUESTION_IMAGE_WEBP = Buffer.from(
  "UklGRvwAAABXRUJQVlA4TO8AAAAvn8AYAA/wsvqn1H+6fv7jAZAjya7bPBQ/74gQkIhcLzQgMH8QCkLAkZRe4R09JSUQ0f8JkLf1AO3DNvn/wzNixHclHisRlxIzE90ICWQl4lJiFKIbIYH4RlxKjEK0SkggvhEzE8OIVglZibiUmJnoRkggKxGXEqMQ3QgJxDfiUmIUolVCAvGNmJkYhWiVkJUI34iZiW5Eq4SsRFxKzEx0IySQlYhLiVGIboQE4htxKTEK0SohgfhGzEyMQrRKyEqEKzEz0Y2QQFYiLiVGIboREohvxKXEKESrhATiGzEzMQrRKiHri3AjpnmAHyZvCwA=",
  "base64",
);

// ── 主流程 ────────────────────────────────────────────────────────────────

/**
 * 看板「每题正确率」表的逐行文本（R-04）。
 *
 * 取每个单元格的 `textContent`：正确率那格包含数字文本与一根纯视觉的 CSS 条，
 * 条没有文本，所以第四格恰好是 `100%` / `—` 这样的字符串，可以直接断死。
 */
async function itemStatRows(page) {
  return page.evaluate(
    "return Array.prototype.map.call(document.querySelectorAll('[data-testid=dash-item-stat]'), function (tr) { return Array.prototype.map.call(tr.querySelectorAll('td'), function (td) { return td.textContent.trim(); }); });",
  );
}

// Collection stats are intentionally read from the survey dashboard rather than score fields.
async function collectionStatRows(page) {
  return page.evaluate(
    "return Array.prototype.map.call(document.querySelectorAll('[data-testid=dash-collection-stat]'), function (tr) { return Array.prototype.map.call(tr.querySelectorAll('td'), function (td) { return td.textContent.trim(); }); });",
  );
}


const steps = [];
const artifacts = [];
const detailScreenshots = [];

/** 证据文件按本次运行的实际产物数连号，不把 01…19 写死在每一行里。 */
function nextArtifactName(kind) {
  return `${String(artifacts.length + 1).padStart(2, "0")}-${kind}.png`;
}

/** 当前草稿版本号（`edit-form-meta` 的版本属性），读不到给 null。 */
async function draftVersionOf(page) {
  return page.evaluate(
    "var el = byTestId('edit-form-meta'); if (el === null) return null; return Number(el.dataset.version);",
  );
}

/**
 * P25 起的两步发布：生成页「保存为草稿」→ 编辑器「发布」。
 *
 * 保存按钮和后续交互都须存在，才能证明浏览器发布闭环。
 */
async function saveDraftAndPublishViaEditor(page, webBase) {
  const hasSave = await page.evaluate("return byTestId('save-draft') !== null");
  must(hasSave, "生成页缺少保存草稿按钮");
  if (await page.evaluate("return byTestId('accept-score-deviation') !== null")) {
    const acceptance = await page.tap('[data-testid="accept-score-deviation"]');
    must(acceptance.ok === true, "无法确认卷面与蓝图的分值偏差");
  }
  const saved = await page.tap('[data-testid="save-draft"]');
  must(saved.ok === true, `点不到「保存为草稿」：${JSON.stringify(saved)}`);

  const href = await waitFor(
    async () => {
      const value = await page.evaluate(
        "var a = byTestId('saved-draft-link'); return a === null ? null : a.getAttribute('href');",
      );
      return typeof value === "string" && value.length > 0 ? value : null;
    },
    "保存草稿后出现「去编辑并发布」入口",
    20_000,
  );
  const formId = /\/forms\/([^/]+)\/edit/.exec(href)?.[1] ?? "";
  must(formId !== "", `保存后的编辑链接里没有 formId：${href}`);

  await page.goto(`${webBase}${href}`);
  await waitFor(
    async () => (await page.evaluate("return byTestId('edit-publish') !== null")),
    "编辑器出现发布按钮",
    20_000,
  );
  const published = await page.tap('[data-testid="edit-publish"]');
  must(published.ok === true, `点不到编辑器里的「发布」：${JSON.stringify(published)}`);

  const slug = await waitFor(
    async () => {
      const match = /\/f\/([a-z0-9]+)/.exec(await page.text());
      return match === null ? null : match[1];
    },
    "发布后出现学生短链",
    20_000,
  );
  return { formId, slug, href };
}

async function step(name, body) {
  const startedAt = Date.now();
  process.stdout.write(`[loop] ${name} …\n`);
  try {
    const details = await body();
    steps.push({ name, ok: true, durationMs: Date.now() - startedAt, details });
    process.stdout.write(`[loop] ${name} … 通过（${String(Date.now() - startedAt)}ms）\n`);
    return details;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    steps.push({ name, ok: false, durationMs: Date.now() - startedAt, error: reason });
    throw error;
  }
}

function must(condition, message) {
  if (!condition) throw new Error(message);
}

async function fillBlanksOnPage(page, item) {
  for (const [index, value] of item.answer.entries()) {
    const id = item.answer.length > 1 ? `fill-${item.id}-blank-${index + 1}` : `fill-${item.id}`;
    const filled = await page.evaluate(
      `return setValue('[data-testid="${id}"]', ${JSON.stringify(value)});`,
    );
    must(filled.ok && filled.value === value, `填空题 ${item.id} 第 ${index + 1} 空回读不一致`);
  }
}

async function answerQuizOnPage(page, items) {
  // 全部答对：这样看板上的那一行分数是个确定的数字，能被断死。
  //
  // 选项类用 `tap`（可信鼠标事件，走浏览器默认行为），文本类用原型 setter + input 事件
  // （React 的 value tracker 只认这条路径）。点完立刻回读 DOM，不看返回值自说自话。
  const touched = [];
  for (const item of items) {
    if (item.type === "single" && typeof item.answer === "string") {
      const hit = await page.tap(`[data-testid="fill-${item.id}-${item.answer}"]`);
      must(hit.ok === true, `点不到单选选项 ${item.id}/${item.answer}：${JSON.stringify(hit)}`);
      const state = await page.evaluate(`
        var label = byTestId(${JSON.stringify(`fill-${item.id}-${item.answer}`)});
        var input = label === null ? null : label.querySelector('input');
        return {
          checked: input === null ? null : input.checked === true,
          touchTarget: label === null ? 0 : Math.round(label.getBoundingClientRect().height),
        };
      `);
      must(state.checked === true, `单选 ${item.id} 点完仍未选中`);
      touched.push({ id: item.id, kind: "single", touchTarget: state.touchTarget });
    } else if (item.type === "multi" && Array.isArray(item.answer)) {
      for (const optionId of item.answer) {
        const hit = await page.tap(`[data-testid="fill-${item.id}-${optionId}"]`);
        must(hit.ok === true, `点不到多选选项 ${item.id}/${optionId}：${JSON.stringify(hit)}`);
        const checked = await page.evaluate(`
          var label = byTestId(${JSON.stringify(`fill-${item.id}-${optionId}`)});
          var input = label === null ? null : label.querySelector('input');
          return input !== null && input.checked === true;
        `);
        must(checked === true, `多选 ${item.id}/${optionId} 点完仍未选中`);
      }
      touched.push({ id: item.id, kind: "multi" });
    } else if (item.type === "number" && item.answer !== undefined && item.answer !== null) {
      const value = String(item.answer.value);
      const filled = await page.evaluate(
        `return setValue('[data-testid="fill-${item.id}"]', ${JSON.stringify(value)});`,
      );
      must(filled.ok === true, `数字题 ${item.id} 没填进去：${JSON.stringify(filled)}`);
      must(filled.value === value, `数字题 ${item.id} 的 value 回读不一致：${String(filled.value)}`);
      touched.push({ id: item.id, kind: "number", value });
    } else if (item.type === "fill" && Array.isArray(item.answer)) {
      await fillBlanksOnPage(page, item);
      touched.push({ id: item.id, kind: "fill", value: item.answer.join("／") });
    } else if (item.type === "short") {
      const filled = await page.evaluate(
        `return setValue('[data-testid="fill-${item.id}"]', "浏览器闭环脚本填写");`,
      );
      must(filled.ok === true, `简答题 ${item.id} 没填进去：${JSON.stringify(filled)}`);
      touched.push({ id: item.id, kind: "short" });
    }
  }

  return touched;
}

async function expandEditorChanges(page) {
  await waitFor(() => page.evaluate("return byTestId('edit-toggle-changes')?.disabled === false;"), "有可查看的改动");
  if (!await page.evaluate("return byTestId('edit-toggle-changes').getAttribute('aria-expanded') === 'true';")) {
    must((await page.tap('[data-testid=edit-toggle-changes]')).ok,"展开改动清单");
  }
  await waitFor(() => page.evaluate("return byTestId('edit-changes')?.getBoundingClientRect().height > 0;"),"改动列表可见");
}

async function main() {
  const suiteSha256 = suiteDigest();
  const chrome = resolveChrome();
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const runDir = mkdtempSync(join(tmpdir(), "intentform-loop-"));
  const dbPath = join(runDir, "loop.db");
  const chromeProfile = join(runDir, "chrome-profile");
  const apiPort = await findFreePort();
  const debugPort = await findFreePort();
  const apiBase = `http://127.0.0.1:${String(apiPort)}`;
  const webBase = apiBase;
  const provider = await localReviewProvider();

  const env = {
    PORT: String(apiPort),
    DATABASE_PATH: dbPath,
    // 每次运行现生成：给密钥扫描器少一个假阳性，也不需要跨运行保持同一会话。
    SESSION_SECRET: `loop-session-${randomUUID()}`,
    SESSION_TTL_HOURS: "1",
    COOKIE_SECURE: "false",
    // 生产同源部署时页面与 API 共用一个来源（CSRF 逐字节比对 Origin）。
    APP_ORIGIN: webBase,
    NODE_ENV: "production",
    WEB_INDEX_HTML: join(ROOT, "web", "dist", "index.html"),
    LLM_MODE: "mock",
    LLM_API_KEY: "",
    LLM_CHAT_MODEL: "deepseek-chat",
    LLM_REPLAY_SPEED: "instant",
    // 同一离线账号在一分钟内连续检查多道配图与旧记录。只调整这次临时服务。
    RATE_SUGGEST_PER_MIN: "20",
    RATE_GENERATE_PER_MIN: "24",
    ADMIN_EMAIL: "teacher@example.com",
    LLM_BASE_URL: provider.baseUrl,
    ARGON2_MEMORY_KIB: "8192",
  };

  const children = [];
  let cdp = null;
  let failure = null;

  try {
    await buildWeb();
    // 只在测试进程创建独立临时库。随后仍以生产模式启动服务，核对响应头与页面。
    await runToCompletion(SEED_ENTRY, { ...env, NODE_ENV: "test" }, "种子数据写入");
    const server = await spawnProductionServer(env, apiPort);
    children.push(server.child);
    const browser = await spawnChrome(chrome, debugPort, chromeProfile);
    children.push(browser.child);

    cdp = await Cdp.connect(browser.target.webSocketDebuggerUrl);
    const cspViolations = [];
    const consoleErrors = [];
    const cspPattern = /Content Security Policy|Content-Security-Policy|Refused to load/i;
    const recordCspIfMatched = (source, text) => {
      if (typeof text !== "string" || text === "") return;
      if (cspPattern.test(text)) {
        cspViolations.push({ source, text: text.slice(0, 300) });
      }
    };
    cdp.on("Runtime.consoleAPICalled", (params) => {
      const args = Array.isArray(params.args) ? params.args : [];
      const text = args
        .map((arg) =>
          typeof arg.value === "string"
            ? arg.value
            : typeof arg.description === "string"
              ? arg.description
              : "",
        )
        .filter((part) => part !== "")
        .join(" ");
      if (params.type === "error") {
        consoleErrors.push({ source: "console", text: text.slice(0, 300) });
      }
      recordCspIfMatched("console", text);
    });
    cdp.on("Runtime.exceptionThrown", (params) => {
      const detail = params.exceptionDetails ?? {};
      const text = String(detail.exception?.description ?? detail.text ?? "");
      consoleErrors.push({ source: "exception", text: text.slice(0, 300) });
      recordCspIfMatched("exception", text);
    });
    cdp.on("Log.entryAdded", (params) => {
      const entry = params.entry ?? {};
      const text = String(entry.text ?? "");
      if (entry.level === "error") {
        consoleErrors.push({ source: "log", text: text.slice(0, 300) });
      }
      recordCspIfMatched("log", text);
    });
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", DESKTOP_VIEWPORT);
    const page = new Page(cdp);

    const request = makeApi(apiBase, webBase);
    const csp = await fetch(`${webBase}/`, { headers: { accept: "text/html" } });
    const cspHeader = csp.headers.get("content-security-policy") ?? "";
    must(csp.ok, `生产首页不可访问（${String(csp.status)}）`);
    must(cspHeader.includes("script-src 'self'"), `生产首页缺少 script-src 'self'：${cspHeader}`);
    must(cspHeader.includes("style-src-attr 'unsafe-inline'"), `生产首页缺少 KaTeX style 放行：${cspHeader}`);
    must(!cspHeader.includes("script-src 'unsafe-inline'"), `CSP 不得放开脚本内联：${cspHeader}`);
    // 脚本自己在 Node 里也登一次：它要用这份会话去读表单详情（学生页得按 schema 答题）、
    // 以及在 UI 还没提供保存按钮时兜底建表单。浏览器有自己独立的会话 cookie。
    const nodeLogin = await request("POST", "/api/auth/login", {
      json: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
    });
    must(nodeLogin.status === 200, `脚本侧登录失败（${String(nodeLogin.status)}）：${nodeLogin.text}`);
    const cookie = (nodeLogin.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    must(cookie.startsWith("intentform_session="), "脚本侧没拿到会话 cookie");

    // 1) 登录：先验证「未登录直接打开看板会被登录页拦住」，再登录回到原地址。
    const login = await step("打开看板时先登录，登录后回到看板", async () => {
      await page.goto(`${webBase}/dashboard`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('input[name=email]') !== null")),
        "未登录打开看板时应先显示登录表单",
      );
      const gatedPath = await page.path();
      must(gatedPath === "/dashboard", `登录页不应改写地址，实际 ${gatedPath}`);
      // 截图取在填表之前：这张图要证明的是「会话建立前的入口」，不是登录后的看板
      artifacts.push(await page.screenshot("01-login.png"));
      const filled = await page.evaluate(`
        var email = setValue('input[name=email]', ${JSON.stringify(DEMO_EMAIL)});
        var password = setValue('input[name=password]', ${JSON.stringify(DEMO_PASSWORD)});
        var clicked = clickButtonByText('^登录$');
        return { email: email.ok, password: password.ok, clicked: clicked };
      `);
      must(filled.email && filled.password, `登录表单没填进去：${JSON.stringify(filled)}`);
      must(filled.clicked, "没找到「登录」按钮");
      await waitFor(async () => (await page.path()) === "/dashboard", "登录后跳到 /dashboard");
      await waitFor(
        async () => (await page.evaluate("return byTestId('dash-form-select') !== null")),
        "看板表单下拉渲染",
      );
      const forms = await page.evaluate(
        "return Array.prototype.map.call(document.querySelectorAll('[data-testid=dash-form-select] option'), function (o) { return o.textContent.trim(); });",
      );
      return { gatedPath, path: await page.path(), forms };
    });

    // 2) 生成
    const generate = await step("填写出题要求并逐题预览", async () => {
      await page.goto(`${webBase}/`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('#requirement-input') !== null")),
        "生成页需求输入框渲染",
      );
      const typed = await page.evaluate(
        `return setValue('#requirement-input', ${JSON.stringify(REQUIREMENT)});`,
      );
      must(typed.ok === true, `需求没填进去：${JSON.stringify(typed)}`);
      must(
        await page.evaluate("return clickButtonByText('^生成表单$')"),
        "没找到「生成表单」按钮",
      );
      // R-06：生成前多了一步"确认蓝图"。需求写全时不会先追问，直接到蓝图卡。
      await waitFor(
        async () => (await page.evaluate("return byTestId('plan-card') !== null")),
        "蓝图卡片出现",
        20_000,
      );
      const planSummary = await page.evaluate(
        "var el = byTestId('plan-summary'); return el === null ? '' : el.textContent.trim();",
      );
      must(planSummary.includes("5 题") && planSummary.includes("单选 2") &&
        planSummary.includes("简答 1") && planSummary.includes("25 分"), "按题型分配的数量与输入要求不符");
      must(await page.evaluate("return byTestId('plan-differences') === null"), "题量匹配时不应提示差异");
      await page.evaluate("return setValue('[data-testid=plan-total-score]', '30');");
      await waitFor(async () => page.evaluate(`return byTestId("plan-differences")?.textContent.includes("总分原要求 25 分，计划 30 分")
        && !byTestId("plan-confirm").disabled;`), "分值差异可见且允许按教师的修改生成");
      await page.evaluate("return setValue('[data-testid=plan-total-score]', '25');");
      await waitFor(async () => page.evaluate("return byTestId('plan-differences') === null"), "恢复总分后差异消失");

      // 知识点 × 题型配额：给长方形与正方形的面积指定 1 道简答 + 1 道单选。
      // 先加一个知识点并改名，再加两条指定；截图会留下这个编辑态。
      const addedPoint = await page.evaluate("return clickButtonByText('^加知识点$')");
      must(addedPoint === true, "点不到「加知识点」");
      const namedPoint = await page.evaluate(
        `return setValue('[aria-label="知识点 1 名称"]', "长方形与正方形的面积");`,
      );
      must(namedPoint.ok === true, `知识点没改名：${JSON.stringify(namedPoint)}`);
      for (const label of ["第 1 条", "第 2 条"]) {
        const added = await page.tap('[data-testid="plan-quota-add"]');
        must(added.ok === true, `点不到「加指定」（${label}）：${JSON.stringify(added)}`);
      }
      const shortSet = await page.evaluate(
        "return setSelectAt('[data-testid=plan-quota-type]', 0, 'short');",
      );
      must(shortSet.ok === true, `第 1 条指定没改成简答：${JSON.stringify(shortSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var rows = document.querySelectorAll('[data-testid=plan-quota-type]'); return rows[0] !== undefined && rows[0].value === 'short';",
          )),
        "第 1 条指定保留简答",
        10_000,
      );
      const singleSet = await page.evaluate(
        "return setSelectAt('[data-testid=plan-quota-type]', 1, 'single');",
      );
      must(singleSet.ok === true, `第 2 条指定没改成单选：${JSON.stringify(singleSet)}`);
      const quotaRows = await waitFor(
        async () => {
          const rows = await page.evaluate(`
            return Array.prototype.map.call(document.querySelectorAll('[data-testid=plan-quota]'), function (row) {
              return {
                point: row.querySelector('[data-testid=plan-quota-kp]').selectedOptions[0].textContent.trim(),
                type: row.querySelector('[data-testid=plan-quota-type]').value,
                count: row.querySelector('[data-testid=plan-quota-count]').value,
              };
            });
          `);
          return rows.length === 2 &&
            rows[0].type === "short" &&
            rows[1].type === "single" &&
            rows.every((row) => row.point === "长方形与正方形的面积" && row.count === "1")
            ? rows
            : null;
        },
        "两条配额显示为长方形与正方形的面积的简答 1 + 单选 1",
        10_000,
      );

      // 蓝图不是只读公告：改标题后受控输入必须保留新值，确认按钮仍可用。
      const editedPlanTitle = "数学基础课堂练习";
      const planTyped = await page.evaluate(
        `return setValue('[data-testid=plan-title]', ${JSON.stringify(editedPlanTitle)});`,
      );
      must(planTyped.ok === true, `蓝图标题没填进去：${JSON.stringify(planTyped)}`);
      await waitFor(
        async () => {
          const value = await page.evaluate(
            "var el = byTestId('plan-title'); return el === null ? null : el.value;",
          );
          return value === editedPlanTitle ? value : null;
        },
        "蓝图标题改动保留在输入框里",
        10_000,
      );
      // 标题改动触发一次 React 重渲染：若配额题型只改了 DOM、没进 state，
      // 受控 select 会在这时被 state 覆写回原值。这里重读一遍作为真证据。
      const quotaRowsAfterTitle = await page.evaluate(`
        return Array.prototype.map.call(document.querySelectorAll('[data-testid=plan-quota]'), function (row) {
          return {
            point: row.querySelector('[data-testid=plan-quota-kp]').selectedOptions[0].textContent.trim(),
            type: row.querySelector('[data-testid=plan-quota-type]').value,
            count: row.querySelector('[data-testid=plan-quota-count]').value,
          };
        });
      `);
      must(
        quotaRowsAfterTitle.length === 2 &&
          quotaRowsAfterTitle[0].type === "short" &&
          quotaRowsAfterTitle[1].type === "single" &&
          quotaRowsAfterTitle.every((row) => row.point === "长方形与正方形的面积" && row.count === "1"),
        `配额题型没有进入 React 状态（重渲染后丢失）：${JSON.stringify(quotaRowsAfterTitle)}`,
      );
      const planConfirmDisabled = await page.evaluate(
        "var el = byTestId('plan-confirm'); return el === null ? null : el.disabled;",
      );
      must(planConfirmDisabled === false, "改蓝图后确认按钮不应变灰");

      // 题型分布的数字要真的看得清：输入框太窄时数字被裁掉，截图和 DOM 都留证。
      const typeInputs = await page.evaluate(`
        return Array.from(document.querySelectorAll('[aria-label$="数量"]')).map(function (el) {
          var rect = el.getBoundingClientRect();
          return { label: el.getAttribute('aria-label'), width: Math.round(rect.width), font: getComputedStyle(el).fontSize };
        });
      `);
      must(typeInputs.length > 0, "蓝图里没有题型分布输入框");
      must(
        typeInputs.every((entry) => entry.width >= 48 && parseFloat(entry.font) >= 12),
        `题型分布输入框太窄或字号太小：${JSON.stringify(typeInputs)}`,
      );

      // 难度分布（P24）：四档中文输入必须在场，且和等于题型和（同一套配平函数）。
      const difficulty = await page.evaluate(`
        var block = byTestId('plan-difficulty');
        if (block === null) return null;
        var inputs = Array.prototype.slice.call(block.querySelectorAll('input'));
        var typeSum = 0;
        Array.prototype.forEach.call(document.querySelectorAll('[data-testid=plan-card] input'), function (input) {
          var label = input.getAttribute('aria-label') || '';
          if (label.slice(-2) === '数量' && block.contains(input) === false) typeSum += Number(input.value || 0);
        });
        return {
          labels: inputs.map(function (input) { return input.getAttribute('aria-label'); }),
          values: inputs.map(function (input) { return Number(input.value || 0); }),
          widths: inputs.map(function (input) { return Math.round(input.getBoundingClientRect().width); }),
          fonts: inputs.map(function (input) { return getComputedStyle(input).fontSize; }),
          typeSum: typeSum
        };
      `);
      must(difficulty !== null, "蓝图里没有难度分布");
      const difficultySum = difficulty.values.reduce((sum, value) => sum + value, 0);
      must(
        difficulty.labels.length === 4 &&
          ["基础", "提升", "综合", "压轴"].every((label) => difficulty.labels.includes(`${label}难度数量`)),
        `难度分布不是四档中文输入：${JSON.stringify(difficulty.labels)}`,
      );
      must(
        difficultySum === difficulty.typeSum,
        `难度和 ${String(difficultySum)} 与题型和 ${String(difficulty.typeSum)} 不一致`,
      );
      must(
        difficulty.widths.every((width) => width >= 48) &&
          difficulty.fonts.every((font) => parseFloat(font) >= 12),
        `难度输入框太窄或字号太小：${JSON.stringify(difficulty)}`,
      );

      // 知识点行不该把内部 id 当输入内容；id 仍留在蓝图里给题目引用。
      const planInputValues = await page.evaluate(
        "return Array.from(document.querySelectorAll('[data-testid=plan-card] input')).map(function (el) { return el.value; });",
      );
      must(
        planInputValues.every((value) => !value.startsWith("kp_")),
        `蓝图输入框暴露了知识点内部 id：${JSON.stringify(planInputValues)}`,
      );

      // 截图对准蓝图卡（左栏此刻已滚动），而不是只拍页面顶部。
      await page.evaluate("var el = byTestId('plan-card'); if (el !== null) el.scrollIntoView({ block: 'start' });");
      artifacts.push(await page.screenshot("02b-plan.png"));
      detailScreenshots.push(await page.screenshot("detail-plan.png", '[data-testid="plan-card"]'));
      // 截图之后清理演示用的知识点；删除知识点应连带删掉它的两条配额。
      const removedPoint = await page.tap('[aria-label="删除知识点 1"]');
      must(removedPoint.ok === true, `点不到「删除知识点」：${JSON.stringify(removedPoint)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "return document.querySelectorAll('[data-testid=plan-quota]').length === 0;",
          )),
        "删除知识点后配额行一并消失",
        10_000,
      );
      const confirmPlan = await page.tap('[data-testid=plan-confirm]');
      must(confirmPlan.ok === true, `点不到「按蓝图生成」：${JSON.stringify(confirmPlan)}`);
      // mock 是内置脚本 + 一条故意写坏再修复的题：等前端把 done 状态渲染出来。
      await waitFor(
        async () => (await page.evaluate("return byTestId('save-draft') !== null")),
        "生成流走完（出现「保存为草稿」）",
        30_000,
      );
      // 截图前把页面与左栏都滚回顶部：上面为了拍蓝图卡滚过，不归位会少拍需求与生成方式。
      const leftLayout = await page.evaluate(`
        window.scrollTo(0, 0);
        var section = document.querySelector('[aria-label="需求输入"]');
        if (section === null) return null;
        section.scrollTop = 0;
        var children = Array.prototype.slice.call(section.children);
        var childrenHeight = children.reduce(function (sum, el) {
          return sum + el.getBoundingClientRect().height;
        }, 0);
        return {
          sectionHeight: Math.round(section.getBoundingClientRect().height),
          childrenHeight: Math.round(childrenHeight),
          blankGap: Math.round(section.getBoundingClientRect().height - childrenHeight),
        };
      `);
      must(leftLayout !== null, "找不到左栏");
      // 左栏必须按内容收口：mt-auto/flex-1 曾把它拉到和预览栏一样高，按钮上方留出整屏空白。
      must(
        leftLayout.blankGap >= -4 && leftLayout.blankGap <= 4,
        `左栏出现异常空白：${JSON.stringify(leftLayout)}`,
      );
      artifacts.push(await page.screenshot("02-generate.png"));
      const source = await page.evaluate(
        "var el = byTestId('data-source'); return el === null ? '' : el.textContent.trim();",
      );
      const timeline = await page.text();
      must(timeline.includes("已修复 1 项"), "生成进度没有正确统计已修复的题目");
      must(!timeline.includes("请重新选择这道题考查的能力"), "已修复后仍提示教师手动修改");
      // R-06 的界面级证据：时间线里必须真的出现 plan 阶段与蓝图摘要。
      must(timeline.includes("已确认出题计划"), "时间线里没有蓝图摘要（plan 阶段没发生）");

      // 发布前直接改题：点「编辑这题」→ 改题干 → 预览卡立即显示新文案。
      const editButton = await page.evaluate(
        `var el = byTestId("preview-edit-q_single"); return el === null ? null : el.getAttribute('data-testid');`,
      );
      must(editButton !== null, "预览卡没有「编辑这题」入口");
      const editedItemId = editButton.slice("preview-edit-".length);
      const opened = await page.tap(`[data-testid="${editButton}"]`);
      must(opened.ok === true, `点不到「编辑这题」：${JSON.stringify(opened)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `return byTestId(${JSON.stringify(`preview-editor-${editedItemId}`)}) !== null;`,
          )),
        "预览卡进入编辑态",
        10_000,
      );
      const editedTitle = "两个 2 相加，结果是多少？";
      const titleTyped = await page.evaluate(
        `return setValue('[data-testid=${JSON.stringify(`preview-title-${editedItemId}`)}]', ${JSON.stringify(editedTitle)});`,
      );
      must(titleTyped.ok === true, `预览题干没填进去：${JSON.stringify(titleTyped)}`);
      await waitFor(
        async () => {
          const value = await page.evaluate(
            `var el = byTestId(${JSON.stringify(`preview-title-${editedItemId}`)}); return el === null ? null : el.value;`,
          );
          return value === editedTitle ? value : null;
        },
        "预览编辑保留新题干",
        10_000,
      );
      const closed = await page.tap(`[data-testid="${editButton}"]`);
      must(closed.ok === true, `点不到「收起编辑」：${JSON.stringify(closed)}`);
      await waitFor(
        async () => (await page.text()).includes(editedTitle),
        "收起编辑后预览卡显示改过的题干",
        10_000,
      );

      // 单选答案行必须渲染公式：把选项改成 LaTeX，收起编辑后答案里应是 KaTeX，
      // 不是 `答案：b（$2x-1=7$）` 这种原样美元符。
      const mathEdit = await page.tap('[data-testid="preview-edit-q_single"]');
      must(mathEdit.ok === true, `点不到第 2 题的「编辑这题」：${JSON.stringify(mathEdit)}`);
      await waitFor(
        async () =>
          (await page.evaluate("return byTestId('preview-editor-q_single') !== null")),
        "第 2 题进入预览编辑态",
        10_000,
      );
      const mathTyped = await page.evaluate(
        `return setValue('[data-testid="preview-editor-q_single"] [aria-label="选项 2"]', "$2x-1=7$");`,
      );
      must(mathTyped.ok === true, `选项没改成公式：${JSON.stringify(mathTyped)}`);
      const mathClosed = await page.tap('[data-testid="preview-edit-q_single"]');
      must(mathClosed.ok === true, `点不到第 2 题的「收起编辑」：${JSON.stringify(mathClosed)}`);
      const answerLine = await waitFor(
        async () => {
          const found = await page.evaluate(`
            var field = document.querySelector('#field-q_single');
            if (field === null) return null;
            var text = field.textContent || '';
            if (text.indexOf('答案：') < 0 || text.indexOf('$2x-1=7$') >= 0) return null;
            return { hasKatex: field.querySelector('.katex') !== null, text: text.slice(0, 80) };
          `);
          return found !== null && found.hasKatex ? found : null;
        },
        "单选答案行出现 KaTeX 且不再显示原始 $...$",
        10_000,
      );
      must(answerLine.hasKatex === true, `答案行没有 KaTeX：${JSON.stringify(answerLine)}`);

      // 接着把选项改回纯文本，避免这次渲染验证污染后面发布/学生页的测试数据。
      const restoreEdit = await page.tap('[data-testid="preview-edit-q_single"]');
      must(restoreEdit.ok === true, `点不到第 2 题（还原选项）：${JSON.stringify(restoreEdit)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('preview-editor-q_single') !== null")),
        "第 2 题再次进入预览编辑态",
        10_000,
      );
      const restored = await page.evaluate(
        `return setValue('[data-testid="preview-editor-q_single"] [aria-label="选项 2"]', "4");`,
      );
      must(restored.ok === true, `选项没还原成纯文本：${JSON.stringify(restored)}`);
      const restoreClosed = await page.tap('[data-testid="preview-edit-q_single"]');
      must(restoreClosed.ok === true, `点不到第 2 题（还原后收起）：${JSON.stringify(restoreClosed)}`);
      await waitFor(
        async () =>
          (await page.evaluate(`
            var field = document.querySelector('#field-q_single');
            if (field === null) return null;
            var lines = Array.prototype.slice.call(field.querySelectorAll('p'));
            var answer = lines.find(function (p) { return (p.textContent || '').indexOf('答案：') === 0; });
            return answer !== undefined && (answer.textContent || '').indexOf('B（4）') >= 0 ? true : null;
          `)),
        "还原后单选答案行显示纯文本 B（4）",
        10_000,
      );
      return {
        requirement: REQUIREMENT,
        source,
        planSummary,
        planTitleEdited: editedPlanTitle,
        quotaRows,
        editedItemId,
        editedTitle,
        answerMath: answerLine.text,
        leftLayout,
        sawRepairEntry: true,
      };
    });

    // 3) 先保存草稿，再进编辑器发布
    const publish = await step("保存草稿、发布并获取学生链接", async () => {
      const { formId, slug } = await saveDraftAndPublishViaEditor(page, webBase);
      const list = await request("GET", "/api/forms", { cookie });
      must(list.status === 200, `读表单列表失败（${String(list.status)}）`);
      const matched = (list.json.forms ?? []).find((form) => form.id === formId);
      must(matched !== undefined, `表单列表里找不到刚保存的 formId=${formId}`);
      const versionId = matched.publishedVersionId ?? "";

      // 生成页里就地改过的题干必须真的进发布快照——这就是「发布前能直接改题」的证据。
      const detail = await request("GET", `/api/forms/${formId}`, { cookie });
      must(detail.status === 200, `读已发布表单失败（${String(detail.status)}）：${detail.text}`);
      const editedItem = (detail.json.schema.items ?? []).find(
        (item) => item.id === generate.editedItemId,
      );
      must(editedItem !== undefined, `发布快照里找不到就地编辑的题 ${generate.editedItemId}`);
      must(
        editedItem.title === generate.editedTitle,
        `发布快照没有带上改过的题干：${JSON.stringify(editedItem.title)}`,
      );
      // 两张截图证明的是两件不同的事，不能合成一张：
      //   03a 生成页上的「已发布 + 学生链接」= 我确实点了发布；
      //   03b 看板里能查到同一张表单     = 发布的结果真的落库了。
      artifacts.push(await page.screenshot("03a-publish-panel.png"));
      await page.goto(`${webBase}/dashboard/${formId}`);
      await waitFor(async () => (await page.text()).includes(`/f/${slug}`), "看板显示学生链接", 20_000);
      // 零提交时的每题正确率（R-04）：区块在，但每行的正确率必须是 `—`。
      // 显示 `0%` 会把「还没有人提交」读成「全班全错」——这正是本轮要防的误读，
      // 所以它必须在**还没有数据**的这一刻被断死，而不是只看有数据的样子。
      const emptyStats = await waitFor(
        async () => {
          const rows = await itemStatRows(page);
          return rows.length > 0 ? rows : null;
        },
        "看板出现「每题正确率」区块",
        10_000,
      );
      must(
        emptyStats.every((cells) => cells[3] === "—"),
        `零提交时正确率应显示 —（不是 0%），实际 ${JSON.stringify(emptyStats)}`,
      );
      // 覆盖缺口：一行一个知识点，行上只说现状（「还缺 背诵、拆解」），
      // 点「增加题目」才展开五档入口。所以先点开，再看档位。
      const emptyCoverage = await waitFor(
        async () => {
          const gaps = await page.evaluate(
            "return document.querySelectorAll('[data-testid^=coverage-gap-]').length",
          );
          return gaps > 0 ? gaps : null;
        },
        "看板出现「覆盖缺口」清单",
        10_000,
      );
      const emptyAdd = await page.evaluate(`
        var el = document.querySelector('[data-testid^="coverage-add-"]');
        return el === null ? null : el.getAttribute('data-testid');
      `);
      must(emptyAdd !== null, "覆盖缺口的行上应有「增加题目」按钮");
      const emptyOpened = await page.tap(`[data-testid="${emptyAdd}"]`);
      must(emptyOpened.ok === true, `点不到「增加题目」：${JSON.stringify(emptyOpened)}`);
      const emptyTiers = await waitFor(
        async () => {
          const tiers = await page.evaluate(`
            return Array.prototype.map.call(
              document.querySelectorAll('[data-testid^="coverage-tier-"]'),
              function (el) { return (el.textContent || '').trim(); }
            );
          `);
          return tiers.length > 0 ? tiers : null;
        },
        "「增加题目」展开五档入口",
        10_000,
      );
      must(
        emptyTiers.every((text) => text.length >= 8),
        `档位应是一句完整的「考什么」，实际 ${JSON.stringify(emptyTiers)}`,
      );
      must(
        (await page.evaluate("return document.querySelector('[data-testid=dash-coverage-matrix]') === null")),
        "旧的六列覆盖矩阵不应再出现",
      );
      artifacts.push(await page.screenshot("03b-published-dashboard.png"));
      return {
        mode: "ui",
        formId,
        versionId,
        slug,
        emptyStatRows: emptyStats,
        coverageGapCount: emptyCoverage,
        buttonLabels: await page.evaluate("return buttonLabels()"),
      };
    });

    // 4) 学生端（手机视口）
    const student = await step("学生页 390×844 打开并作答", async () => {
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(`${webBase}/f/${publish.slug}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('fill-submit') !== null")),
        "学生页渲染出提交按钮",
        20_000,
      );
      artifacts.push(await page.screenshot("04-student.png"));
      const headerLayout = await page.evaluate(`
        var h1 = bySelector('h1');
        var toggle = byTestId('theme-toggle');
        if (h1 === null || toggle === null) return null;
        var a = h1.getBoundingClientRect();
        var b = toggle.getBoundingClientRect();
        var overlap = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return {
          h1: { left: Math.round(a.left), top: Math.round(a.top), right: Math.round(a.right), bottom: Math.round(a.bottom) },
          toggle: { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) },
          overlap: overlap,
        };
      `);
      must(headerLayout !== null, "学生页缺少 h1 或主题切换按钮");
      must(
        headerLayout.overlap === false,
        `学生页标题与主题切换按钮重叠：${JSON.stringify(headerLayout)}`,
      );

      const formDetail = await request("GET", `/api/forms/${publish.formId}`, { cookie });
      must(formDetail.status === 200, `读表单详情失败（${String(formDetail.status)}）：${formDetail.text}`);
      const schema = formDetail.json.schema;
      const maxScore = schema.items
        .filter((item) => SCORED_TYPES.has(item.type))
        .reduce((sum, item) => sum + item.score, 0);

      const expectedNumbers = schema.items.filter(item => item.type !== "section").map((_, i) => `${i + 1}.`);
      const appearance = await page.evaluate(String.raw`return {
        numbers: Array.from(document.querySelectorAll('[data-testid=fill-ordinal]'), n => n.textContent),
        privateRequests: performance.getEntriesByType('resource').filter(e =>
          /\/(?:api\/auth\/me|healthz)$/.test(e.name) || /(?:EditorPage|DashboardPage|SettingsPage)-[^/]+[.]js$/.test(e.name)).length
      };`);
      must(JSON.stringify(appearance.numbers) === JSON.stringify(expectedNumbers), "学生题号应跳过分节并连续编号");
      must(appearance.privateRequests === 0, "打开学生链接不应加载教师页面或查询登录信息");
      must((await page.tap('[data-testid="fill-submit"]')).ok, "空卷提交失败");
      await waitFor(async () => page.evaluate("return byTestId('fill-missing') !== null"), "显示漏答题", 10_000);
      must((await page.tap('[data-testid^="fill-missing-"] button')).ok, "漏答清单不能跳转");
      must(await page.evaluate("return document.activeElement?.closest('article') !== null"), "跳转后未聚焦作答控件");
      const touched = await answerQuizOnPage(page, schema.items);
      await waitFor(async () => page.evaluate("return byTestId('fill-missing') === null"), "答完即清除漏答提示", 10_000);

      artifacts.push(await page.screenshot("05-student-answered.png"));
      return { slug: publish.slug, maxScore, answeredFields: touched.length, touched };
    });


    // 5) 提交并看到成功卡片
    const submitted = await step("提交答卷并看到成功卡片", async () => {
      const hit = await page.tap('[data-testid="fill-submit"]');
      must(hit.ok === true, `点不到提交按钮：${JSON.stringify(hit)}`);
      must(hit.heightPx >= 44, `提交按钮的触控高度只有 ${String(hit.heightPx)}px（应 ≥44px）`);
      await waitFor(async () => (await page.text()).includes("答案已记录"), "提交成功卡片", 20_000);
      artifacts.push(await page.screenshot("06-submitted.png"));
      const text = await page.text();
      const scoreLine = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(text);
      must(scoreLine !== null, `成功卡片里没看到 得分/满分：${text.slice(0, 200)}`);
      const pendingLine = /简答题共\s*(\d+(?:\.\d+)?)\s*分，待老师批改/.exec(text);
      must(text.includes("当前得分") && pendingLine !== null, "当前得分和待批简答分值应分开显示");
      return {
        score: Number(scoreLine[1]),
        maxScore: Number(scoreLine[2]),
        pending: pendingLine === null ? 0 : Number(pendingLine[1]),
        text: scoreLine[0],
      };
    });
    // 简答带分值之后（省赛 R-01），全部答对也不等于拿满分：客观题拿满、简答等教师批。
    // 断言「客观分 + 待批分 = 满分」，并把这个待批额记下来给第 7 步用。
    must(
      submitted.score + submitted.pending === student.maxScore,
      `客观 ${String(submitted.score)} + 待批 ${String(submitted.pending)} 应等于满分 ${String(student.maxScore)}`,
    );

    // 6) 看板看到新增行
    const dashboard = await step("看板看到新增提交行", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/dashboard/${publish.formId}`);
      const rowCount = await waitFor(
        async () => {
          const value = await page.evaluate("return document.querySelectorAll('[data-testid=dash-row]').length");
          return value > 0 ? value : null;
        },
        "看板出现提交行",
        20_000,
      );
      artifacts.push(await page.screenshot("07-dashboard.png"));
      detailScreenshots.push(await page.screenshot("detail-results.png", '[data-testid="dash-item-stats"]'));
      const cells = await page.evaluate(
        "var row = document.querySelector('[data-testid=dash-row]'); return row === null ? [] : Array.prototype.map.call(row.querySelectorAll('td'), function (td) { return td.textContent.trim(); });",
      );
      const expectedScoreText = `${String(submitted.score)} / ${String(student.maxScore)}（另有 ${String(submitted.pending)} 分待批改）`;
      must(
        cells.includes(expectedScoreText),
        `看板第一行的得分应是「${expectedScoreText}」，实际 ${JSON.stringify(cells)}`,
      );
      // 每题正确率（R-04）：学生这份答卷是"全部答对"，所以每道可判分题的 rate 都是
      // 100%。这说明数字不是摆上去的，是看板真的从接口取、真的按题渲染出来的。
      const statCells = await itemStatRows(page);
      must(statCells.length > 0, "看板上没有「每题正确率」区块");
      must(
        statCells.every((cells) => cells[3] === "100%"),
        `全部答对时每题正确率应为 100%，实际 ${JSON.stringify(statCells)}`,
      );
      // 题干里的 $...$ 必须由 KaTeX 渲染：有 `.katex` 节点，且首格不再残留源码美元符。
      const itemMath = await page.evaluate(`
        var rows = Array.prototype.slice.call(document.querySelectorAll('[data-testid=dash-item-stat]'));
        var firstCells = rows.map(function (row) {
          var cell = row.querySelector('td');
          return cell === null ? '' : cell.textContent;
        });
        return {
          hasKatex: rows.some(function (row) { return row.querySelector('.katex') !== null; }),
          rawDollar: firstCells.some(function (text) { return text.indexOf('$') >= 0; }),
          rawBlank: firstCells.some(function (text) { return text.indexOf('___') >= 0; })
        };
      `);
      must(itemMath.hasKatex === true, `每题正确率的题干没有渲染 KaTeX：${JSON.stringify(itemMath)}`);
      must(itemMath.rawDollar === false, `每题正确率仍显示 $...$ 源码：${JSON.stringify(itemMath)}`);
      must(itemMath.rawBlank === false, `公式里的填空横线仍显示 ___：${JSON.stringify(itemMath)}`);
      const coverageAdd = await page.evaluate(`
        var el = document.querySelector('[data-testid^="coverage-add-"]');
        return el === null ? null : el.getAttribute('data-testid');
      `);
      must(coverageAdd !== null, "看板覆盖缺口的行上应有「增加题目」按钮");
      const coverageOpened = await page.tap(`[data-testid="${coverageAdd}"]`);
      must(coverageOpened.ok === true, `点不到「增加题目」：${JSON.stringify(coverageOpened)}`);
      await waitFor(
        async () => (await page.evaluate("return document.querySelectorAll('[data-testid^=coverage-tier-]').length > 0")),
        "「增加题目」展开档位",
        10_000,
      );
      const coverage = await page.evaluate(`
        return {
          gaps: document.querySelectorAll('[data-testid^=coverage-gap-]').length,
          tiers: document.querySelectorAll('[data-testid^=coverage-tier-]').length,
          texts: Array.prototype.map.call(document.querySelectorAll('[data-testid^=coverage-tier-]'), function (el) { return (el.textContent || '').trim(); })
        };
      `);
      must(coverage.gaps > 0 && coverage.tiers > 0, `看板上没有覆盖缺口清单：${JSON.stringify(coverage)}`);
      must(
        coverage.texts.every((text) => text.length >= 8),
        `覆盖缺口的档位应是一句完整的「考什么」，实际：${JSON.stringify(coverage.texts)}`,
      );
      const stats = await page.text();
      return {
        rowCount,
        firstRowCells: cells,
        expectedScoreText,
        itemStatRows: statCells,
        sawStats: stats.includes("提交数"),
      };
    });

    // 7) 教师批改：看板上把简答案批掉，确认分数真的从「待批改」变成确定值
    //
    // 这一步是省赛 R-02 的界面级证据。VC5 验的是 HTTP 语义，这里验的是
    // 「教师点得到按钮、批完看板自己变了」——少了这一步，批改功能只有接口没有入口。
    const graded = await step("教师批改简答题并看到分数更新", async () => {
      const open = await page.tap('[data-testid^="dash-grade-"]');
      must(open.ok === true, `点不到看板上的批改按钮：${JSON.stringify(open)}`);
      must(open.heightPx >= 44, `批改按钮触控高度只有 ${String(open.heightPx)}px（应 ≥44px）`);
      await waitFor(async () => (await page.text()).includes("批改"), "批改面板出现", 20_000);

      // 批改面板必须紧跟在被点的那一行下面，而不是跳整张表的末尾。
      const placement = await page.evaluate(`
        var button = document.querySelector('[data-testid^="dash-grade-"]');
        var row = button === null ? null : button.closest('tr');
        var next = row === null ? null : row.nextElementSibling;
        return {
          rowTag: row === null ? null : row.tagName,
          nextTag: next === null ? null : next.tagName,
          adjacent: next !== null && next.querySelector('[data-testid="grade-panel"]') !== null,
        };
      `);
      must(
        placement.adjacent === true,
        `批改面板不在所点行下面：${JSON.stringify(placement)}`,
      );

      const answerText = await page.evaluate(
        "var el = document.querySelector('[data-testid^=grade-answer]'); return el === null ? null : el.textContent.trim();",
      );
      must(
        typeof answerText === "string" && answerText.length > 0,
        `批改面板里要能看到学生写的原文，实际 ${JSON.stringify(answerText)}`,
      );

      // 没填分就点保存：不能只报一句“未填”，要把那一题滚到眼前并聚焦输入框。
      const emptySave = await page.tap('[data-testid="grade-save-all"]');
      must(emptySave.ok === true, `点不到保存批改：${JSON.stringify(emptySave)}`);
      await waitFor(
        async () => {
          const state = await page.evaluate(`
            var error = byTestId('grade-error');
            var focused = document.activeElement;
            return {
              error: error === null ? null : error.textContent.trim(),
              focused: focused === null ? null : (focused.getAttribute('data-testid') || '')
            };
          `);
          return state.error !== null && state.error.includes("请填写") &&
            state.focused !== null && state.focused.indexOf("grade-input") === 0
            ? state
            : null;
        },
        "空分保存跳到未填题的输入框",
        10_000,
      );

      const filled = await page.evaluate(
        "var input = document.querySelector('[data-testid^=grade-input]'); if (input === null) return { ok: false }; var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, '4'); input.dispatchEvent(new Event('input', { bubbles: true })); return { ok: true, value: input.value };",
      );
      must(filled.ok === true && filled.value === "4", `批改输入框没写进 4 分：${JSON.stringify(filled)}`);

      // 每个简答题旁边不再有独立保存按钮：整条提交只在底部有一个。
      const saveButtons = await page.evaluate(
        "return document.querySelectorAll('[data-testid^=grade-save]').length",
      );
      must(saveButtons === 1, `批改面板应只有一个保存按钮，实际 ${String(saveButtons)} 个`);

      const countRefreshes = () => page.evaluate(`return performance.getEntriesByType("resource")
        .filter(entry => entry.name.endsWith("/submissions")).length;`);
      const refreshesBefore = await countRefreshes();
      const scrollBeforeSave = await page.evaluate(
        "var b = byTestId('grade-save-all'); if (b === null) return -1; b.scrollIntoView({ block: 'center' }); return window.scrollY;",
      );
      const save = await page.tap('[data-testid="grade-save-all"]');
      must(save.ok === true, `点不到保存按钮：${JSON.stringify(save)}`);

      // 批 4 分：客观 20 + 人工 4 = 24，满分 25 不变；批完这条不再有待批改。
      const expectedAfter = `${String(submitted.score + 4)} / ${String(submitted.maxScore)}`;
      const cells = await waitFor(
        async () => {
          const value = await page.evaluate(
            "var row = document.querySelector('[data-testid=dash-row]'); return row === null ? null : Array.prototype.map.call(row.querySelectorAll('td'), function (td) { return td.textContent.trim(); });",
          );
          if (value === null) return null;
          return value.some((cell) => cell === expectedAfter) ? value : null;
        },
        `批改后看板分数变为 ${expectedAfter}`,
        20_000,
      );
      must(
        !cells.some((cell) => cell.includes("待批改")),
        `批完之后不应再有待批改提示，实际 ${JSON.stringify(cells)}`,
      );
      // 保存后的刷新不能卸载表格，否则浏览器会把滚动位置丢回页面顶部。
      await waitFor(async () => (await countRefreshes()) > refreshesBefore,
        "批改后重新读取提交记录", 10_000);
      const scrollAfterSave = await page.evaluate(`return new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve(window.scrollY))));`);
      must(
        scrollBeforeSave > 0 && Math.abs(scrollAfterSave - scrollBeforeSave) <= 60,
        `保存批改后页面跳回顶部：before=${String(scrollBeforeSave)} after=${String(scrollAfterSave)}`,
      );
      artifacts.push(await page.screenshot("08-graded.png"));
      must((await page.tap('[data-testid="grade-close"]')).ok, "不能收起已批改的答卷");
      must((await page.tap('[data-testid^="dash-regrade-"]')).ok, "批改完成后不能重新查看分数");
      await waitFor(async () => page.evaluate("return document.querySelector('[data-testid^=grade-input]')?.value === '4'"),
        "重新打开后显示实际保存的分数", 10_000);
      must((await page.evaluate(`return setValue('[data-testid^="grade-input"]', "3");`)).ok, "改分失败");
      const previous = await countRefreshes();
      must((await page.tap('[data-testid="dash-refresh"]')).ok, "无法刷新看板");
      await waitFor(async () => (await countRefreshes()) > previous, "同一表单刷新完成", 10_000);
      must(await page.evaluate(`return new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve(document.querySelector('[data-testid^=grade-input]')?.value === '3'))));`),
        "刷新后丢失了老师还没有保存的分数");
      return { gradedScore: 4, firstRowCells: cells, answerSeen: answerText.length, scrollBeforeSave, scrollAfterSave };
    });

    // 8) 编辑器 + 一句话改：省赛 R-03 的界面级证据
    //
    // VC6/VC7 验的是 PATCH/撤销的 HTTP 语义；这里验「教师点得到、看得见 diff」。
    // mock 模式的建议是内置脚本（改写第一题题干），所以断言的是"建议被采用并落成 v2"，
    // 不是"模型读懂了这句话"——两者不能混为一谈。
    const edited = await step("编辑器里用一句话改一版，撤销再重做", async () => {
      await page.goto(`${webBase}/forms/${publish.formId}/edit`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-save') !== null")),
        "编辑器渲染出保存按钮",
        20_000,
      );
      const before = await page.evaluate(
        "var el = byTestId('edit-form-meta'); return el === null ? '' : el.textContent.trim();",
      );
      must(before.includes("草稿第 1 版"), `刚打开应停在 v1，实际「${before}」`);
      artifacts.push(await page.screenshot("09-editor.png"));

      const typed = await page.evaluate(
        "return setValue('[data-testid=\"edit-suggest-input\"]', '给第一题补上作答要求，并把分值改成 6 分');",
      );
      must(typed.ok === true, `一句话输入框没写进去：${JSON.stringify(typed)}`);

      const asked = await page.tap('[data-testid="edit-suggest-run"]');
      must(asked.ok === true, `点不到「生成改动建议」：${JSON.stringify(asked)}`);

      const proposal = await waitFor(
        async () => {
          const value = await page.evaluate(
            "var p = byTestId('edit-suggest-proposal'); return p === null ? null : (byTestId('edit-suggest-changes') || {}).textContent;",
          );
          return typeof value === "string" && value.length > 0 ? value : null;
        },
        "建议面板列出改动",
        20_000,
      );
      artifacts.push(await page.screenshot("10-suggest.png"));
      detailScreenshots.push(await page.screenshot("detail-suggest.png", '[data-testid="edit-suggest-proposal"]'));

      const adopted = await page.tap('[data-testid="edit-suggest-adopt"]');
      must(adopted.ok === true, `点不到「采用」：${JSON.stringify(adopted)}`);
      await waitFor(
        async () => (await page.evaluate("var el = byTestId('edit-form-meta'); return el !== null && el.textContent.indexOf('草稿第 2 版') >= 0;")),
        "采用后版本号变成 v2",
        20_000,
      );

      const undone = await page.tap('[data-testid="edit-undo"]');
      must(undone.ok === true, `点不到「撤销上一步」：${JSON.stringify(undone)}`);
      await waitFor(
        async () => (await page.evaluate("var el = byTestId('edit-form-meta'); return el !== null && el.textContent.indexOf('草稿第 1 版') >= 0;")),
        "撤销后回到 v1",
        20_000,
      );
      const notice = await page.evaluate(
        "var el = byTestId('edit-notice'); return el === null ? '' : el.textContent.trim();",
      );
      artifacts.push(await page.screenshot("11-editor-undone.png"));

      // 重做：撤销后服务端栈里有一步，按钮应可点；点完版本回到 v2。
      const redo = await page.tap('[data-testid="edit-redo"]');
      must(redo.ok === true, `点不到「重做」：${JSON.stringify(redo)}`);
      await waitFor(
        async () => (await page.evaluate("var el = byTestId('edit-form-meta'); return el !== null && el.textContent.indexOf('草稿第 2 版') >= 0;")),
        "重做后回到 v2",
        20_000,
      );
      const redoNotice = await page.evaluate(
        "var el = byTestId('edit-notice'); return el === null ? '' : el.textContent.trim();",
      );
      return { before, proposal: proposal.slice(0, 80), notice, redoNotice };
    });

    // 9) 意图澄清（省赛 R-05）：含糊需求先问 1–3 条，不答也能生成
    //
    // 这一步的命题只有两个：**追问是服务端真的判出来的**（不是前端写死的三连问），
    // 以及**跳过是真的能生成**（澄清是帮忙，不是关卡）。补答如何拼进需求由 VC8 负责，
    // 这里只看"问得到、看得见、跳得掉"。
    const clarify = await step("要求不明确时，跳过追问并生成测验", async () => {
      await page.goto(`${webBase}/`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('#requirement-input') !== null")),
        "生成页需求输入框渲染",
      );
      const typed = await page.evaluate(
        `return setValue('#requirement-input', "帮我出一份英语卷子");`,
      );
      must(typed.ok === true, `需求没填进去：${JSON.stringify(typed)}`);
      must(
        await page.evaluate("return clickButtonByText('^生成表单$')"),
        "没找到「生成表单」按钮",
      );
      await waitFor(
        async () => (await page.evaluate("return byTestId('clarify-block') !== null")),
        "追问块出现",
        10_000,
      );
      const slots = await page.evaluate(
        "return Array.prototype.map.call(document.querySelectorAll('[data-testid^=clarify-question-]'), function (el) { return el.getAttribute('data-testid').replace('clarify-question-', ''); });",
      );
      must(
        slots.length >= 1 && slots.length <= 3,
        `追问应为 1–3 条，实际 ${String(slots.length)}：${JSON.stringify(slots)}`,
      );

      // 点一个快捷选项：界面要把「将写入什么」摆出来，而不是默默存着。
      const picked = await page.tap('[data-testid=clarify-question-count] button');
      must(picked.ok === true, `点不到题量选项：${JSON.stringify(picked)}`);
      const answerLine = await waitFor(
        async () => {
          const value = await page.evaluate(
            "var el = byTestId('clarify-answer-count'); return el === null ? null : el.textContent.trim();",
          );
          return typeof value === "string" && value.length > 0 ? value : null;
        },
        "选中后出现「将写入」提示",
        5_000,
      );
      artifacts.push(await page.screenshot("12-clarify.png"));

      const skipped = await page.tap('[data-testid=clarify-skip]');
      must(skipped.ok === true, `点不到「跳过，直接生成」：${JSON.stringify(skipped)}`);
      // 跳过追问之后是蓝图卡（R-06）：这一步证明"跳过澄清"不会连带跳过蓝图。
      await waitFor(
        async () => (await page.evaluate("return byTestId('plan-card') !== null")),
        "跳过追问后出现蓝图卡片",
        20_000,
      );
      const confirmPlan = await page.tap('[data-testid=plan-confirm]');
      must(confirmPlan.ok === true, `点不到「按蓝图生成」：${JSON.stringify(confirmPlan)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('save-draft') !== null")),
        "跳过追问后生成走完（出现「保存为草稿」）",
        30_000,
      );
      return { slots, answerLine };
    });

    // 10) 收集页闭环（省赛 R-09）：生成问卷 → 发布 → 手机填写 → 回收看板 → CSV
    //
    // 与第 2 步的分工：第 2 步证明"测验"能生成判分；这一步证明"问卷"能从同一个
    // 生成页点出来（选问卷 → 蓝图 → mock 问卷脚本 → 发布），再走完收集页闭环。
    // 三处口径在这里被断死：①问卷字段不带答案/分值；②成功卡片与看板都不出现分数
    // （0.2 #5 的 `0/0` 与"均分 0"）；③CSV 能导出回收的答案。
    const surveyCollection = await step("生成并填写问卷，核对统计与导出结果", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('#requirement-input') !== null")),
        "生成页需求输入框渲染",
      );
      const pickedKind = await page.evaluate("return clickButtonByText('^问卷$');");
      must(pickedKind === true, "没找到「问卷」类型按钮");
      const typed = await page.evaluate(
        `return setValue('#requirement-input', ${JSON.stringify(SURVEY_REQUIREMENT)});`,
      );
      must(typed.ok === true, `问卷需求没填进去：${JSON.stringify(typed)}`);
      must(await page.evaluate("return clickButtonByText('^生成表单$')"), "没找到「生成表单」按钮");

      await waitFor(
        async () => (await page.evaluate("return byTestId('plan-card') !== null")),
        "问卷蓝图卡片出现",
        20_000,
      );
      const planText = await page.evaluate(
        "var el = byTestId('plan-card'); return el === null ? '' : el.textContent;",
      );
      must(await page.evaluate("return byTestId('plan-total-score') === null"), "问卷不显示测验总分");
      must(planText.includes("问卷"), `蓝图卡没有把表单类型标成问卷：${planText.slice(0, 120)}`);
      const confirmPlan = await page.tap('[data-testid=plan-confirm]');
      must(confirmPlan.ok === true, `点不到「按蓝图生成」：${JSON.stringify(confirmPlan)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('save-draft') !== null")),
        "问卷生成走完（出现「保存为草稿」）",
        30_000,
      );
      // kind 真的传到了生成链路：时间线上一句「判定为 问卷」来自服务端，不是前端写死的。
      const generatedText = await page.text();
      must(generatedText.includes("判定为 问卷"), "时间线没有把表单判成问卷（kind 没有传到生成链路）");
      must(!generatedText.includes(SURVEY_REQUIREMENT) && !generatedText.includes("独立核对答案"),
        "问卷预览包含原始需求或测验专用设置");
      must((await page.tap('[data-testid="preview-edit-s_feedback"]')).ok, "无法编辑问卷");
      must(await page.evaluate(`return !/正确答案|分值|解析|知识点/.test(byTestId("preview-editor-s_feedback").innerText);`),
        "问卷编辑界面不应列出判分和答案");
      must((await page.tap('[data-testid="preview-edit-s_feedback"]')).ok, "无法收起问卷编辑");
      artifacts.push(await page.screenshot("13-survey-generated.png"));

      // 发布：与第 3 步同一入口（生成页保存草稿 → 编辑器发布）。
      const surveyTitle = "本周课堂反馈";
      must((await page.evaluate(`return setValue('[data-testid="draft-title"]', "   ");`)).ok, "未找到问卷标题");
      must(await page.evaluate(`return byTestId("save-draft").disabled;`), "标题为空时仍可保存");
      must((await page.evaluate(`return setValue('[data-testid="draft-title"]', ${JSON.stringify(surveyTitle)});`)).ok, "无法编辑标题");
      const surveyPublish = await saveDraftAndPublishViaEditor(page, webBase);
      const slug = surveyPublish.slug;
      must(await page.evaluate(`return byTestId("edit-item-s_feedback")?.getAttribute("aria-current") === "true" &&
        byTestId("edit-score") === null && byTestId("edit-explanation") === null &&
        byTestId("edit-bloom") === null && byTestId("edit-required") !== null;`),
        "问卷应从首个问题开始，且保留必答设置、隐藏解析与评分");
      const list = await request("GET", "/api/forms", { cookie });
      must(list.status === 200, `读取表单列表失败（${String(list.status)}）`);
      const surveyForm = (list.json.forms ?? []).find((form) => form.id === surveyPublish.formId);
      must(surveyForm !== undefined && surveyForm.kind === "survey", `发布出来的不是问卷：${JSON.stringify(surveyForm)}`);

      // 学生端：手机视口填写。问卷字段没有答案/分值，ui 上没有"对错"。
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(`${webBase}/f/${slug}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('fill-submit') !== null")),
        "survey 收集页渲染提交按钮",
        20_000,
      );
      const surveyDetail = await request("GET", `/api/forms/${surveyForm.id}`, { cookie });
      must(surveyDetail.status === 200, `读取 survey 详情失败（${String(surveyDetail.status)}）`);
      must(surveyForm.title === surveyTitle && surveyDetail.json.schema.meta.title === surveyTitle &&
        (await page.text()).includes(surveyTitle) && !(await page.text()).includes(SURVEY_REQUIREMENT),
        "教师确认的标题没有同时出现在列表、问卷和学生页面");
      const surveyItems = surveyDetail.json.schema.items;
      must(
        surveyItems.every((item) => item.answer === undefined && item.score === undefined),
        `问卷字段不应带答案或分值：${JSON.stringify(surveyItems)}`,
      );
      for (const item of surveyItems) {
        if (item.type === "section") continue;
        if (item.type === "scale") {
          const hit = await page.tap(`[data-testid="fill-${item.id}-4"]`);
          must(hit.ok === true, `点不到 survey 量表 ${item.id}：${JSON.stringify(hit)}`);
        } else if (item.required === true) {
          const filled = await page.evaluate(
            `return setValue('[data-testid="fill-${item.id}"]', "我学会了整理实验记录。");`,
          );
          must(filled.ok === true, `survey 字段 ${item.id} 没填进去：${JSON.stringify(filled)}`);
        }
      }
      artifacts.push(await page.screenshot("14-survey-student.png"));
      const submitted = await page.tap('[data-testid="fill-submit"]');
      must(submitted.ok === true, "点不到 survey 提交按钮");
      await waitFor(async () => (await page.text()).includes("答案已记录"), "survey 提交成功卡片", 20_000);
      const successText = await page.text();
      // 问卷不判分：成功卡片只有「已提交」，不许出现「得分 / 满分」。
      must(!/\d+\s*\/\s*\d+/.test(successText), `survey 成功卡片不应出现分数：${successText.slice(0, 160)}`);

      // 教师看板：回收情况 + 提交记录（无分数列）+ CSV。
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/dashboard/${surveyForm.id}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('dash-collection-stats') !== null")),
        "survey 回收看板出现逐字段统计",
        20_000,
      );
      const collectionRows = await collectionStatRows(page);
      must(collectionRows.length > 0, "survey 看板没有逐字段回收统计");
      // 各选项分布（A-09）：量表 1–5 应有 5 档，选中的 4 档计数为 1、占比 100%。
      const optionRows = await page.evaluate(
        "return Array.prototype.map.call(document.querySelectorAll('[data-testid=dash-collection-option]'), function (el) { var spans = el.querySelectorAll('span'); return { label: (spans[0] || {}).textContent || '', count: (spans[1] || {}).textContent || '', rate: (spans[2] || {}).textContent || '' }; });",
      );
      must(optionRows.length >= 5, `survey 看板应给出量表的各档分布，实际 ${JSON.stringify(optionRows)}`);
      const chosen = optionRows.find((row) => row.label.trim() === "4");
      must(
        chosen !== undefined && chosen.count.trim() === "1" && chosen.rate.includes("100%"),
        `量表第 4 档的分布应为 1（100%），实际 ${JSON.stringify(chosen)}`,
      );
      const dashboardText = await page.text();
      must(!dashboardText.includes("平均分"), "survey 看板不应出现「平均分」");
      must(!dashboardText.includes("满分"), "survey 看板不应出现「满分」");
      must(
        !/\b0\s*\/\s*0\b/.test(dashboardText),
        `survey 看板不应出现 0/0。页面文本片段：${dashboardText.replace(/\s+/g, " ").slice(0, 400)}`,
      );
      must(!/每题正确率/.test(dashboardText), "survey 看板不应出现每题正确率");
      must(dashboardText.includes("回收记录"), "survey 看板没有「回收记录」标题");
      // CSV 入口在页面上；内容用同一份会话从接口取（headless 下载不便断言）。
      must(await page.evaluate("return byTestId('dash-csv') !== null"), "survey 看板没有 CSV 入口");
      const exportPath = await page.evaluate("return byTestId('dash-csv').getAttribute('href')");
      must(exportPath === `/api/forms/${surveyForm.id}/submissions.csv?format=teacher&versionId=${surveyForm.publishedVersionId}`, "未使用看板所示版本导出");
      const table = await request("GET", exportPath, { cookie });
      must(table.status === 200 && table.text.includes("第 1 题 · 这次课程最有收获的一点是什么？"), "教师表格缺少中文问题");
      must(!/s_feedback|得分|满分|待批改|submission_id/u.test(table.text) &&
        table.text.includes("我学会了整理实验记录。"), "教师表格内容或问卷列有误");
      const csv = await request("GET", `/api/forms/${surveyForm.id}/submissions.csv`, { cookie });
      must(csv.status === 200, `survey CSV 导出失败（${String(csv.status)}）`);
      must(csv.text.includes("s_feedback"), `survey CSV 缺少回收字段列：${csv.text.slice(0, 200)}`);
      must(csv.text.includes("我学会了整理实验记录。"), "survey CSV 里没有刚提交的答案");
      artifacts.push(await page.screenshot("15-survey-dashboard.png"));
      return { formId: surveyForm.id, slug, collectionRows, csvLines: csv.text.split("\r\n").length };
    });

    // 11) 打印版考卷（省赛附加 A-17）：卷面 + 含答案开关 + 打印媒体
    //
    // 三条断言各自防一种「看着像打印版」的假实现：题号要只数题目（分节不占号）；
    // 答案默认不出现、勾选后才出现（不是靠 CSS 藏）；打印媒体下界面外壳真的消失。
    // 最后用 `Page.printToPDF` 落一份 PDF——纸上能不能用，打开它就知道。
    const printed = await step("打印版考卷：卷面、含答案开关与打印媒体", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${publish.formId}/print`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('print-sheet') !== null")),
        "打印页渲染出卷面",
        20_000,
      );
      const plainText = await page.evaluate("return byTestId('print-sheet').innerText");
      must(/1\./.test(plainText), `打印页没有题号：${plainText.slice(0, 120)}`);
      must(!plainText.includes("答案："), `打印页默认不应出现答案：${plainText.slice(0, 200)}`);
      must(!plainText.includes("解析："), "打印页默认不应出现解析");
      // 只看题干：卷头的「姓名 __________」本来就是下划线，不能拿来判断公式空位。
      const rawBlankSource = await page.evaluate(`
        var questions = document.querySelectorAll('.print-question');
        return Array.prototype.some.call(questions, function (question) {
          var stem = question.querySelector('p');
          return stem !== null && stem.textContent.indexOf('___') >= 0;
        });
      `);
      must(rawBlankSource === false, "打印卷面的题干仍显示填空源码 ___");

      // 换行必须是结构（<br>），不是只靠某个页面恰好生效的 CSS；mock 的简答题
      // 现在带两处换行，卷面上应当出现两个 <br>。
      const printBreaks = await page.evaluate(
        "return byTestId('print-sheet').querySelectorAll('br').length",
      );
      must(printBreaks >= 2, `打印卷面没有保留题干换行：br=${String(printBreaks)}`);
      // 题目下面不再画作答横线：旧实现是 `span.border-b`，这里断死它不会回来。
      const answerRules = await page.evaluate(
        "return byTestId('print-sheet').querySelectorAll('span.border-b').length",
      );
      must(answerRules === 0, `题目下面仍有作答横线：${String(answerRules)} 条`);

      const toggled = await page.tap('[data-testid="print-with-answers"]');
      must(toggled.ok === true, `点不到「含答案与解析」：${JSON.stringify(toggled)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('print-sheet').innerText")).includes("答案："),
        "勾选后卷面出现答案",
        5_000,
      );

      // Word 导出在屏幕媒体下点：按钮属于 `.no-print`，进入打印媒体后会被隐藏。
      // 用 CDP 的下载目录接住文件，再验 ZIP 魔数与大小；这是"真能下载"而不是"按钮存在"。
      const downloadDir = join(runDir, "downloads");
      mkdirSync(downloadDir, { recursive: true });
      await page.cdp.send("Page.setDownloadBehavior", {
        behavior: "allow",
        downloadPath: downloadDir,
      });
      const docxTap = await page.tap('[data-testid="print-docx"]');
      must(docxTap.ok === true, `点不到「下载 Word」：${JSON.stringify(docxTap)}`);
      const docxName = await waitFor(
        () => {
          const name = readdirSync(downloadDir).find((entry) => entry.endsWith(".docx"));
          if (name === undefined) return null;
          return statSync(join(downloadDir, name)).size > 2_000 ? name : null;
        },
        "Word 文件下载完成",
        15_000,
      );
      const docxSource = join(downloadDir, docxName);
      const docxBytes = readFileSync(docxSource);
      must(
        docxBytes.subarray(0, 2).toString("hex") === "504b",
        `下载的 Word 不是 ZIP 容器：${docxBytes.subarray(0, 4).toString("hex")}`,
      );
      const docx = join(EVIDENCE_DIR, "16-print-sheet.docx");
      copyFileSync(docxSource, docx);
      artifacts.push(docx);

      await page.emulateMedia({ media: "print" });
      const toolbarDisplay = await page.evaluate(
        "var el = document.querySelector('.no-print'); return el === null ? 'missing' : getComputedStyle(el).display;",
      );
      must(toolbarDisplay === "none", `打印媒体下界面外壳应隐藏，实际 display=${String(toolbarDisplay)}`);
      artifacts.push(await page.screenshot("16-print-preview.png"));
      const pdf = await page.printToPdf("16-print-sheet.pdf");
      // PDF 也算产物：它是"打印版真的印得出来"的唯一可打开证据。
      artifacts.push(pdf);
      await page.emulateMedia({});
      return {
        pdf,
        docx,
        docxBytes: docxBytes.byteLength,
        printBreaks,
        answerRules,
        questionCount: (plainText.match(/\n\d+\./g) ?? []).length,
      };
    });

    // 12) 提交后答案解析（省赛附加 A-18）：
    // 教师在看板上打开开关 → 学生重新提交 → 成功页出现「答案解析」。
    //
    // 这一步证明的是**开关真的改变了学生端收到的东西**；VC12 证明的是接口语义。
    const answerReview = await step("答案解析：教师开启 → 学生重交 → 看到答案与解析", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/dashboard/${publish.formId}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var el = byTestId('dash-show-answers'); return el !== null && el.disabled === false;",
          )),
        "看板「提交后展示答案解析」开关读取完设置并可点",
        20_000,
      );
      const toggle = await page.tap('[data-testid="dash-show-answers"]');
      must(toggle.ok === true, `点不到答案解析开关：${JSON.stringify(toggle)}`);
      await waitFor(
        async () => (await page.text()).includes("（已开启）"),
        "开关变为已开启",
        10_000,
      );

      // 学生重新答一遍：这次要全对，好让「正确」出现（简答仍然是待批改）。
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(`${webBase}/f/${publish.slug}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('fill-submit') !== null")),
        "学生页渲染",
        20_000,
      );
      const detail = await request("GET", `/api/forms/${publish.formId}`, { cookie });
      must(detail.status === 200, `读取表单详情失败（${String(detail.status)}）`);
      const items = detail.json.schema.items.filter((item) => item.type !== "section");
      let answered = 0;
      for (const item of items) {
        if (item.type === "single" && typeof item.answer === "string") {
          const hit = await page.tap(`[data-testid="fill-${item.id}-${item.answer}"]`);
          must(hit.ok === true, `点不到单选 ${item.id}`);
          answered += 1;
        } else if (item.type === "multi" && Array.isArray(item.answer)) {
          for (const optionId of item.answer) {
            const hit = await page.tap(`[data-testid="fill-${item.id}-${optionId}"]`);
            must(hit.ok === true, `点不到多选 ${item.id}/${optionId}`);
          }
          answered += 1;
        } else if (item.type === "number" && item.answer !== undefined) {
          const filled = await page.evaluate(
            `return setValue('[data-testid="fill-${item.id}"]', ${JSON.stringify(String(item.answer.value))});`,
          );
          must(filled.ok === true, `数字题 ${item.id} 没填进去`);
          answered += 1;
        } else if (item.type === "fill" && Array.isArray(item.answer)) {
          await fillBlanksOnPage(page, item);
          answered += 1;
        } else if (item.type === "short") {
          const filled = await page.evaluate(
            `return setValue('[data-testid="fill-${item.id}"]', "答案解析演示作答");`,
          );
          must(filled.ok === true, `简答题 ${item.id} 没填进去`);
          answered += 1;
        }
      }
      must(answered > 0, "没有可作答的字段");

      const submitted = await page.tap('[data-testid="fill-submit"]');
      must(submitted.ok === true, "点不到提交按钮");
      await waitFor(async () => (await page.text()).includes("答案解析"), "成功页出现答案解析", 20_000);
      const reviewText = await page.text();
      must(reviewText.includes("正确答案："), "答案解析里没有「正确答案」");
      must(reviewText.includes("解析："), "答案解析里没有「解析」");
      must(reviewText.includes("正确"), "全对答卷应至少有一题显示「正确」");
      must(reviewText.includes("待老师批改"), "简答应显示「待老师批改」而不是错误");
      artifacts.push(await page.screenshot("17-answer-review.png"));
      return { reviewed: true };
    });

    // 13) 暗色模式（省赛附加 A-19）：
    // 系统深色 → 自动深色；点开关 → 浅色 → 深色 → 回到跟随系统。
    const darkMode = await step("暗色模式：跟随系统 → 浅色 → 深色", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.emulateMedia({ colorScheme: "dark" });
      await page.goto(`${webBase}/dashboard/${publish.formId}`);
      const themeOf = async () => page.evaluate("return document.documentElement.dataset.theme ?? ''");
      await waitFor(async () => (await themeOf()) === "dark", "系统深色时自动进入深色", 10_000);
      const darkBg = await page.evaluate("return getComputedStyle(document.body).backgroundColor");
      must(darkBg === "rgb(20, 19, 15)", `深色底色不对：${String(darkBg)}`);
      artifacts.push(await page.screenshot("18-dark-dashboard.png"));

      const first = await page.tap('[data-testid="theme-toggle"]');
      must(first.ok === true, `点不到主题开关：${JSON.stringify(first)}`);
      await waitFor(async () => (await themeOf()) === "light", "手动切到浅色", 10_000);
      const lightBg = await page.evaluate("return getComputedStyle(document.body).backgroundColor");
      must(lightBg === "rgb(247, 247, 245)", `浅色底色不对：${String(lightBg)}`);

      await page.tap('[data-testid="theme-toggle"]');
      await waitFor(async () => (await themeOf()) === "dark", "再切到深色", 10_000);
      await page.tap('[data-testid="theme-toggle"]');
      // 第三次点回「跟随系统」：系统仍是深色，所以解析结果仍是深色——
      // 这里断的是偏好本身，而不是颜色，才能区分"跟随系统"与"手动深色"。
      await waitFor(
        async () =>
          (await page.evaluate("return byTestId('theme-toggle').getAttribute('data-theme-preference')")) ===
          "system",
        "第三次点回到跟随系统",
        10_000,
      );
      await page.emulateMedia({});
      return { darkBg, lightBg };
    });

    // 14) 跳过蓝图直生成（A-02 的「先看蓝图」开关）：
    // 关掉开关后点「生成表单」应**直接出字段流**，不出现蓝图卡、时间线也不演 plan。
    const directGenerate = await step("关闭出题计划后直接生成", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('#requirement-input') !== null")),
        "生成页需求输入框渲染",
      );
      const initial = await page.evaluate(
        "var el = byTestId('plan-first'); return el === null ? null : el.checked;",
      );
      must(initial === true, `「先看蓝图再生成」默认应为开，实际 ${JSON.stringify(initial)}`);

      const toggled = await page.tap('[data-testid="plan-first"]');
      must(toggled.ok === true, `点不到「先看蓝图」开关：${JSON.stringify(toggled)}`);
      const off = await page.evaluate("var el = byTestId('plan-first'); return el === null ? null : el.checked;");
      must(off === false, `开关没有关掉：${JSON.stringify(off)}`);

      const typed = await page.evaluate(
        `return setValue('#requirement-input', ${JSON.stringify(DIRECT_REQUIREMENT)});`,
      );
      must(typed.ok === true, `需求没填进去：${JSON.stringify(typed)}`);
      must(await page.evaluate("return clickButtonByText('^生成表单$')"), "没找到「生成表单」按钮");

      await waitFor(
        async () => (await page.evaluate("return byTestId('save-draft') !== null")),
        "跳过蓝图后直接生成走完（出现「保存为草稿」）",
        30_000,
      );
      const text = await page.text();
      must(
        (await page.evaluate("return byTestId('plan-card')")) === null,
        "关掉「先看蓝图」后不应出现蓝图卡",
      );
      must(!text.includes("已确认出题计划"), "关掉「先看蓝图」后时间线不应出现蓝图确认（未发生不许演出）");
      // 注意用带冒号的那一句：开关的说明文字里也写着「不会出现蓝图对照」，
      // 只搜四个字会把说明文案误当成事件。
      must(!text.includes("实际出题与计划有差异") && !text.includes("题型、知识点和分节与计划一致"), "关掉「先看蓝图」后不应出现蓝图对照事件");
      artifacts.push(await page.screenshot("19-skip-plan.png"));
      return { planFirst: false, sawPlanCard: false };
    });

    // 15) 单题编辑（A-20 / P18）：
    // 手改第 2 题的正确项 → diff 出现「第 2 题 · 答案」→ 保存 → 其它题字节不变；
    // 再用右侧的「只改这道题」输入条跑一次建议，卡片标题写明「仅第 2 题」，采用后
    // 其余题仍不变。答案改动的判分口径由 VC13 负责，这里只验"教师点得到、看得见"。
    const singleItem = await step("修改正确选项、预览改动并只为本题生成建议", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${publish.formId}/edit`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-save') !== null")),
        "编辑器渲染出保存按钮",
        20_000,
      );

      // 左侧列表第 2 项 = Schema 下标 1（第 1 项是分节）。
      const target = await page.evaluate(`
        var list = document.querySelectorAll('section[aria-label="题目列表"] button[data-testid^="edit-item-"]');
        if (list.length < 3) return { count: list.length };
        var btn = list[1];
        btn.setAttribute('data-loop-target', '1');
        var testid = btn.getAttribute('data-testid') || '';
        return { count: list.length, testid: testid, text: (btn.textContent || '').trim(), name: btn.textContent || '' };
      `);
      must(target.count >= 3, `题目列表应至少 3 项，实际 ${String(target.count)}`);
      const itemId = target.testid.slice("edit-item-".length);
      must(itemId.length > 0, `取不到第 2 题的 id：${JSON.stringify(target)}`);

      const selected = await page.tap('[data-loop-target="1"]');
      must(selected.ok === true, `点不到第 2 题：${JSON.stringify(selected)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-item-editor') !== null")),
        "单题面板渲染",
        10_000,
      );
      await waitFor(
        async () => (await page.evaluate("return document.querySelectorAll('[data-testid$=\\\"-correct\\\"]').length > 1")),
        "选项编辑器渲染出正确项勾选",
        10_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("item-editor")));

      const fetchDetail = `return fetch(${JSON.stringify(`/api/forms/${publish.formId}`)}, { credentials: 'include' }).then(function (r) { return r.json(); });`;
      const before = await page.evaluate(fetchDetail);
      const targetIndex = before.schema.items.findIndex((item) => item.id === itemId);
      must(targetIndex === 1, `第 2 题的 Schema 下标应为 1，实际 ${String(targetIndex)}`);
      must(Array.isArray(before.schema.items[targetIndex].options), "第 2 题应当是选择题");

      const radios = await page.evaluate(`
        var inputs = document.querySelectorAll('[data-testid$="-correct"]');
        var checked = -1;
        for (var i = 0; i < inputs.length; i += 1) if (inputs[i].checked) checked = i;
        return { count: inputs.length, checked: checked };
      `);
      must(radios.count >= 2, `第 2 题应至少 2 个选项，实际 ${String(radios.count)}`);
      const nextIndex = radios.checked === 0 ? 1 : 0;
      const flipped = await page.tap(`[data-testid="edit-option-${String(nextIndex)}-correct"]`);
      must(flipped.ok === true, `点不到正确项：${JSON.stringify(flipped)}`);

      // 题号只数题目、不数分节：mock 卷第一项是分节，目标题在 Schema 下标 1，
      // 但它是第一道题，diff 必须写「第 1 题」。
      const targetOrdinal = before.schema.items
        .slice(0, targetIndex + 1)
        .filter((item) => item.type !== "section").length;
      const expectedWhere = `第 ${String(targetOrdinal)} 题 · 答案`;
      await expandEditorChanges(page);
      const diffText = await waitFor(
        async () => {
          const text = await page.evaluate(
            "var el = byTestId('edit-changes'); return el === null ? '' : el.textContent.trim();",
          );
          return text.includes(expectedWhere) ? text : null;
        },
        "diff 出现答案改动",
        10_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("item-diff")));

      const versionBeforeSave = await draftVersionOf(page);
      must(typeof versionBeforeSave === "number", "读不到保存前的草稿版本号");
      const saved = await page.tap('[data-testid="edit-save"]');
      must(saved.ok === true, `点不到保存：${JSON.stringify(saved)}`);
      const versionAfterSave = await waitFor(
        async () => {
          const n = await draftVersionOf(page);
          return typeof n === "number" && n !== versionBeforeSave ? n : null;
        },
        "保存后版本号变化",
        20_000,
      );

      const afterSave = await page.evaluate(fetchDetail);
      for (const [index, item] of before.schema.items.entries()) {
        if (index === targetIndex) continue;
        must(
          JSON.stringify(afterSave.schema.items[index]) === JSON.stringify(item),
          `手改答案后第 ${String(index + 1)} 题被改动了`,
        );
      }
      const patchedItem = afterSave.schema.items[targetIndex];
      must(
        patchedItem.answer === patchedItem.options[nextIndex].id,
        `第 2 题答案应改成第 ${String(nextIndex + 1)} 个选项，实际 ${JSON.stringify(patchedItem.answer)}`,
      );

      // 单题建议条在右侧面板顶部（与页头的整表建议条是两条，测试 id 前缀不同）。
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-item-suggest-input') !== null")),
        "单题建议输入条渲染",
        10_000,
      );
      const typed = await page.evaluate(
        "return setValue('[data-testid=\"edit-item-suggest-input\"]', '把这题的解析写清楚一点');",
      );
      must(typed.ok === true, `单题建议输入框没写进去：${JSON.stringify(typed)}`);
      const asked = await page.tap('[data-testid="edit-item-suggest-run"]');
      must(asked.ok === true, `点不到单题「生成改动建议」：${JSON.stringify(asked)}`);

      const proposal = await waitFor(
        async () => {
          const value = await page.evaluate(`
            var title = byTestId('edit-item-suggest-scope-title');
            var changes = byTestId('edit-item-suggest-changes');
            if (title === null || changes === null) return null;
            return { title: title.textContent.trim(), changes: changes.textContent.trim() };
          `);
          return value !== null && value.changes.length > 0 ? value : null;
        },
        "单题建议卡片列出改动",
        20_000,
      );
      const expectedScope = `仅第 ${String(targetOrdinal)} 题`;
      must(
        proposal.title.startsWith(expectedScope),
        `单题卡片标题应写明「${expectedScope}」，实际「${proposal.title}」`,
      );
      artifacts.push(await page.screenshot(nextArtifactName("item-suggest")));

      const versionBeforeAdopt = await draftVersionOf(page);
      const adopted = await page.tap('[data-testid="edit-item-suggest-adopt"]');
      must(adopted.ok === true, `点不到单题建议「采用」：${JSON.stringify(adopted)}`);
      await waitFor(
        async () => {
          const n = await draftVersionOf(page);
          return typeof n === "number" && n !== versionBeforeAdopt ? n : null;
        },
        "采用单题建议后版本号变化",
        20_000,
      );

      const afterAdopt = await page.evaluate(fetchDetail);
      for (const [index, item] of afterSave.schema.items.entries()) {
        if (index === targetIndex) continue;
        must(
          JSON.stringify(afterAdopt.schema.items[index]) === JSON.stringify(item),
          `单题建议采用后第 ${String(index + 1)} 题被改动了`,
        );
      }
      const stillSelected = await page.evaluate(
        "var el = document.querySelector('section[aria-label=\\\"题目列表\\\"] button[aria-current=\\\"true\\\"]'); return el === null ? null : el.getAttribute('data-testid');",
      );
      must(stillSelected === `edit-item-${itemId}`, `采用建议后应仍选中第 2 题，实际 ${JSON.stringify(stillSelected)}`);

      return {
        itemId,
        targetIndex,
        changedOption: nextIndex,
        diff: diffText.slice(0, 80),
        proposal: proposal.title,
        versions: { before: versionBeforeSave, afterSave: versionAfterSave },
      };
    });

    // 16) 覆盖缺口点击补题（2026-11-03，2026-11-15 改为「增加题目」面板）：
    // 点行上的「增加题目」→ 选中一档 → 编辑页出现「补题」面板 → 模型生成候选题 →
    // 加入草稿并保存；再从另一个知识点走手动路径，确认模板题带上了知识点与层级。
    const supplement = await step("为未考查的内容补题，分别试用自动生成和手动添加", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/dashboard/${publish.formId}`);
      await waitFor(
        async () => (await page.evaluate("return document.querySelectorAll('[data-testid^=coverage-gap-]').length > 0")),
        "覆盖缺口渲染出知识点",
        20_000,
      );
      const firstAdd = await page.evaluate(`
        var el = document.querySelector('[data-testid^="coverage-add-"]');
        return el === null ? null : el.getAttribute('data-testid');
      `);
      must(firstAdd !== null, "覆盖缺口的行上应有「增加题目」按钮");
      const openedFirst = await page.tap(`[data-testid="${firstAdd}"]`);
      must(openedFirst.ok === true, `点不到「增加题目」：${JSON.stringify(openedFirst)}`);
      await waitFor(
        async () => (await page.evaluate("return document.querySelectorAll('[data-testid^=coverage-tier-]').length > 0")),
        "「增加题目」展开五档",
        20_000,
      );
      const cell = await page.evaluate(`
        var el = document.querySelector('[data-testid^="coverage-tier-"]');
        if (el === null) return null;
        return { testid: el.getAttribute('data-testid'), label: el.getAttribute('aria-label') };
      `);
      must(cell !== null && cell.testid !== null, `取不到覆盖缺口的档位：${JSON.stringify(cell)}`);
      const prefix = "coverage-tier-";
      const rest = cell.testid.slice(prefix.length);
      const lastDash = rest.lastIndexOf("-");
      must(lastDash > 0, `档位 testid 形状不对：${cell.testid}`);
      const knowledgePoint = rest.slice(0, lastDash);
      const bloom = rest.slice(lastDash + 1);

      const clicked = await page.tap(`[data-testid="${cell.testid}"]`);
      must(clicked.ok === true, `点不到档位链接：${JSON.stringify(clicked)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-supplement') !== null")),
        "编辑页出现补题面板",
        20_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("coverage-supplement")));

      const generated = await page.tap('[data-testid="edit-supplement-generate"]');
      must(generated.ok === true, `点不到「用模型生成这题」：${JSON.stringify(generated)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-supplement-proposal') !== null")),
        "补题建议卡渲染",
        20_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("coverage-proposal")));

      const adopted = await page.tap('[data-testid="edit-supplement-adopt"]');
      must(adopted.ok === true, `点不到「加入草稿」：${JSON.stringify(adopted)}`);
      await expandEditorChanges(page);
      const diffText = await waitFor(
        async () => {
          const text = await page.evaluate(
            "var el = byTestId('edit-changes'); return el === null ? '' : el.textContent.trim();",
          );
          return text.includes("新增") ? text : null;
        },
        "加入草稿后 diff 出现新增题目",
        10_000,
      );
      const versionBefore = await draftVersionOf(page);
      const saved = await page.tap('[data-testid="edit-save"]');
      must(saved.ok === true, `点不到保存：${JSON.stringify(saved)}`);
      await waitFor(
        async () => {
          const n = await draftVersionOf(page);
          return typeof n === "number" && n !== versionBefore ? n : null;
        },
        "补题保存后版本号变化",
        20_000,
      );
      const detail = await page.evaluate(
        `return fetch(${JSON.stringify(`/api/forms/${publish.formId}`)}, { credentials: 'include' }).then(function (r) { return r.json(); });`,
      );
      const added = detail.schema.items.filter(
        (item) => item.knowledgePoint === knowledgePoint && item.bloom === bloom,
      );
      must(added.length >= 1, `保存后应有一道题落在 ${knowledgePoint} × ${bloom}`);

      // 手动路径：另一个知识点的某一档，只到「加题进草稿」为止，不保存。
      await page.goto(`${webBase}/dashboard/${publish.formId}`);
      await waitFor(
        async () => (await page.evaluate("return document.querySelectorAll('[data-testid^=coverage-gap-]').length > 0")),
        "覆盖缺口再次渲染",
        20_000,
      );
      const secondAdd = await page.evaluate(`
        var all = document.querySelectorAll('[data-testid^="coverage-add-"]');
        var pick = all.length > 1 ? all[1] : all[0];
        return pick === undefined ? null : pick.getAttribute('data-testid');
      `);
      must(secondAdd !== null, "应能拿到第二个「增加题目」按钮");
      const openedSecond = await page.tap(`[data-testid="${secondAdd}"]`);
      must(openedSecond.ok === true, `点不到第二个「增加题目」：${JSON.stringify(openedSecond)}`);
      await waitFor(
        async () => (await page.evaluate("return document.querySelectorAll('[data-testid^=coverage-tier-]').length > 0")),
        "第二个档位面板渲染",
        20_000,
      );
      const second = await page.evaluate(`
        var all = document.querySelectorAll('[data-testid^="coverage-tier-"]');
        var el = all.length > 1 ? all[all.length - 1] : all[0];
        return el === undefined ? null : el.getAttribute('data-testid');
      `);
      must(second !== null && second !== cell.testid, "应能点到另一个缺口档位");
      const clickedSecond = await page.tap(`[data-testid="${second}"]`);
      must(clickedSecond.ok === true, `点不到第二个缺口层级：${JSON.stringify(clickedSecond)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-supplement-manual') !== null")),
        "第二个补题面板渲染",
        20_000,
      );
      const manual = await page.tap('[data-testid="edit-supplement-manual"]');
      must(manual.ok === true, `点不到「手动填写这题」：${JSON.stringify(manual)}`);
      await expandEditorChanges(page);
      await waitFor(
        async () => (await page.evaluate("var el = byTestId('edit-changes'); return el !== null && el.textContent.indexOf('新增') >= 0;")),
        "手动补题后 diff 出现新增题目",
        10_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("coverage-manual")));

      return { knowledgePoint, bloom, diff: diffText.slice(0, 80), generated: true, manual: true };
    });

    // 17) AI 辅助评分（A-23）：教师逐表单开启 → 批改面板出现按钮 →
    // 点一下只拿到建议分与理由，**不会自动保存**。
    const aiGrading = await step("AI 辅助评分：逐表单开启，建议分不自动保存", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/dashboard/${publish.formId}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var el = byTestId('dash-ai-grading'); return el !== null && el.disabled === false;",
          )),
        "AI 辅助评分开关读取完设置并可点",
        20_000,
      );
      const before = await page.evaluate(
        "var el = byTestId('dash-ai-grading'); return el === null ? null : el.checked;",
      );
      must(before === false, `AI 辅助评分默认应关闭，实际 ${JSON.stringify(before)}`);
      const toggled = await page.tap('[data-testid="dash-ai-grading"]');
      must(toggled.ok === true, `点不到 AI 辅助评分开关：${JSON.stringify(toggled)}`);
      await waitFor(
        async () => (await page.evaluate("var el = byTestId('dash-ai-grading'); return el !== null && el.checked === true;")),
        "AI 辅助评分开关打开",
        10_000,
      );

      await waitFor(
        async () =>
          (await page.evaluate("return document.querySelector('[data-testid^=\"dash-grade-\"]') !== null")),
        "看板提交行渲染出批改按钮",
        20_000,
      );
      const open = await page.tap('[data-testid^="dash-grade-"]');
      must(open.ok === true, `点不到看板批改按钮：${JSON.stringify(open)}`);
      await waitFor(
        async () => (await page.evaluate("return document.querySelector('[data-testid^=grade-ai-]') !== null;")),
        "批改面板出现 AI 辅助评分按钮",
        20_000,
      );
      must((await page.evaluate(`return setValue('[data-testid^="grade-input"]', "1");`)).ok, "填写人工分失败");
      const asked = await page.tap('[data-testid^="grade-ai-"]');
      must(asked.ok === true, `点不到 AI 辅助评分：${JSON.stringify(asked)}`);
      const suggestion = await waitFor(
        async () => {
          const value = await page.evaluate(
            "var el = document.querySelector('[data-testid^=grade-ai-suggestion-]'); return el === null ? null : el.textContent.trim();",
          );
          return typeof value === "string" && value.includes("建议") ? value : null;
        },
        "出现 AI 建议分与理由",
        20_000,
      );
      must(await page.evaluate("return document.querySelector('[data-testid^=grade-input]')?.value === '1'"),
        "AI 建议覆盖了老师刚填的分数");
      const proposed = suggestion.match(/建议\s*([0-9.]+)\s*分/u)?.[1];
      must(proposed !== undefined, "没有看到建议分");
      if (proposed === "1") await page.evaluate(`return setValue('[data-testid^="grade-input"]', "2");`);
      must((await page.tap('[data-testid^="grade-apply-"]')).ok, "无法采用建议分");
      await waitFor(async () => page.evaluate(`return document.querySelector('[data-testid^=grade-input]')?.value === ${JSON.stringify(proposed)}`),
        "老师确认后才填入建议分", 10_000);
      const saved = await page.evaluate("return document.querySelector('[data-testid=grade-saved]') !== null;");
      must(saved === false, "AI 建议不应自动保存");
      artifacts.push(await page.screenshot(nextArtifactName("ai-grading")));
      return { suggestion: suggestion.slice(0, 120), autoSaved: false };
    });

    // 18) 模型设置（2026-11-03）：四个模式、端点、模型名与 Key 都在网页里改。
    // 服务进程实际切到 replay 再切回 mock；Key 提交后只以 hasApiKey 出现，
    // 输入框会被清空——「不回显」是这条步骤的核心断言。
    const llmSettings = await step("切换生成方式并确认保存后不显示密钥", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/settings`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('llm-mode') !== null")),
        "模型设置页渲染",
        20_000,
      );
      const initialMode = await page.evaluate("return byTestId('llm-mode').value");
      must(initialMode === "mock", `设置页应显示启动模式 mock，实际 ${JSON.stringify(initialMode)}`);

      const setMode = async (value) =>
        page.evaluate(`
          var el = byTestId('llm-mode');
          var setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          setter.call(el, ${JSON.stringify(value)});
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return el.value;
        `);
      const noticeText = async () =>
        page.evaluate("var el = byTestId('llm-settings-notice'); return el === null ? null : el.textContent.trim();");
      const waitApplied = async (label) =>
        waitFor(
          async () => {
            const text = await noticeText();
            return typeof text === "string" && text.includes("已应用") ? text : null;
          },
          label,
          20_000,
        );

      must((await setMode("replay")) === "replay", "下拉没切到 replay");
      const savedReplay = await page.tap('[data-testid="llm-save"]');
      must(savedReplay.ok === true, `点不到保存：${JSON.stringify(savedReplay)}`);
      const replayNotice = await waitApplied("replay 设置保存成功");
      const afterReplay = await page.evaluate(
        "return fetch('/api/settings/llm', { credentials: 'include' }).then(function (r) { return r.text(); });",
      );
      must(afterReplay.includes('"mode":"replay"'), `设置没有立即生效：${afterReplay.slice(0, 200)}`);
      must(!afterReplay.includes('"apiKey"'), `设置响应出现了 apiKey 键：${afterReplay.slice(0, 200)}`);

      const key = "browser-test-key-not-real";
      const endpointTyped = await page.evaluate(
        `return setValue('[data-testid="llm-base-url"]', ${JSON.stringify(env.LLM_BASE_URL)});`,
      );
      const modelTyped = await page.evaluate(
        `return setValue('[data-testid="llm-model"]', "browser-model");`,
      );
      const keyTyped = await page.evaluate(
        `return setValue('[data-testid="llm-api-key"]', ${JSON.stringify(key)});`,
      );
      must(
        endpointTyped.ok === true && modelTyped.ok === true && keyTyped.ok === true,
        `端点/模型/Key 没填进去：${JSON.stringify({ endpointTyped, modelTyped, keyTyped })}`,
      );
      must((await setMode("mock")) === "mock", "下拉没切回 mock");
      const savedKey = await page.tap('[data-testid="llm-save"]');
      must(savedKey.ok === true, `点不到保存：${JSON.stringify(savedKey)}`);
      await waitApplied("mock + Key 设置保存成功");

      const afterKey = await page.evaluate(
        "return fetch('/api/settings/llm', { credentials: 'include' }).then(function (r) { return r.text(); });",
      );
      must(afterKey.includes('"mode":"mock"'), `模式没有切回 mock：${afterKey.slice(0, 200)}`);
      must(afterKey.includes('"hasApiKey":true'), `Key 没有被服务端接收：${afterKey.slice(0, 200)}`);
      must(!afterKey.includes(key), "设置接口回显了 Key");
      const cleared = await page.evaluate("return byTestId('llm-api-key').value");
      must(cleared === "", `保存后 Key 输入框应清空，实际 ${JSON.stringify(cleared)}`);
      must(!(await page.text()).includes(key), "设置页面文本里出现了 Key");
      artifacts.push(await page.screenshot(nextArtifactName("llm-settings")));

      // 留空 = 保持原 Key：再存一次（不填 Key）不应把 Key 清掉。
      // 这是设置页写明的语义，也是「改端点不必重输 Key」的实现保证。
      const kept = await page.tap('[data-testid="llm-save"]');
      must(kept.ok === true, `点不到再次保存：${JSON.stringify(kept)}`);
      await waitApplied("留空保持 Key 的保存成功");
      const afterKeep = await page.evaluate(
        "return fetch('/api/settings/llm', { credentials: 'include' }).then(function (r) { return r.text(); });",
      );
      must(afterKeep.includes('"hasApiKey":true'), `留空保存不应清掉 Key：${afterKeep.slice(0, 200)}`);

      return { initialMode, replayNotice, keyEchoed: false, blankKeepsKey: true };
    });

    // 19) 参考试卷与难度编辑（P24）。mock 模式没有模型，`styleNotes` 只如实写
    // 「收到 N 字，不解析原文」；这一步验的是参考卷 → 规划 → 回执的数据链路，
    // 以及「改难度 → 题型和同步」的配平，不冒充模型提炼质量（那由真实录像与 eval 负责）。
    const referenceStep = await step("导入参考卷并调整出题计划中的难度分布", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('#requirement-input') !== null")),
        "生成页需求输入框渲染",
      );
      // `/healthz` 是异步读的：先等界面确认运行模式，再断言开关；否则读到的是「未读到模式」。
      await waitFor(
        async () => {
          const hint = await page.evaluate(
            "var el = byTestId('web-search-hint'); return el === null ? null : el.textContent.trim();",
          );
          return typeof hint === "string" && hint.includes("离线演示模式") ? hint : null;
        },
        "界面读到时运行模式为离线（mock）",
        10_000,
      );
      // 离线模式（mock/replay/record）下联网参考必须禁用并写明原因：零外呼是硬保证。
      const searchState = await page.evaluate(`
        var box = byTestId('web-search');
        var hint = byTestId('web-search-hint');
        return { disabled: box === null ? null : box.disabled, hint: hint === null ? null : hint.textContent.trim() };
      `);
      must(searchState.disabled === true, `mock 模式下联网参考必须禁用：${JSON.stringify(searchState)}`);
      must((searchState.hint ?? "").includes("离线"), `禁用原因没有说明离线：${JSON.stringify(searchState.hint)}`);

      const marker = "教师参考-OMEGA";
      const referencePath = join(runDir, "reference.docx");
      writeFileSync(referencePath, makeReferenceDocx(marker));
      const typedRequirement = await page.evaluate(
        `return setValue('#requirement-input', ${JSON.stringify(REQUIREMENT)});`,
      );
      must(typedRequirement.ok === true, `需求没填进去：${JSON.stringify(typedRequirement)}`);

      // 展开折叠区（文件输入在 details 里），再用 CDP 塞一个真实文件路径。
      await page.evaluate(
        "var input = byTestId('reference-file'); var details = input === null ? null : input.closest('details'); if (details !== null) details.open = true; return true;",
      );
      const fileSet = await page.setFiles('[data-testid="reference-file"]', [referencePath]);
      must(fileSet.ok === true, `参考卷文件没选上：${JSON.stringify(fileSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var el = byTestId('reference-ready'); return el !== null && el.textContent.indexOf('reference.docx') >= 0;",
          )),
        "参考卷上传并解析完成",
        20_000,
      );
      const referenceText = await page.evaluate(
        "var el = byTestId('reference-text'); return el === null ? '' : el.textContent.trim();",
      );
      must(
        referenceText.includes(marker) && referenceText.includes("已知函数"),
        `上传的 Word 没有提取出预期文字：${referenceText.slice(0, 120)}`,
      );
      must(await page.evaluate("return clickButtonByText('^生成表单$')"), "没找到「生成表单」按钮");
      await waitFor(
        async () => (await page.evaluate("return byTestId('plan-card') !== null")),
        "带参考卷的蓝图卡片出现",
        20_000,
      );
      const receipts = await page.evaluate(`
        var ref = byTestId('plan-reference-receipt');
        var search = byTestId('plan-search-receipt');
        return {
          reference: ref === null ? null : ref.textContent.trim(),
          search: search === null ? null : search.textContent.trim()
        };
      `);
      must((receipts.reference ?? "").includes("参考卷"), `没有参考卷回执：${JSON.stringify(receipts)}`);
      must(
        (receipts.search ?? "").includes("未启用"),
        `mock 下搜索回执应为未启用：${JSON.stringify(receipts)}`,
      );

      // 难度可编辑：基础 +1 后总题量与题型和同步增长，再改回原值（不留副作用）。
      const readDifficulty = `
        var block = byTestId('plan-difficulty');
        var inputs = block === null ? [] : Array.prototype.slice.call(block.querySelectorAll('input'));
        return {
          basic: inputs.length === 0 ? -1 : Number(inputs[0].value || 0),
          sum: inputs.reduce(function (total, input) { return total + Number(input.value || 0); }, 0)
        };
      `;
      const beforeEdit = await page.evaluate(`return (function () { ${readDifficulty} })();`);
      must(beforeEdit.basic >= 0, `蓝图里没有难度分布：${JSON.stringify(beforeEdit)}`);
      const bumped = await page.evaluate(
        `return setValue('[aria-label="基础难度数量"]', String(${String(beforeEdit.basic + 1)}));`,
      );
      must(bumped.ok === true, `难度输入框没改进去：${JSON.stringify(bumped)}`);
      await waitFor(
        async () => {
          const values = await page.evaluate(`return (function () { ${readDifficulty} })();`);
          return values.basic === beforeEdit.basic + 1 && values.sum === beforeEdit.sum + 1 ? values : null;
        },
        "改难度后题型和同步变化",
        10_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("plan-reference")));
      const restored = await page.evaluate(
        `return setValue('[aria-label="基础难度数量"]', String(${String(beforeEdit.basic)}));`,
      );
      must(restored.ok === true, `难度输入框没改回去：${JSON.stringify(restored)}`);
      await waitFor(
        async () => {
          const values = await page.evaluate(`return (function () { ${readDifficulty} })();`);
          return values.basic === beforeEdit.basic && values.sum === beforeEdit.sum ? values : null;
        },
        "难度改回原值",
        10_000,
      );

      // 界面不回显 styleNotes；直接调 API 证明它进了 plan 响应，且参考原文没被带出。
      const directText = await page.evaluate(`
        return fetch('/api/plan', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json', 'x-intentform-csrf': '1' },
          body: JSON.stringify({
            requirement: ${JSON.stringify(REQUIREMENT)},
            reference: ${JSON.stringify(referenceText)}
          })
        }).then(function (response) { return response.text(); });
      `);
      const direct = JSON.parse(directText);
      must(direct.ok === true, `直接调用规划 API 失败：${directText.slice(0, 200)}`);
      must(
        typeof direct.blueprint.styleNotes === "string" && direct.blueprint.styleNotes.length > 0,
        `plan 响应缺少 styleNotes：${directText.slice(0, 300)}`,
      );
      must(
        direct.blueprint.styleNotes.includes("参考卷"),
        `styleNotes 没有说明参考卷：${String(direct.blueprint.styleNotes)}`,
      );
      must(!directText.includes(marker), "plan 响应回显了参考卷原文");
      must(direct.searchStatus === "off", `mock 下 searchStatus 应为 off：${String(direct.searchStatus)}`);

      return {
        receipt: receipts,
        difficulty: { before: beforeEdit.basic, after: beforeEdit.basic + 1, restored: beforeEdit.basic },
        styleNotes: direct.blueprint.styleNotes.slice(0, 120),
        searchStatus: direct.searchStatus,
      };
    });

    // 20) 删除表单：破坏性操作必须二次确认；删除后列表、看板与学生链接同时消失。
    // 这条走真实点击，而不是直接调接口——「按钮藏得太深 / 确认后不跳转」只有 UI 能暴露。
    const deletedForm = await step("删除表单：二次确认后从看板消失，学生链接 404", async () => {
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/dashboard/${surveyCollection.formId}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('dash-delete') !== null")),
        "看板出现删除表单按钮",
        20_000,
      );
      const opened = await page.tap('[data-testid="dash-delete"]');
      must(opened.ok === true, `点不到删除表单：${JSON.stringify(opened)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('dash-delete-confirm') !== null")),
        "出现二次确认",
        10_000,
      );
      // 确认态本身也是证据：评审能看到按钮从「删除表单」变成「确认删除 / 取消」。
      artifacts.push(await page.screenshot(nextArtifactName("delete-confirm")));
      const cancelled = await page.tap('[data-testid="dash-delete-cancel"]');
      must(cancelled.ok === true, `点不到取消：${JSON.stringify(cancelled)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('dash-delete') !== null")),
        "取消后回到未确认态",
        10_000,
      );

      const confirmedTap = await page.tap('[data-testid="dash-delete"]');
      must(confirmedTap.ok === true, `第二次点不到删除表单：${JSON.stringify(confirmedTap)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('dash-delete-confirm') !== null")),
        "再次出现二次确认",
        10_000,
      );
      const confirmed = await page.tap('[data-testid="dash-delete-confirm"]');
      must(confirmed.ok === true, `点不到确认删除：${JSON.stringify(confirmed)}`);

      const remaining = await waitFor(
        async () => {
          const ids = await page.evaluate(
            "var select = byTestId('dash-form-select'); return select === null ? null : Array.prototype.map.call(select.options, function (option) { return option.value; });",
          );
          if (ids === null) return null;
          return ids.includes(surveyCollection.formId) ? null : ids;
        },
        "删除后表单从看板列表消失",
        20_000,
      );
      const afterText = await page.text();
      must(!afterText.includes("高二生物"), `删除后看板仍渲染问卷标题：${afterText.slice(0, 300)}`);

      // 回归：删掉当前表单后看板会选中下一份。删除按钮在同一个树位置被复用，
      // 若状态没有随表单重置，新表单的按钮会永远停在「删除中…」。
      const nextDelete = await page.evaluate(`
        var trigger = byTestId('dash-delete');
        var confirm = byTestId('dash-delete-confirm');
        return {
          trigger: trigger === null ? null : trigger.textContent.trim(),
          confirm: confirm === null ? null : confirm.textContent.trim()
        };
      `);
      must(
        nextDelete.trigger === "删除表单" && nextDelete.confirm === null,
        `删除后下一份表单仍停在忙碌/确认态：${JSON.stringify(nextDelete)}`,
      );
      artifacts.push(await page.screenshot(nextArtifactName("deleted")));

      const fill = await request("GET", `/f/${surveyCollection.slug}`);
      must(fill.status === 404, `删除后学生链接应 404，实际 ${String(fill.status)}`);
      return {
        formId: surveyCollection.formId,
        remainingForms: remaining.length,
        fillStatus: fill.status,
      };
    });

    // 21) 题目配图：编辑器上传 → 保存新草稿 → 发布 → 学生页与打印页都能看到图。
    // 这是「几何/实验题需要看图作答」的端到端证据；配图不能靠模型生成，由教师上传。
    const imageStep = await step("WebP 题图：上传、发布、学生页展示与 Word 转 PNG", async () => {
      const imagePath = join(runDir, "question-image.webp");
      writeFileSync(imagePath, QUESTION_IMAGE_WEBP);

      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${publish.formId}/edit`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-item-editor') !== null")),
        "编辑页渲染出单题面板",
        20_000,
      );
      const selected = await page.tap('[data-testid="edit-item-q_single"]');
      must(selected.ok === true, `没选中第一题：${JSON.stringify(selected)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-image-file') !== null")),
        "配图上传控件出现",
        10_000,
      );
      const fileSet = await page.setFiles('[data-testid="edit-image-file"]', [imagePath]);
      must(fileSet.ok === true, `配图文件没选上：${JSON.stringify(fileSet)}`);
      const assetId = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = document.querySelector('[data-testid^="question-image-"]');
            if (img === null || img.naturalWidth < 1) return null;
            return img.getAttribute('data-testid').replace('question-image-', '');
          `)),
        "配图上传并在编辑器里显示",
        20_000,
      );

      await waitFor(
        async () => (await page.evaluate("var b = byTestId('edit-save'); return b !== null && b.disabled === false;")),
        "保存按钮因配图改动变为可用",
        10_000,
      );
      const saved = await page.tap('[data-testid="edit-save"]');
      must(saved.ok === true, `点不到保存：${JSON.stringify(saved)}`);
      await waitFor(
        async () => (await page.text()).includes("已保存第 "),
        "配图随新草稿保存",
        20_000,
      );
      await waitFor(
        async () => (await page.evaluate("var b = byTestId('edit-publish'); return b !== null && b.disabled === false;")),
        "发布按钮可用",
        10_000,
      );
      const published = await page.tap('[data-testid="edit-publish"]');
      must(published.ok === true, `点不到发布：${JSON.stringify(published)}`);
      await waitFor(
        async () => (await page.text()).includes("已发布第 "),
        "配图版本发布成功",
        20_000,
      );

      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(`${webBase}/f/${publish.slug}`);
      const studentImage = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = document.querySelector('[data-testid^="question-image-"]');
            return img !== null && img.naturalWidth > 0 ? img.naturalWidth : null;
          `)),
        "学生页加载出配图",
        20_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("image-question")));

      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${publish.formId}/print`);
      const printImage = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = document.querySelector('[data-testid^="question-image-"]');
            return img !== null && img.naturalWidth > 0 ? img.naturalWidth : null;
          `)),
        "打印页加载出配图",
        20_000,
      );

      // Word 导出要把配图作为 media 部件带进去，而不只是页面上的 <img>。
      const downloadDir = join(runDir, "downloads-image");
      mkdirSync(downloadDir, { recursive: true });
      await page.cdp.send("Page.setDownloadBehavior", {
        behavior: "allow",
        downloadPath: downloadDir,
      });
      const docxTap = await page.tap('[data-testid="print-docx"]');
      must(docxTap.ok === true, `点不到「下载 Word」：${JSON.stringify(docxTap)}`);
      const docxName = await waitFor(
        () => {
          const name = readdirSync(downloadDir).find((entry) => entry.endsWith(".docx"));
          if (name === undefined) return null;
          return statSync(join(downloadDir, name)).size > 2_000 ? name : null;
        },
        "带配图的 Word 下载完成",
        15_000,
      );
      const docxBytes = readFileSync(join(downloadDir, docxName));
      must(
        docxBytes.toString("latin1").includes("word/media/image0.png"),
        "Word 文件没有带配图 media 部件",
      );

      must(
        docxBytes.includes(Buffer.from("89504e470d0a1a0a", "hex")),
        "上传的 WebP 应转换成 PNG 后嵌入 Word",
      );

      return {
        assetId,
        studentImageWidth: studentImage,
        printImageWidth: printImage,
        wordHasMedia: true,
      };
    });

    // 22) AI 学科配图生产闭环：缺图批量面板 → 生成预览 → 图内中文标注 → 确定性重渲染
    // → 采用合成 PNG & 配方跨会话恢复 → 不支持重画保留原图 → 手机/暗色/打印/Word 双嵌图 & 零 CSP 报错。
    const aiFigureStep = await step("批量配图、标注重绘、恢复绘图设置并发布两张图", async () => {
      const cspViolationsBefore = cspViolations.length;
      const consoleErrorsBefore = consoleErrors.length;

      // 1. 桌面视口打开编辑页
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${publish.formId}/edit`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-item-editor') !== null && byTestId('missing-figure-batch-toggle') !== null")),
        "编辑页与缺图批量面板入口渲染",
        20_000,
      );

      // 2. 缺图批量面板测试：先给缺图题 q_number 补上可识别物理题干（草稿未保存态即可驱动缺图清单），
      // 切回 q_fill 后在批量面板仅勾选 q_number 跑出 1 题候选，点跳转验证预览图载入再放弃。
      const selectNumber = await page.tap('[data-testid="edit-item-q_number"]');
      must(selectNumber.ok === true, `点不到数值题 q_number：${JSON.stringify(selectNumber)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var ed = byTestId('edit-item-editor'); return ed !== null && byTestId('edit-item-q_number')?.getAttribute('aria-current') === 'true' && byTestId('edit-stem') !== null;",
          )),
        "切到 q_number 编辑面板",
        10_000,
      );
      const batchStem = "倾角 30° 斜面上物块受力分析，求支持力大小";
      const batchStemSet = await page.evaluate(
        `return setValue('[data-testid="edit-stem"]', ${JSON.stringify(batchStem)});`,
      );
      must(batchStemSet.ok === true, `设置 q_number 题干失败：${JSON.stringify(batchStemSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `var el = byTestId('edit-stem'); return el !== null && el.value === ${JSON.stringify(batchStem)};`,
          )),
        "q_number 临时题干写入受控输入框",
        10_000,
      );

      const selectFillBeforeBatch = await page.tap('[data-testid="edit-item-q_fill"]');
      must(selectFillBeforeBatch.ok === true, `点不到填空题 q_fill：${JSON.stringify(selectFillBeforeBatch)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var ed = byTestId('edit-item-editor'); return ed !== null && byTestId('edit-item-q_fill')?.getAttribute('aria-current') === 'true';",
          )),
        "切到 q_fill 以验证批量面板跳转",
        10_000,
      );

      const batchToggleOpen = await page.tap('[data-testid="missing-figure-batch-toggle"]');
      must(batchToggleOpen.ok === true, `点不到缺图批量展开按钮：${JSON.stringify(batchToggleOpen)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "return byTestId('missing-figure-batch-panel') !== null && byTestId('missing-figure-batch-run') !== null;",
          )),
        "缺图批量面板展开",
        10_000,
      );

      const batchCheckboxes = await page.evaluate(`
        return Array.prototype.map.call(
          document.querySelectorAll('[data-testid^="missing-figure-check-"]'),
          function (el) {
            var testid = el.getAttribute('data-testid') || '';
            return {
              itemId: testid.slice('missing-figure-check-'.length),
              checked: el.checked === true,
              disabled: el.disabled === true,
            };
          }
        );
      `);
      must(batchCheckboxes.length >= 1, "缺图批量面板应至少列出 1 道缺图题");
      must(
        !batchCheckboxes.some((entry) => entry.itemId === "q_single"),
        `已配图的 q_single 不应出现在缺图清单中：${JSON.stringify(batchCheckboxes)}`,
      );
      const initialBatchChecked = batchCheckboxes.filter((entry) => entry.checked).length;
      must(
        initialBatchChecked <= 5,
        `缺图批量默认勾选数应 <= 5，实际 ${String(initialBatchChecked)}`,
      );
      must(
        batchCheckboxes.some((entry) => entry.itemId === "q_number"),
        `缺图清单中找不到 q_number：${JSON.stringify(batchCheckboxes)}`,
      );

      for (const entry of batchCheckboxes) {
        if (entry.itemId !== "q_number" && entry.checked) {
          const unchecked = await page.tap(`[data-testid="missing-figure-check-${entry.itemId}"]`);
          must(unchecked.ok === true, `取消勾选 ${entry.itemId} 失败：${JSON.stringify(unchecked)}`);
        }
      }
      const qNumberChecked = await page.evaluate(
        "var el = byTestId('missing-figure-check-q_number'); return el !== null && el.checked === true;",
      );
      if (!qNumberChecked) {
        const checked = await page.tap('[data-testid="missing-figure-check-q_number"]');
        must(checked.ok === true, `勾选 q_number 失败：${JSON.stringify(checked)}`);
      }
      await waitFor(
        async () =>
          (await page.evaluate(
            "var el = byTestId('missing-figure-selected-count'); return el !== null && el.textContent.indexOf('已选 1 / 5') >= 0;",
          )),
        "缺图批量面板仅选中 1 题（q_number）",
        10_000,
      );

      const batchRunTap = await page.tap('[data-testid="missing-figure-batch-run"]');
      must(batchRunTap.ok === true, `点不到批量生成候选按钮：${JSON.stringify(batchRunTap)}`);
      await waitFor(
        async () =>
          (await page.evaluate(`
            var ready = byTestId('missing-figure-ready-count');
            var status = byTestId('missing-figure-status-q_number');
            return ready !== null &&
              ready.textContent.trim() === '已备好 1 题配图' &&
              status !== null &&
              status.textContent.trim() === '查看配图';
          `)),
        "批量生成 q_number 状态变为已出图且就绪计数更新",
        20_000,
      );

      const batchJumpTap = await page.tap('[data-testid="missing-figure-jump-q_number"]');
      must(batchJumpTap.ok === true, `点不到缺图跳转按钮 q_number：${JSON.stringify(batchJumpTap)}`);
      const batchPreviewWidth = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = byTestId('figure-preview-img');
            if (img === null) return null;
            var src = img.getAttribute('src') || '';
            return src.indexOf('data:image/svg+xml') === 0 && img.complete && img.naturalWidth > 0
              ? img.naturalWidth
              : null;
          `)),
        "从批量面板跳转 q_number 后候选预览图显示",
        15_000,
      );

      const batchDiscardTap = await page.tap('[data-testid="figure-discard"]');
      must(batchDiscardTap.ok === true, `点不到批量候选放弃按钮：${JSON.stringify(batchDiscardTap)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('figure-ready') === null")),
        "放弃批量候选后预览区收起",
        10_000,
      );
      const expectBatchCleared = async (message) => {
        await waitFor(async () => page.evaluate(`
          var button = byTestId("missing-figure-status-q_number");
          return button?.textContent.trim() === "待生成" && byTestId("figure-ready") === null;
        `), message, 10_000);
      };
      await expectBatchCleared("放弃配图后同步清空批量结果");
      must((await page.tap('[data-testid="missing-figure-batch-run"]')).ok, "无法再次生成批量配图");
      await waitFor(async () => page.evaluate("return byTestId('figure-preview-img')?.naturalWidth > 0"),
        "重新生成的配图可查看", 15_000);
      const revised = await page.evaluate(`return setValue('[data-testid="edit-stem"]', "求圆的面积。");`);
      must(revised.ok, "改写配图题题干失败");
      await expectBatchCleared("改题后旧配图不再显示");
      for (const id of ["q_fill", "q_number"]) {
        must((await page.tap(`[data-testid="edit-item-${id}"]`)).ok, "切换题目失败");
        await waitFor(async () => page.evaluate(`return byTestId("edit-item-${id}")?.getAttribute("aria-current") === "true"`),
          "核对切换后的题目", 10_000);
      }
      await expectBatchCleared("切换题目再回到原题时不会载入旧配图");
      const clearNumberDraft = await page.tap('[data-testid="edit-item-clear"]');
      must(clearNumberDraft.ok === true, `还原 q_number 临时草稿失败：${JSON.stringify(clearNumberDraft)}`);
      await waitFor(
        async () =>
          (await page.evaluate("var b = byTestId('edit-item-clear'); return b !== null && b.disabled === true;")),
        "q_number 临时题干草稿已清空",
        10_000,
      );
      const batchToggleClose = await page.tap('[data-testid="missing-figure-batch-toggle"]');
      must(batchToggleClose.ok === true, `收起缺图批量面板失败：${JSON.stringify(batchToggleClose)}`);

      // 3. 在 q_fill 上生成二次函数预览 → 添加图内中文标注 → 修改 alt → 确定性重渲染（/figure/render）
      const selectFill = await page.tap('[data-testid="edit-item-q_fill"]');
      must(selectFill.ok === true, `点不到 q_fill：${JSON.stringify(selectFill)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var ed = byTestId('edit-item-editor'); return ed !== null && byTestId('edit-item-q_fill')?.getAttribute('aria-current') === 'true' && byTestId('figure-intent') !== null;",
          )),
        "切到 q_fill 并渲染配图面板",
        10_000,
      );

      const editorChecks = await checkEditableFigures({
        page, must, waitFor, artifacts, desktop:DESKTOP_VIEWPORT, mobile:MOBILE_VIEWPORT,
      });
      const intentText = "二次函数 y=(x-2)^2+3，标出顶点与对称轴";
      const intentSet = await page.evaluate(
        `return setValue('[data-testid="figure-intent"]', ${JSON.stringify(intentText)});`,
      );
      must(intentSet.ok === true, `填入配图意图失败：${JSON.stringify(intentSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `var el = byTestId('figure-intent'); return el !== null && el.value === ${JSON.stringify(intentText)};`,
          )),
        "配图意图进入受控输入框",
        10_000,
      );

      const genTap = await page.tap('[data-testid="figure-generate"]');
      must(genTap.ok === true, `点不到「AI 生成配图」：${JSON.stringify(genTap)}`);
      const initialPreviewWidth = await waitFor(
        async () =>
          (await page.evaluate(`
            var ready = byTestId('figure-ready');
            var img = byTestId('figure-preview-img');
            if (ready === null || img === null) return null;
            var src = img.getAttribute('src') || '';
            return src.indexOf('data:image/svg+xml') === 0 && img.complete && img.naturalWidth > 0
              ? img.naturalWidth
              : null;
          `)),
        "AI 配图预览就绪（data:image/svg+xml 且 naturalWidth > 0）",
        20_000,
      );

      const openAnnDetailsTap = await page.tap('[data-testid="figure-annotations-details"] > summary');
      must(openAnnDetailsTap.ok === true, `点不到图内标注折叠区：${JSON.stringify(openAnnDetailsTap)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "var d = byTestId('figure-annotations-details'); return d !== null && d.open === true;",
          )),
        "图内标注折叠区已展开",
        5_000,
      );

      const addAnnTap = await page.tap('[data-testid="figure-annotation-add"]');
      must(addAnnTap.ok === true, `点不到「+ 添加标注」：${JSON.stringify(addAnnTap)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('figure-annotation-text-0') !== null")),
        "图内标注第 1 行输入框出现",
        10_000,
      );
      const annText = "对称轴 x=2";
      const annSet = await page.evaluate(
        `return setValue('[data-testid="figure-annotation-text-0"]', ${JSON.stringify(annText)});`,
      );
      must(annSet.ok === true, `填写图内中文标注失败：${JSON.stringify(annSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(`
            var ov = byTestId('figure-annotation-overlay-0');
            if (ov === null) return false;
            var rect = ov.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && (ov.textContent || '').trim() === ${JSON.stringify(annText)};
          `)),
        "图内标注叠加层可见且显示「对称轴 x=2」",
        10_000,
      );

      const customAlt = "二次函数抛物线示意图";
      const altSet = await page.evaluate(
        `return setValue('[data-testid="figure-alt"]', ${JSON.stringify(customAlt)});`,
      );
      must(altSet.ok === true, `修改 alt 失败：${JSON.stringify(altSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `var el = byTestId('figure-alt'); return el !== null && el.value === ${JSON.stringify(customAlt)};`,
          )),
        "alt 文案已更新",
        10_000,
      );

      const rerenderTap = await page.tap('[data-testid="figure-rerender"]');
      must(rerenderTap.ok === true, `点不到「更新预览」：${JSON.stringify(rerenderTap)}`);
      const rerenderPreviewWidth = await waitFor(
        async () =>
          (await page.evaluate(`
            var btn = byTestId('figure-rerender');
            var srcBadge = byTestId('figure-source');
            var img = byTestId('figure-preview-img');
            var ov = byTestId('figure-annotation-overlay-0');
            if (btn === null || btn.disabled || srcBadge !== null || img === null || ov === null) return null;
            var src = img.getAttribute('src') || '';
            if (src.indexOf('data:image/svg+xml') !== 0 || !img.complete || img.naturalWidth <= 0) return null;
            if ((ov.textContent || '').trim() !== ${JSON.stringify(annText)}) return null;
            return img.naturalWidth;
          `)),
        "确定性重渲染（/figure/render）完成且预览图与标注完好",
        20_000,
      );

      // 4. 采用合成 PNG → 保存新草稿 → 刷新编辑页 → 跨会话配方恢复 → 放弃并保留已采用 PNG
      const adoptTap = await page.tap('[data-testid="figure-adopt"]');
      must(adoptTap.ok === true, `点不到「采用配图」：${JSON.stringify(adoptTap)}`);
      const aiAssetId = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = document.querySelector('[data-testid^="question-image-"]');
            var recipe = byTestId('figure-saved-recipe');
            if (img === null || recipe === null) return null;
            if (!img.complete || img.naturalWidth <= 0) return null;
            return (img.getAttribute('data-testid') || '').replace('question-image-', '');
          `)),
        "采用配图后出现合成 PNG 与已保存配方提示",
        20_000,
      );
      must(
        aiAssetId !== "" && aiAssetId !== imageStep.assetId,
        `AI 配图 assetId 应独立于 Step 21 上传图，实际 ${JSON.stringify(aiAssetId)}`,
      );

      const versionBeforeSave = await draftVersionOf(page);
      await waitFor(
        async () => (await page.evaluate("var b = byTestId('edit-save'); return b !== null && b.disabled === false;")),
        "保存按钮因采用 AI 配图变为可用",
        10_000,
      );
      const saveTap = await page.tap('[data-testid="edit-save"]');
      must(saveTap.ok === true, `点不到「保存为新草稿」：${JSON.stringify(saveTap)}`);
      const versionAfterSave = await waitFor(
        async () => {
          const n = await draftVersionOf(page);
          const hasNotice = (await page.text()).includes("已保存第 ");
          return hasNotice && typeof n === "number" && (versionBeforeSave === null || n > versionBeforeSave)
            ? n
            : null;
        },
        "AI 配图保存为新草稿",
        20_000,
      );

      // 重新加载编辑页，验证跨会话配方持久化与一键恢复
      await page.goto(`${webBase}/forms/${publish.formId}/edit`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('edit-item-editor') !== null")),
        "刷新后编辑页重新渲染",
        20_000,
      );
      const reselectFill = await page.tap('[data-testid="edit-item-q_fill"]');
      must(reselectFill.ok === true, `刷新后点不到 q_fill：${JSON.stringify(reselectFill)}`);
      await waitFor(
        async () =>
          (await page.evaluate(`
            var ed = byTestId('edit-item-editor');
            var recipe = byTestId('figure-saved-recipe');
            var img = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)});
            return ed !== null && byTestId('edit-item-q_fill')?.getAttribute('aria-current') === 'true' && recipe !== null && img !== null;
          `)),
        "刷新后 q_fill 仍展示上次配方提示与已保存配图",
        20_000,
      );

      const restoreTap = await page.tap('[data-testid="figure-restore-recipe"]');
      must(restoreTap.ok === true, `点不到「恢复配方重画」：${JSON.stringify(restoreTap)}`);
      await waitFor(
        async () =>
          (await page.evaluate(`
            var ready = byTestId('figure-ready');
            var img = byTestId('figure-preview-img');
            var ov = byTestId('figure-annotation-overlay-0');
            if (ready === null || img === null || ov === null) return false;
            var src = img.getAttribute('src') || '';
            return src.indexOf('data:image/svg+xml') === 0 &&
              img.complete &&
              img.naturalWidth > 0 &&
              (ov.textContent || '').trim() === ${JSON.stringify(annText)};
          `)),
        "跨会话恢复配方后重建候选图与图内中文标注",
        20_000,
      );

      const discardRestoredTap = await page.tap('[data-testid="figure-discard"]');
      must(discardRestoredTap.ok === true, `点不到恢复后的「放弃」：${JSON.stringify(discardRestoredTap)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('figure-ready') === null")),
        "收起恢复的候选预览",
        10_000,
      );
      const imageAfterDiscard = await page.evaluate(`
        var img = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)});
        return img !== null && img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0;
      `);
      must(imageAfterDiscard > 0, "收起候选后原已采用配图应完好保留");

      // 5. 重画触发 unsupported（真人照片），验证原图完好保留
      const unsupportedIntent = "画一张真人照片";
      const unsupportedSet = await page.evaluate(
        `return setValue('[data-testid="figure-intent"]', ${JSON.stringify(unsupportedIntent)});`,
      );
      must(unsupportedSet.ok === true, `填入 unsupported 意图失败：${JSON.stringify(unsupportedSet)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `var el = byTestId('figure-intent'); return el !== null && el.value === ${JSON.stringify(unsupportedIntent)};`,
          )),
        "unsupported 意图进入受控输入框",
        10_000,
      );
      const unsupportedGenTap = await page.tap('[data-testid="figure-generate"]');
      must(unsupportedGenTap.ok === true, `点不到重画按钮：${JSON.stringify(unsupportedGenTap)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('figure-unsupported') !== null")),
        "触发 unsupported 提示卡片",
        20_000,
      );
      const imageAfterUnsupported = await page.evaluate(`
        var img = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)});
        return img !== null && img.complete && img.naturalWidth > 0 ? img.naturalWidth : 0;
      `);
      must(imageAfterUnsupported > 0, "重画触发 unsupported 后原图必须完好保留");

      // 6. 发布 → 编辑器截图 → 手机窄屏 → 暗色主题 → 打印 & Word 嵌图（2 张真实图片）
      await waitFor(
        async () => (await page.evaluate("var b = byTestId('edit-publish'); return b !== null && b.disabled === false;")),
        "发布按钮变为可用",
        10_000,
      );
      const publishTap = await page.tap('[data-testid="edit-publish"]');
      must(publishTap.ok === true, `点不到编辑器「发布」：${JSON.stringify(publishTap)}`);
      await waitFor(
        async () => (await page.text()).includes("已发布第 "),
        "含 AI 配图的新版本发布成功",
        20_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("ai-figure-editor")));

      // 手机窄屏学生端（浅色 + 暗色）
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(`${webBase}/f/${publish.slug}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `return byTestId(${JSON.stringify(`question-image-${aiAssetId}`)}) !== null;`,
          )),
        "手机学生页渲染出 AI 配图元素",
        20_000,
      );
      await page.evaluate(
        `var el = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)}); if (el !== null) el.scrollIntoView({ block: 'center' });`,
      );
      const studentLightImage = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)});
            if (img === null || !img.complete || img.naturalWidth <= 0) return null;
            return { width: img.naturalWidth, alt: img.getAttribute('alt') || '' };
          `)),
        "手机学生页浅色模式加载出 AI 配图",
        20_000,
      );
      must(
        studentLightImage.alt.includes(customAlt),
        `学生页 AI 配图 alt 应包含「${customAlt}」，实际 ${JSON.stringify(studentLightImage.alt)}`,
      );

      await page.emulateMedia({ colorScheme: "dark" });
      await waitFor(
        async () => (await page.evaluate("return document.documentElement.dataset.theme === 'dark'")),
        "手机学生页切到暗色主题",
        10_000,
      );
      await page.evaluate(
        `var el = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)}); if (el !== null) el.scrollIntoView({ block: 'center' });`,
      );
      const studentDarkWidth = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)});
            return img !== null && img.complete && img.naturalWidth > 0 ? img.naturalWidth : null;
          `)),
        "手机学生页暗色主题下 AI 配图仍完好可见",
        10_000,
      );
      artifacts.push(await page.screenshot(nextArtifactName("ai-figure-student-mobile")));
      await page.emulateMedia({});
      await waitFor(
        async () => (await page.evaluate("return document.documentElement.dataset.theme === 'light'")),
        "手机学生页恢复浅色主题",
        10_000,
      );

      // 切回桌面视口：打印页与 Word 导出（含 Step 21 与 Step 22 共 2 张真实图片）
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${publish.formId}/print`);
      await waitFor(
        async () =>
          (await page.evaluate(
            `return byTestId(${JSON.stringify(`question-image-${aiAssetId}`)}) !== null;`,
          )),
        "打印页渲染出 AI 配图元素",
        20_000,
      );
      await page.evaluate(
        `var el = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)}); if (el !== null) el.scrollIntoView({ block: 'center' });`,
      );
      const printAiImage = await waitFor(
        async () =>
          (await page.evaluate(`
            var img = byTestId(${JSON.stringify(`question-image-${aiAssetId}`)});
            if (img === null || !img.complete || img.naturalWidth <= 0) return null;
            return {
              width: img.naturalWidth,
              totalImages: document.querySelectorAll('[data-testid^="question-image-"]').length,
            };
          `)),
        "打印页加载出 AI 配图",
        20_000,
      );
      must(
        printAiImage.totalImages >= 2,
        `打印页应同时包含 Step 21 与 Step 22 两张配图，实际 ${String(printAiImage.totalImages)}`,
      );

      const downloadDir = join(runDir, "downloads-ai-figure");
      mkdirSync(downloadDir, { recursive: true });
      await page.cdp.send("Page.setDownloadBehavior", {
        behavior: "allow",
        downloadPath: downloadDir,
      });
      const docxTap = await page.tap('[data-testid="print-docx"]');
      must(docxTap.ok === true, `点不到「下载 Word」：${JSON.stringify(docxTap)}`);
      const docxName = await waitFor(
        () => {
          const name = readdirSync(downloadDir).find((entry) => entry.endsWith(".docx"));
          if (name === undefined) return null;
          return statSync(join(downloadDir, name)).size > 2_000 ? name : null;
        },
        "含两张配图的 Word 下载完成",
        15_000,
      );
      const docxLatin1 = readFileSync(join(downloadDir, docxName)).toString("latin1");
      must(
        docxLatin1.includes("word/media/image0.png") && docxLatin1.includes("word/media/image1.png"),
        "Word 文件应同时包含 word/media/image0.png 与 word/media/image1.png 两张嵌图",
      );

      const step22CspViolations = cspViolations.slice(cspViolationsBefore);
      must(
        step22CspViolations.length === 0,
        `Step 22 期间出现 CSP 违规（${String(step22CspViolations.length)} 条）：${JSON.stringify(step22CspViolations)}`,
      );

      return {
        batchPreviewWidth,
        editorChecks,
        initialPreviewWidth,
        rerenderPreviewWidth,
        assetId: aiAssetId,
        versionAfterSave,
        recipeRestored: true,
        unsupportedPreservedOriginal: true,
        studentLightWidth: studentLightImage.width,
        studentAlt: studentLightImage.alt,
        studentDarkWidth,
        printAiImageWidth: printAiImage.width,
        printImageCount: printAiImage.totalImages,
        wordHasSecondMedia: true,
        cspViolations: step22CspViolations.length,
        consoleErrorsInStep: consoleErrors.length - consoleErrorsBefore,
      };
    });

    const itemBlueprintStep = await step("补全逐题设置，核对题型、分值和配图", async () => {
      const cspViolationsBefore = cspViolations.length;
      const consoleErrorsBefore = consoleErrors.length;
      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/`);
      await waitFor(
        async () => (await page.evaluate("return bySelector('#requirement-input') !== null")),
        "逐题蓝图步骤：需求输入框渲染",
      );
      const specReq =
        "出一份初二数学《二次函数》随堂测，5 道题：2 道单选、1 道填空、1 道数值、1 道简答，共 25 分，每题 5 分。";
      const typed = await page.evaluate(
        `return setValue('#requirement-input', ${JSON.stringify(specReq)});`,
      );
      must(typed.ok === true, `逐题蓝图需求未填进输入框：${JSON.stringify(typed)}`);
      must(
        await page.evaluate("return clickButtonByText('^生成表单$')"),
        "逐题蓝图步骤：点不到「生成表单」",
      );
      await waitFor(
        async () => (await page.evaluate("return byTestId('plan-card') !== null")),
        "逐题蓝图步骤：蓝图卡片出现",
        20_000,
      );

      const addSpecsTap = await page.tap('[data-testid="plan-items-add"]');
      must(addSpecsTap.ok === true, `点不到「补全逐题规格」：${JSON.stringify(addSpecsTap)}`);
      await waitFor(
        async () =>
          (await page.evaluate(
            "return document.querySelectorAll('[data-testid=plan-item]').length === 5;",
          )),
        "补全后出现 5 条逐题规格行",
        10_000,
      );

      // 补全骨架默认关键动作为空，必须提示缺失且确认按钮禁用
      const initialGuard = await page.evaluate(`
        var issues = byTestId('plan-issues');
        var confirm = byTestId('plan-confirm');
        return {
          issuesText: issues === null ? '' : issues.textContent,
          disabled: confirm === null ? null : confirm.disabled
        };
      `);
      must(
        initialGuard.disabled === true && initialGuard.issuesText.includes("第 1 题：请写清学生需要完成的步骤"),
        `关键动作留空时应点名提示并禁用确认按钮：${JSON.stringify(initialGuard)}`,
      );

      // 逐题填入关键动作，并给第 1 题填写带空格的材料要求（验证输入空格不被吞掉）
      const actions = [
        "直接口算加法结果",
        "辨别错误算式并改错",
        "从等式反推未知数",
        "求算术平方根数值",
        "分点写出一份课堂建议并说明依据",
      ];
      for (let i = 0; i < actions.length; i += 1) {
        const selector = `[aria-label="第 ${String(i + 1)} 题解题步骤"]`;
        const filled = await page.evaluate(
          `return setValue(${JSON.stringify(selector)}, ${JSON.stringify(actions[i])});`,
        );
        must(filled.ok === true, `第 ${String(i + 1)} 题关键动作填写失败：${JSON.stringify(filled)}`);
      }

      await page.evaluate(`
        var firstItem = document.querySelector('[data-testid=plan-item]');
        var details = firstItem === null ? null : firstItem.querySelector('details');
        if (details !== null) details.open = true;
      `);
      const materialSelector = '[aria-label="第 1 题材料要求"]';
      const typingWithSpaces = await page.evaluate(
        `return setValue(${JSON.stringify(materialSelector)}, "抛物线 y=x^2 交点 示意图 ");`,
      );
      must(
        typingWithSpaces.ok === true && typingWithSpaces.value === "抛物线 y=x^2 交点 示意图 ",
        `材料要求输入空格时不应被立即吞掉：${JSON.stringify(typingWithSpaces)}`,
      );
      await page.evaluate(`
        var el = bySelector(${JSON.stringify(materialSelector)});
        if (el !== null) { el.focus(); el.blur(); }
      `);
      const materialBlur = await waitFor(
        async () => {
          const value = await page.evaluate(
            `var el = bySelector(${JSON.stringify(materialSelector)}); return el === null ? null : el.value;`,
          );
          return value === "抛物线 y=x^2 交点 示意图" ? value : null;
        },
        "材料要求 blur 后应只去除首尾空白并保留中间空格",
        10_000,
      );
      must(materialBlur === "抛物线 y=x^2 交点 示意图", "材料要求 blur 检查失败");

      const pitfallSelector = '[aria-label="第 1 题常见错因"]';
      const pitfallWithSpaces = await page.evaluate(
        `return setValue(${JSON.stringify(pitfallSelector)}, "  常见错因  ");`,
      );
      must(
        pitfallWithSpaces.ok === true && pitfallWithSpaces.value === "  常见错因  ",
        `常见错因输入空格时不应被立即吞掉：${JSON.stringify(pitfallWithSpaces)}`,
      );
      await page.evaluate(`
        var el = bySelector(${JSON.stringify(pitfallSelector)});
        if (el !== null) { el.focus(); el.blur(); }
      `);
      await waitFor(
        async () => {
          const value = await page.evaluate(
            `var el = bySelector(${JSON.stringify(pitfallSelector)}); return el === null ? null : el.value;`,
          );
          return value === "常见错因" ? true : null;
        },
        "常见错因 blur 后应去除首尾空白",
        10_000,
      );
      await page.evaluate(`return setValue(${JSON.stringify(pitfallSelector)}, "   ");`);
      await page.evaluate(`
        var el = bySelector(${JSON.stringify(pitfallSelector)});
        if (el !== null) { el.focus(); el.blur(); }
      `);
      await waitFor(
        async () => {
          const value = await page.evaluate(
            `var el = bySelector(${JSON.stringify(pitfallSelector)}); return el === null ? null : el.value;`,
          );
          return value === "" ? true : null;
        },
        "常见错因全空白 blur 后应清空",
        10_000,
      );

      await waitFor(
        async () =>
          (await page.evaluate(
            "return byTestId('plan-issues') === null && byTestId('plan-confirm') !== null && !byTestId('plan-confirm').disabled;",
          )),
        "补齐关键动作后蓝图自洽且确认按钮恢复可用",
        10_000,
      );

      // 临时改第 1 题分值为 7，验证总分不一致拦截，再恢复原分值
      const scoreSelector = '[aria-label="第 1 题分值"]';
      const originalScore = await page.evaluate(
        `var el = bySelector(${JSON.stringify(scoreSelector)}); return el === null ? '4' : el.value;`,
      );
      await page.evaluate(`return setValue(${JSON.stringify(scoreSelector)}, "7");`);
      await waitFor(
        async () =>
          (await page.evaluate(`
            var issues = byTestId('plan-issues');
            var confirm = byTestId('plan-confirm');
            return issues !== null && issues.textContent.includes('分值合计') && confirm !== null && confirm.disabled;
          `)),
        "改第 1 题分值制造总分不一致时应阻断并提示分值合计",
        10_000,
      );
      await page.evaluate(
        `return setValue(${JSON.stringify(scoreSelector)}, ${JSON.stringify(originalScore)});`,
      );
      await waitFor(
        async () =>
          (await page.evaluate(
            "return byTestId('plan-issues') === null && byTestId('plan-confirm') !== null && !byTestId('plan-confirm').disabled;",
          )),
        "恢复原分值后确认按钮恢复可点",
        10_000,
      );

      const confirmTap = await page.tap('[data-testid="plan-confirm"]');
      must(confirmTap.ok === true, `逐题蓝图步骤：点不到确认生成：${JSON.stringify(confirmTap)}`);
      await waitFor(
        async () => (await page.evaluate("return byTestId('save-draft') !== null")),
        "逐题蓝图生成完成",
        30_000,
      );

      const teacherPreview = await waitFor(
        async () =>
          (await page.evaluate(`
            var cmp = byTestId('blueprint-compare-items');
            var mismatch = byTestId('blueprint-item-mismatch-q_short');
            var mat = byTestId('preview-material-status-q_single');
            if (cmp === null || mismatch === null || mat === null) return null;
            if (!mat.textContent.includes('未使用原计划中的材料') || !mat.textContent.includes('与计划不同')) return null;
            return {
              compareItems: cmp.textContent.trim(),
              shortMismatch: mismatch.textContent.trim(),
              materialStatus: mat.textContent.trim(),
              hasGenerateButton: byTestId('preview-material-generate-q_single') !== null,
              hasFigureCard: byTestId('preview-figure-card-q_single') !== null,
              hasFigureImage: byTestId('preview-figure-image-q_single') !== null
            };
          `)),
        "教师视角显示逐题兑现、第 5 题偏差与第 1 题与计划不同停用材料继承提示",
        15_000,
      );
      must(
        teacherPreview.compareItems.includes("题与计划不同") &&
          teacherPreview.compareItems.includes("第 1 题") && !teacherPreview.compareItems.includes("q_single") &&
          teacherPreview.shortMismatch.includes("第 5 题") &&
          !teacherPreview.shortMismatch.includes("q_short") && teacherPreview.shortMismatch.includes("与计划不同") &&
          teacherPreview.materialStatus.includes("未使用原计划中的材料") &&
          teacherPreview.hasGenerateButton === false &&
          teacherPreview.hasFigureCard === false &&
          teacherPreview.hasFigureImage === false,
        `教师视角逐题偏差定位或材料隔离守卫未完整兑现：${JSON.stringify(teacherPreview)}`,
      );

      await page.evaluate("var el = byTestId('blueprint-compare'); if (el !== null) el.scrollIntoView({ block: 'start' });");
      artifacts.push(await page.screenshot(nextArtifactName("item-blueprint")));

      // 切换学生视角：逐题偏差、蓝图对照、材料状态标记必须彻底隐藏（零泄漏）
      must(
        await page.evaluate("return clickButtonByText('^学生视角$')"),
        "逐题蓝图步骤：切不到「学生视角」",
      );
      const studentClean = await waitFor(
        async () =>
          (await page.evaluate(`
            return byTestId('blueprint-compare') === null &&
              byTestId('blueprint-item-mismatch-q_short') === null &&
              byTestId('preview-material-status-q_single') === null &&
              byTestId('preview-figure-card-q_single') === null;
          `)),
        "学生视角彻底隐藏蓝图对照、逐题偏差与材料状态",
        10_000,
      );
      must(studentClean === true, "学生视角下不得出现蓝图偏差或材料状态标记");

      const stepCspViolations = cspViolations.slice(cspViolationsBefore);
      must(
        stepCspViolations.length === 0,
        `逐题蓝图步骤出现 CSP 违规：${JSON.stringify(stepCspViolations)}`,
      );
      return {
        ...teacherPreview,
        studentHidden: true,
        cspViolations: stepCspViolations.length,
        consoleErrorsInStep: consoleErrors.length - consoleErrorsBefore,
      };
    });

    const multipleBlanks = await step("手机逐空作答、定位漏填、判分与教师导出", async () => {
      const title = "分数和最简比";
      const schema = {
        meta: { title, version: 1, kind: "quiz", totalScore: 6, objectives: [] },
        items: [
          { id: "intro", type: "section", title: "计算" },
          { id: "fraction", type: "fill", title: "用分数写出 3 除以 6 的值，再写出 4 比 6 的最简整数比。",
            required: true, score: 6, answer: ["1/2", "2:3"], fillModes: ["fraction", "simplestRatio"],
            explanation: "教师用约分说明" },
        ],
      };
      const created = await request("POST", "/api/forms", { cookie, json: { title, kind: "quiz", schema } });
      must(created.status === 201, `无法创建双空题（${created.status}）`);
      const path = `/api/forms/${created.json.form.id}`;
      const published = await request("POST", `${path}/publish`, { cookie, json: { versionId: created.json.version.id } });
      must(published.status === 200, "双空题发布失败");
      const url = `/f/${published.json.slug}`;
      const view = await request("GET", url);
      must(view.status === 200 && view.json.form.items[1].blankCount === 2 &&
        !/fillModes|simplestRatio|1\/2|2:3|教师用约分说明|explanation|reviewPlan/u.test(view.text),
        "学生应收到空数，不能收到评分信息或答案");
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(webBase + url);
      await waitFor(async () => page.evaluate("return byTestId('fill-fraction-blank-2') !== null"), "呈现两个输入框");
      must(await page.evaluate(`return document.querySelectorAll('[data-testid^="fill-fraction-blank-"]').length === 2 &&
        document.documentElement.scrollWidth <= window.innerWidth;`), "双空题数量或手机页面宽度有误");
      const first = await page.evaluate(`return setValue('[data-testid="fill-fraction-blank-1"]', "3/6");`);
      must(first.ok && first.value === "3/6", "分数斜杠被错误分隔");
      must((await page.tap('[data-testid="fill-submit"]')).ok, "无法提交部分答案");
      await waitFor(async () => page.evaluate("return byTestId('fill-missing-fraction') !== null"), "提示第二空未填");
      must((await page.tap('[data-testid="fill-missing-fraction"] button')).ok, "无法跳到漏填题");
      must(await page.evaluate(`return document.activeElement === byTestId("fill-fraction-blank-2") &&
        byTestId("fill-fraction-blank-1").value === "3/6";`), "漏答定位应聚焦第二空并保留第一空");
      const second = await page.evaluate(`return setValue('[data-testid="fill-fraction-blank-2"]', "2:3");`);
      must(second.ok && second.value === "2:3", "最简比被错误拆开");
      await waitFor(async () => page.evaluate("return byTestId('fill-missing') === null"), "补答后消除漏答提示");
      artifacts.push(await page.screenshot("46-two-blanks.png"));
      must((await page.tap('[data-testid="fill-submit"]')).ok, "无法提交双空题");
      await waitFor(async () => (await page.text()).includes("答案已记录"), "双空交卷成功");
      must(/6\s*\/\s*6/u.test(await page.text()), "等值分数与最简比未取得满分");
      const csv = await request("GET", `${path}/submissions.csv?format=teacher`, { cookie });
      must(csv.status === 200 && csv.text.includes("3/6 ／ 2:3"), "教师导出未保留两个空的实际作答");
      await page.viewport(DESKTOP_VIEWPORT);
      return { blankCount: 2, focusBlank: 2, score: 6, originalAnswersExported: true };
    });

    const draftConflict = await step("教师保存手动改题、拦截过期建议并加载另一处保存的新版本", async () => {
      const title = "计算练习";
      const schema = {
        meta: { title, version: 1, kind: "quiz", totalScore: 5, objectives: [] },
        items: [{type:"fill", id:"sum", title:"3 加 2 等于多少？", required:true, score:5, answer:["5"]}],
      };
      const created = await request("POST", "/api/forms", {cookie, json:{ title, kind:"quiz", schema }});
      must(created.status === 201, "无法创建编辑测试卷");
      const route = "/forms/" + created.json.form.id;
      const read = () => request("GET", "/api" + route, {cookie});
      const propose = async prefix => {
        const typed = await page.evaluate(`return setValue('[data-testid="${prefix}-input"]','写清楚填空要求');`);
        must(typed.ok && (await page.tap('[data-testid="' + prefix + '-run"]')).ok, "未发出修改建议请求");
        await waitFor(() => page.evaluate(`return byTestId("${prefix}-adopt") !== null`), "出现可采用的改动");
      };
      await page.goto(webBase + route + "/edit");
      await waitFor(() => page.evaluate("return byTestId('edit-stem') !== null"), "编辑页打开填空题");
      await propose("edit-suggest");
      await propose("edit-item-suggest");
      const manual = "写出 3 与 2 的和。";
      await page.evaluate(`return setValue('[data-testid=edit-stem]', ${JSON.stringify(manual)});`);
      await waitFor(() => page.evaluate("return !byTestId('edit-save').disabled"), "手动编辑生效");
      must(await page.evaluate(`return ["edit-suggest-adopt","edit-item-suggest-adopt","edit-undo","edit-redo"]
        .every(id => byTestId(id) === null || byTestId(id).disabled);`), "存在未保存改动时仍能用旧建议或旧版本覆盖");
      must((await page.tap('[data-testid="edit-save"]')).ok, "手动改动无法保存");
      await waitFor(async () => (await draftVersionOf(page)) === 2, "保存为新版本");
      must(await page.evaluate("return !byTestId('edit-suggest-proposal') && !byTestId('edit-item-suggest-proposal')"),
        "手动改动保存后仍可使用旧建议");
      const current = await read();
      must(current.json.schema.items[0].title === manual, "手动改动未正确保存");
      await propose("edit-suggest");
      const newer = "计算 3 + 2，写出结果。";
      const concurrent = await request("PATCH", "/api" + route, {cookie, json:{
        baseVersionId: current.json.version.id, ops:[{op:"setStem", itemId:"sum", title:newer}],
      }});
      must(concurrent.status === 200, "另一处编辑未保存");
      must((await page.tap('[data-testid="edit-suggest-adopt"]')).ok, "未能触发过期建议检查");
      await waitFor(() => page.evaluate("return byTestId('edit-reload') !== null"), "显示版本冲突和刷新按钮");
      must((await read()).json.version.id === concurrent.json.version.id, "旧建议覆盖了新版");
      must((await page.tap('[data-testid="edit-reload"]')).ok, "无法加载最新保存的版本");
      await waitFor(() => page.evaluate(`return byTestId("edit-stem")?.value === ${JSON.stringify(newer)}`),
        "刷新后仍未显示最新题干");
      // 手工保存时也可能发生冲突。取消刷新必须保留本地题干，明确放弃后才能加载新版。
      await page.evaluate("return setValue('[data-testid=edit-stem]','求和，写清计算过程。');");
      const finalTitle = "求和 3 + 2。";
      const another = await request("PATCH", "/api" + route, {cookie, json:{
        baseVersionId: concurrent.json.version.id, ops:[{op:"setStem", itemId:"sum", title:finalTitle}],
      }});
      must(another.status === 200, "第二次并发保存失败");
      await page.tap('[data-testid="edit-save"]');
      await waitFor(() => page.evaluate("return !!byTestId('edit-reload')"), "保存冲突提示");
      await page.tap('[data-testid="edit-reload"]');
      must((await page.tap('[data-testid="edit-cancel-reload"]')).ok, "刷新时应能取消放弃改动");
      must(await page.evaluate("return byTestId('edit-stem').value === '求和，写清计算过程。'"), "取消刷新丢失了手动改动");
      await page.tap('[data-testid="edit-reload"]');
      await page.tap('[data-testid="edit-discard-reload"]');
      await waitFor(() => page.evaluate(`return byTestId("edit-stem")?.value === ${JSON.stringify(finalTitle)}`),
        "确认刷新后未看到新版");
      return { manualRetained: true, staleSuggestionsRemoved: true, latestVersionLoaded: true, cancelPreservesEdits: true };
    });

    const studentConflict = await step("老师重新发布后学生可先看原作答，确认后仅保留未变题目的答案", async () => {
      const title = "分数与加法";
      const schema = {
        meta:{title, version:1, kind:"quiz", totalScore:10, objectives:[]},
        items:[
          {id:"part", type:"fill", title:"用分数写出二分之一。", required:true, score:5, answer:["1/2"]},
          {id:"add", type:"fill", title:"1 加 2 等于多少？", required:true, score:5, answer:["3"]},
        ],
      };
      const created = await request("POST", "/api/forms", {cookie, json:{title, kind:"quiz", schema}});
      must(created.status === 201, "创建换版测试卷失败");
      const path = "/api/forms/" + created.json.form.id;
      const publishVersion = versionId => request("POST", path + "/publish", {cookie, json:{versionId}});
      const initial = await publishVersion(created.json.version.id);
      must(initial.status === 200, "发布旧版失败");
      const tap = async id => must((await page.tap('[data-testid="' + id + '"]')).ok, "无法点击 " + id);
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(webBase + "/f/" + initial.json.slug);
      await waitFor(() => page.evaluate("return !!byTestId('fill-add')"), "等待旧版显示");
      await fillBlanksOnPage(page, schema.items[0]);
      await fillBlanksOnPage(page, schema.items[1]);
      const edited = await request("PATCH", path, {cookie,json:{baseVersionId:created.json.version.id,
        ops:[{op:"setStem",itemId:"add",title:"2 加 1 的结果是多少？"}]}});
      must(edited.status === 200 && (await publishVersion(edited.json.version.id)).status === 200, "重新发布失败");
      await tap("fill-submit");
      await waitFor(() => page.evaluate("return !!byTestId('fill-check-update') && byTestId('fill-submit').disabled"),
        "禁止旧版继续提交");
      await tap("fill-check-update");
      await waitFor(() => page.evaluate("return !!byTestId('fill-stay') && byTestId('fill-conflict').innerText.includes('原第 2 题')"),
        "显示即将清除的题号");
      await tap("fill-stay");
      must(await page.evaluate("return byTestId('fill-add').value === '3' && byTestId('fill-part').value === '1/2'"),
        "先查看原作答时内容丢失");
      await tap("fill-check-update");
      await waitFor(() => page.evaluate("return !!byTestId('fill-switch')"), "重新查看差异");
      detailScreenshots.push(await page.screenshot("detail-student-update.png", '[data-testid="fill-conflict"]'));
      await tap("fill-switch");
      await waitFor(() => page.evaluate(`return byTestId('fill-part')?.value === '1/2' && byTestId('fill-add')?.value === ''
        && !byTestId('fill-submit').disabled && !byTestId('fill-review') && bodyText().includes('2 加 1 的结果');`),
        "仅保留未变题目的作答");
      await fillBlanksOnPage(page, schema.items[1]);
      await tap("fill-submit");
      await waitFor(async () => /10\s*\/\s*10/u.test(await page.text()), "新版交卷应得满分");
      await page.viewport(DESKTOP_VIEWPORT);
      return {cancelKeepsAnswers:true, unchangedRetained:1, changedCleared:1, score:10};
    });

    let practiceFormId;
    const practice = await step("名单重交、按看板版本导出、选择考点并发布巩固练习", async () => {
      const title = "整数加法随堂测验";
      const schema = {
        meta: { title, version: 1, kind: "quiz", totalScore: 10, objectives: [{id:"kp_basic", name:"整数加法"}] },
        items: [
          { id:"addition", type:"single", title:"3 加 4 得多少？", required:true, score:5,
            bloom:"apply", knowledgePoint:"kp_basic",
            options:[{id:"first", text:"7"}, {id:"second", text:"12"}], answer:"first" },
          { id:"method", type:"short", title:"说说怎样检查你的答案。", required:false, score:5 },
        ],
      };
      const created = await request("POST", "/api/forms", {cookie, json:{title, kind:"quiz", schema}});
      must(created.status === 201, "创建原测验失败");
      const base = "/api/forms/" + created.json.form.id;
      const versionId = created.json.version.id;
      const publishVersion = id => request("POST", base + "/publish", {cookie, json:{versionId:id}});
      const initial = await publishVersion(versionId);
      must(initial.status === 200, "原测验发布失败");
      const roster = await request("POST", base + "/roster", {cookie, json:{text:"练习同学"}});
      const settings = await request("POST", base + "/settings", {
        cookie, json:{showAnswersAfterSubmit:false, rosterAllowResubmit:true},
      });
      must(roster.status === 200 && settings.status === 200, "名单与重交设置失败");
      const {slug} = initial.json;
      for (const choice of ["first", "second"]) {
        const view = await request("GET", "/f/" + slug);
        const submitted = await request("POST", "/api/submissions", {json:{
          slug, formVersionId:versionId, answers:{addition:choice, method:"检查练习用文字"},
          rosterSubmitCode:roster.json.entries[0].submitCode, submitToken:view.json.submitToken,
        }});
        must(submitted.status === 201, "名单提交或重交失败");
      }
      const tap = async id => must((await page.tap('[data-testid="' + id + '"]')).ok, "未能操作 " + id);
      const open = async () => {
        await page.goto(webBase + "/dashboard/" + created.json.form.id);
        await waitFor(() => page.evaluate("return !!byTestId('generate-remedial')"), "看板显示巩固练习");
      };
      const prepare = async () => {
        await tap("generate-remedial");
        await waitFor(() => page.evaluate("return !!byTestId('practice-source') && !!byTestId('plan-card')"),
          "显示巩固练习来源和出题计划");
      };
      await open();
      must(await page.evaluate(`return document.querySelectorAll('[data-testid=dash-row]').length === 2 &&
        document.querySelectorAll('[data-testid^=dash-grade-]').length === 1 &&
        document.querySelector('section[aria-label="提交概览"]').lastElementChild.lastElementChild.textContent === "1" &&
        byTestId("mastery-cell-kp_basic-apply").getAttribute("aria-pressed") === "true";`),
        "两次提交应只计一次待批改，自动选中需要练习的考点");
      await tap("mastery-cell-kp_basic-apply");
      must(await page.evaluate("return byTestId('generate-remedial').disabled"), "未选考点时应先让教师选择");
      await tap("mastery-cell-kp_basic-apply");
      await prepare();
      must(await page.evaluate("return clickButtonByText('^取消关联$')"), "未找到取消关联按钮");
      must(await page.evaluate("return !byTestId('practice-source') && !!byTestId('plan-card')"),
        "取消关联应保留教师可编辑的出题计划");
      await open();
      const edited = await request("PATCH", base, {cookie, json:{baseVersionId:versionId,
        ops:[{op:"setStem", itemId:"addition", title:"求 4 与 3 的和。"}]}});
      must(edited.status === 200 && (await publishVersion(edited.json.version.id)).status === 200, "原卷换版失败");
      await tap("dash-csv-redact");
      const exportPath = await page.evaluate("return byTestId('dash-csv').getAttribute('href')");
      const exported = await request("GET", exportPath, {cookie});
      must(exported.status === 200 && exported.text.includes("3 加 4 得多少") && !exported.text.includes("练习同学") &&
        exported.text.trim().split("\r\n").length === 2, "换版后看板导出必须使用原卷的有效答卷和学生代号");
      await prepare();
      must(await page.evaluate(`const items = Array.from(document.querySelectorAll('[data-testid=plan-item]'));
        const actions = items.map(el => el.querySelector('[aria-label$="解题步骤"]').value);
        return byTestId('practice-source').innerText.includes("整数加法随堂测验") &&
          byTestId("plan-confirm").disabled === false && !byTestId("plan-differences") &&
          items.length === 6 && new Set(actions).size === 6 && actions.every(a => a.includes("整数加法")) &&
          document.querySelector('[aria-label="第 1 题常见错因"]').value.includes("12") &&
          !/练习同学|检查练习用文字|kp_basic|mock/.test(document.getElementById('requirement-input').value);`),
        "巩固练习应有六个不同任务和相应的错选，且不包含学生身份与作答原文");
      await tap("plan-confirm");
      await waitFor(() => page.evaluate("return !!byTestId('save-draft')"), "演示题目生成完毕", 20_000);
      // 离线演示固定生成五题，和六题计划的差异须由教师确认。
      must(await page.evaluate("return !!byTestId('accept-score-deviation') && byTestId('save-draft').disabled"),
        "保存前没有提示实际卷面与计划的分值差异");
      const practiceForm = await saveDraftAndPublishViaEditor(page, webBase);
      practiceFormId = practiceForm.formId;
      const publicView = await request("GET", "/f/" + practiceForm.slug);
      must(publicView.status === 200 && !publicView.text.includes(versionId) &&
        !/derivedFrom|reviewPlan|检查练习用文字|练习同学/.test(publicView.text), "学生卷不应包含巩固练习来源或教师计划");
      await page.goto(webBase + "/dashboard/" + practiceForm.formId);
      await waitFor(() => page.evaluate(`return byTestId("dash-derived-from")?.innerText.includes("本次对比使用原测验第 1 版") &&
        byTestId("dash-derived-from").innerText.includes("原测验 1 份") && byTestId("derived-kp-kp_basic")?.innerText.includes("原测验 0%，巩固练习暂无成绩");`),
        "巩固练习仍与第一版的一份有效答卷对比");
      const response = await request("POST", "/api/submissions", {json:{
        slug:practiceForm.slug, formVersionId:publicView.json.versionId, submitToken:publicView.json.submitToken,
        answers:{q_single:"b", q_repair_demo:"a", q_fill:["5"], q_number:"9"},
      }});
      must(response.status === 201, "巩固练习交卷失败");
      await tap("dash-refresh");
      await waitFor(() => page.evaluate(`return byTestId("derived-kp-kp_basic")?.innerText.includes("提高 100 个百分点")
        && byTestId("dash-derived-from").innerText.includes("本次对比使用原测验第 1 版");`), "已提交的演示练习与原版对比");
      detailScreenshots.push(await page.screenshot("detail-practice-comparison.png", '[data-testid="dash-derived-from"]'));
      return { attempts:2, pending:1, exportedRows:1, sourceVersion:1, plannedItems:6, distinctActions:6,
        canUnlink:true, scoreDifferenceConfirmed:true, studentViewClean:true, comparedAfterSubmit:true };
    });

    const requirementChange = await step("修改要求或清空页面时撤回旧追问、旧计划和巩固关联", async () => {
      const type = async value => {
        const changed = await page.evaluate(`return setValue('#requirement-input', ${JSON.stringify(value)});`);
        must(changed.ok, "无法修改出题要求");
      };
      const start = async () => must((await page.tap('[data-testid="generate-start"]')).ok, "无法重新开始出题");
      const fresh = () => page.evaluate(`return !!byTestId("generate-start") && !byTestId("plan-card") &&
        !byTestId("clarify-loading") && !byTestId("practice-source") && !byTestId("plan-loading");`);
      await page.goto(webBase + "/dashboard/" + practiceFormId);
      await waitFor(() => page.evaluate("return !!byTestId('generate-remedial')"), "打开巩固练习看板");
      await page.tap('[data-testid="generate-remedial"]');
      await waitFor(() => page.evaluate("return !!byTestId('practice-source') && !!byTestId('plan-card')"),
        "恢复巩固计划");
      await type(REQUIREMENT);
      must(await fresh(), "改成新要求后仍可套用旧巩固计划或原卷关联");
      // 在浏览器第一次显示加载提示时修改要求，避免依赖接口耗时或固定等待。
      for (const waitingFor of ["clarify-loading", "plan-loading"]) {
        await type(REQUIREMENT);
        await page.evaluate(`
          const change = new MutationObserver(() => {
            if (!byTestId("${waitingFor}")) return;
            change.disconnect();
            setValue("#requirement-input", "给我一份英语词汇测验");
          });
          change.observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:["data-testid"]});
        `);
        await start();
        await waitFor(() => page.evaluate(`return document.querySelector('#requirement-input').value === "给我一份英语词汇测验"`),
          "在请求中更改需求 " + waitingFor);
        must(await fresh(), "修改要求后旧请求仍在阻塞页面");
      }
      await type(REQUIREMENT);
      await start();
      await waitFor(() => page.evaluate("return !!byTestId('plan-card')"), "新的出题计划可确认");
      must(await page.evaluate("return clickButtonByText('^清空重来$')"), "无法清空计划");
      must(await fresh() && await page.evaluate("return document.querySelector('#requirement-input').value === ''"),
        "清空后仍残留出题计划");
      return {practiceDetached:true, staleClarificationDropped:true, stalePlanDropped:true, resetClearsPlan:true};
    });

    const scoringPlan = await step("按题型分配分值、定位过长的解题步骤并核对手机排版", async () => {
      const requestText = "数学《二次函数》测验，单选题两道，每题三分，填空题两道，每题四分，解答题一道，每题十一分。";
      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(webBase + "/");
      await waitFor(() => page.evaluate("return !!bySelector('#requirement-input')"), "打开出题页");
      must((await page.evaluate(`return setValue('#requirement-input', ${JSON.stringify(requestText)});`)).ok, "填写分题型要求");
      must((await page.tap('[data-testid="generate-start"]')).ok, "开始规划题目");
      await waitFor(() => page.evaluate("return byTestId('plan-total-score')?.value === '25'"), "题型小计相加应为 25 分");
      must((await page.tap('[data-testid="plan-items-add"]')).ok, "按原要求分配分值");
      await waitFor(() => page.evaluate("return document.querySelectorAll('[data-testid=plan-item]').length === 5"), "按计划列出五题");
      const values = await page.evaluate(`
        return Array.from(document.querySelectorAll('[data-testid=plan-item] input[aria-label$="题分值"]'), el=>Number(el.value));
      `);
      must(values.join(",") === "3,3,4,4,11", "分题型分值被改写 " + values.join(","));
      must(await page.evaluate("return !byTestId('plan-differences')"), "符合原要求时误报差异");
      const selector = '[aria-label="第 2 题解题步骤"]';
      must((await page.evaluate(`return setValue(${JSON.stringify(selector)}, '列式'.repeat(61));`)).ok, "填写过长步骤");
      await waitFor(() => page.evaluate(`return byTestId("plan-confirm").disabled &&
        byTestId("plan-issues").innerText.includes("第 2 题：解题步骤最多 120 个字") &&
        !/String must|Number must|Expected |需匹配/.test(byTestId("plan-card").innerText);`), "用中文指出超长题号和上限");
      const widths = [320, 360, 430, 768, DESKTOP_VIEWPORT.width, MOBILE_VIEWPORT.width];
      for (const width of widths) {
        await page.viewport(width === DESKTOP_VIEWPORT.width ? DESKTOP_VIEWPORT : {...MOBILE_VIEWPORT, width});
        const sizes = await page.evaluate(`
          const card = byTestId("plan-card");
          const rect = card.getBoundingClientRect();
          const visible = Array.from(card.querySelectorAll('input,button,select')).filter(el => el.offsetWidth > 0);
          const outside = visible.filter(el => el.getBoundingClientRect().right > rect.right + 1 ||
            el.getBoundingClientRect().left < rect.left - 1 || (el.tagName === 'SELECT' && el.clientWidth < 65));
          const overflow = [...card.querySelectorAll('[data-testid=plan-item]')].some(el=>el.scrollWidth > el.clientWidth+1);
          return { width:innerWidth, pageWidth:document.documentElement.scrollWidth, cardWidth:card.clientWidth, overflow,
            contentWidth:card.scrollWidth, outside:outside.map(el=>el.getAttribute("aria-label") ?? el.tagName) };
        `);
        must(sizes.width === width && sizes.pageWidth <= width && sizes.contentWidth <= sizes.cardWidth + 1 &&
          !sizes.overflow && !sizes.outside.length, "出题计划的内容超出可用宽度 " + JSON.stringify(sizes));
      }
      await page.evaluate(`byTestId("plan-item").scrollIntoView({block:"center"});`);
      detailScreenshots.push(await page.screenshot("detail-mobile-plan.png",'[data-testid="plan-item"]'));
      await page.evaluate(`byTestId("plan-issues").scrollIntoView({block:"center"});`);
      detailScreenshots.push(await page.screenshot("detail-plan-errors.png",'[data-testid="plan-issues"]'));
      await page.evaluate(`return setValue(${JSON.stringify(selector)}, '根据顶点和开口方向判断函数的最小值');`);
      await waitFor(() => page.evaluate("return !byTestId('plan-issues').innerText.includes('最多 120 个字')"), "改正后撤下旧提示");
      await page.viewport(DESKTOP_VIEWPORT);
      return { count:values.length, total:values.reduce((sum,n)=>sum+n,0), exactScores:true,
        lengthWarning:true, correctionClearsWarning:true, fitsPhone:true, checkedWidths:widths.length };
    });

    const independentReview = await step("独立审题、换题重核、取消与学生视角隔离", async () => {
      return checkReviewPanel({page,provider,webBase,request,cookie,desktop:DESKTOP_VIEWPORT,mobile:MOBILE_VIEWPORT,
        must,waitFor,shots:detailScreenshots,requirement:REQUIREMENT});
    });

    const replayFigure = await step("回放已有记录，验证顶点题出图、发布、手机交卷与双格式导出", async () => {
      const modeChange = await request("POST", "/api/settings/llm", {
        cookie,
        json: { mode: "replay", baseUrl: env.LLM_BASE_URL, model: env.LLM_CHAT_MODEL, apiKey: "" },
      });
      must(modeChange.status === 200 && modeChange.json.mode === "replay" &&
        modeChange.json.hasApiKey === false, "必须切换到零 Key 回放");
      const list = await request("GET", "/api/forms", { cookie });
      const demo = list.json?.forms?.find((form) => form.title === "初二数学 · 二次函数随堂测");
      must(list.status === 200 && typeof demo?.slug === "string", "找不到出厂演示卷");
      const violationsBefore = cspViolations.length;

      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${demo.id}/edit`);
      await waitFor(async () => page.evaluate("return byTestId('edit-item-q1-vertex') !== null"), "演示卷编辑器", 20_000);
      must((await page.tap('[data-testid="edit-item-q1-vertex"]')).ok, "无法选中求顶点题");
      must((await page.tap('[data-testid="figure-generate"]')).ok, "无法生成回放候选图");
      const replayStatus = await waitFor(async () => page.evaluate(`
        const issue = byTestId('figure-error') || byTestId('figure-clarify') || byTestId('figure-unsupported');
        if (issue) return {ok:false, reason:issue.innerText.slice(0,160)};
        const source = byTestId('figure-source');
        const img = byTestId('figure-preview-img');
        return source !== null && source.textContent.trim() === '回放' &&
          img !== null && img.complete && img.naturalWidth > 0 &&
          byTestId('figure-legend') === null && byTestId('figure-annotation-overlay-0') === null
          ? {ok:true} : null;
      `), "回放图加载且没有答案图例或标注", 20_000);
      must(replayStatus.ok, "回放配图未生成，" + replayStatus.reason);
      artifacts.push(await page.screenshot(nextArtifactName("replay-figure-candidate")));

      must((await page.tap('[data-testid="figure-adopt"]')).ok, "无法采用回放图");
      await waitFor(async () => page.evaluate("var b = byTestId('edit-save'); return b !== null && !b.disabled;"), "回放图进入待保存草稿", 10_000);
      const previousVersion = await draftVersionOf(page);
      must((await page.tap('[data-testid="edit-save"]')).ok, "无法保存回放图");
      await waitFor(async () => {
        const version = await draftVersionOf(page);
        return version !== null && version !== previousVersion;
      }, "含回放图的草稿已保存", 20_000);
      must((await page.tap('[data-testid="edit-publish"]')).ok, "无法发布含回放图的新版本");
      const detail = await waitFor(async () => {
        const response = await request("GET", `/api/forms/${demo.id}`, { cookie });
        const form = response.json?.form;
        return response.status === 200 && typeof form?.publishedVersionId === "string" &&
          form.publishedVersionId === form.draftVersionId ? response.json : null;
      }, "教师编辑器完成发布", 20_000);
      const assetId = detail.schema.items.find((item) => item.id === "q1-vertex")?.image?.assetId;
      must(typeof assetId === "string", "发布版本缺少回放图片引用");
      const publicView = await request("GET", `/f/${demo.slug}`);
      must(publicView.status === 200 && publicView.json?.versionId === detail.form.publishedVersionId &&
        publicView.json.form.items.find((item) => item.id === "q1-vertex")?.image?.assetId === assetId,
      "匿名题面未引用新发布图片");

      await page.viewport(MOBILE_VIEWPORT);
      await page.goto(`${webBase}/f/${demo.slug}`);
      const imageId = JSON.stringify(`question-image-${assetId}`);
      const imageLoaded = `var img = byTestId(${imageId}); return img !== null && img.complete && img.naturalWidth > 0;`;
      await waitFor(async () => page.evaluate(imageLoaded), "手机加载回放图", 20_000);
      await answerQuizOnPage(page, detail.schema.items);
      must((await page.tap('[data-testid="fill-submit"]')).ok, "无法提交演示卷");
      await waitFor(async () => (await page.text()).includes("答案已记录"), "手机交卷成功", 20_000);
      artifacts.push(await page.screenshot(nextArtifactName("replay-figure-submitted")));

      await page.viewport(DESKTOP_VIEWPORT);
      await page.goto(`${webBase}/forms/${demo.id}/print`);
      await waitFor(async () => page.evaluate(imageLoaded), "打印版加载回放图", 20_000);
      const pdf = await page.printToPdf(nextArtifactName("replay-figure-sheet").replace(/\.png$/, ".pdf"));
      must(/\/Subtype\s*\/Image\b/.test(readFileSync(pdf).toString("latin1")), "回放试卷 PDF 缺少内嵌图");
      artifacts.push(pdf);

      const downloads = join(runDir, "downloads-replay");
      mkdirSync(downloads, { recursive: true });
      await page.cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
      must((await page.tap('[data-testid="print-docx"]')).ok, "无法下载回放试卷 Word");
      const docx = await waitFor(() => readdirSync(downloads).find((name) => name.endsWith(".docx")), "回放试卷 Word 已下载", 15_000);
      must(readFileSync(join(downloads, docx)).toString("latin1").includes("word/media/image0.png"), "回放试卷 Word 缺少内嵌图");
      must(cspViolations.length === violationsBefore, "实录浏览器闭环出现 CSP 违规");
      return { source: "replay", assetId, publishedVersionId: detail.form.publishedVersionId, pdfEmbeddedImage: true, wordEmbeddedImage: true };
    });

    must(
      cspViolations.length === 0,
      `浏览器全闭环出现 CSP 违规：${JSON.stringify(cspViolations)}`,
    );

    const summary = {
      ok: true,
      cspViolations: cspViolations.length,
      chrome,
      ports: { app: apiPort, cdp: debugPort },
      form: { formId: publish.formId, slug: publish.slug, publishMode: publish.mode },
      login,
      generate: {
        source: generate.source,
        planTitleEdited: generate.planTitleEdited,
        previewTitleEdited: generate.editedTitle,
      },
      student,
      submitted,
      edited,
      clarify,
      survey: surveyCollection,
      printed,
      answerReview,
      darkMode,
      directGenerate,
      singleItem,
      supplement,
      aiGrading,
      llmSettings,
      reference: referenceStep,
      deletedForm,
      image: imageStep,
      aiFigure: aiFigureStep,
      itemBlueprint: itemBlueprintStep,
      replayFigure,
      draftConflict,
      studentConflict,
      multipleBlanks,
      practice,
      requirementChange,
      scoringPlan,
      independentReview,
      completedAt: new Date().toISOString(),
      suiteSha256,
      dashboard,
      graded,
      steps,
      artifacts: [...artifacts, ...detailScreenshots],
    };
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    failure = error;
  } finally {
    cdp?.close();
    provider.close();
    for (const child of children.reverse()) killTree(child);
    await sleepMs(800);
    if (process.env["KEEP_RUN_DIR"] === "1") {
      process.stdout.write(`[loop] 临时目录已保留：${runDir}\n`);
    } else {
      await removeDirQuietly(runDir);
    }
  }

  if (failure !== null) {
    const reason =
      failure instanceof MissingBrowserError
        ? failure.message
        : failure instanceof Error
          ? (failure.stack ?? failure.message)
          : String(failure);
    process.stderr.write(`[loop] 失败：${reason}\n`);
    process.stdout.write(
      `${JSON.stringify({ ok: false, error: failure instanceof Error ? failure.message : String(failure), steps, artifacts }, null, 2)}\n`,
    );
    process.exit(failure instanceof MissingBrowserError ? 2 : 1);
  }
}

await main().catch((error) => {
  process.stderr.write(`[loop] 崩溃：${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
