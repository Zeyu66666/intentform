/** 仅处理已结束的独立评测会话内的插件浅克隆。缺省预览，绝不清空 .tmp。 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const day = 24 * 60 * 60 * 1000;

function directories(parent, pattern) {
  return readdirSync(parent, { withFileTypes: true })
    .filter(e => e.isDirectory() && pattern.test(e.name))
    .map(e => join(parent, e.name));
}

function plainDirectory(path) {
  return existsSync(path) && lstatSync(path).isDirectory() && realpathSync(path) === path;
}

export function candidates(repo, now = Date.now()) {
  const tmp = join(repo, ".tmp");
  if (!plainDirectory(tmp)) return [];
  const paths = [];
  for (const batch of directories(tmp, /^[a-z0-9-]+$/u)) {
    const script = join(batch, "fixture.ps1");
    if (!existsSync(script) || !lstatSync(script).isFile()) continue;
    for (const work of directories(batch, /^case\d+$/u)) {
      const id = relative(batch, work).slice(4);
      const target = join(work, "profile", ".tmp", "plugins");
      const events = join(batch, id + ".events.jsonl");
      const output = join(batch, id + ".ndjson");
      if (!plainDirectory(target) || !plainDirectory(join(target, ".git"))) continue;
      if (![events, output].every(path => {
        if (!existsSync(path)) return false;
        const meta = lstatSync(path);
        return meta.isFile() && meta.size > 0 && now - meta.mtimeMs >= day;
      })) continue;
      if (now - lstatSync(target).mtimeMs >= day) paths.push(target);
    }
  }
  return paths;
}

function git(cwd, ...args) {
  const options = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath="];
  if (process.platform === "win32") options.push("-c", "core.fileMode=false");
  return execFileSync("git", [...options, ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000,
  }).trim();
}

function unmodifiedCache(target) {
  const dot = join(target, ".git");
  if (!plainDirectory(target) || !plainDirectory(dot) || !plainDirectory(join(target, "plugins"))) return false;
  if (!existsSync(join(dot, "shallow")) || existsSync(join(dot, "index.lock"))) return false;
  if (realpathSync(git(target, "rev-parse", "--show-toplevel")) !== target) return false;
  const head = git(target, "rev-parse", "HEAD");
  if (readFileSync(join(dot, "shallow"), "utf8").trim() !== head) return false;
  const refs = git(target, "for-each-ref", "--format=%(objectname) %(refname)").split(/\r?\n/u);
  if (!refs.every(r => r.startsWith(head + " ")) ||
      !refs.some(r => r.endsWith(" refs/codex/curated-sync") || r.endsWith(" refs/remotes/origin/main"))) return false;
  if (git(target, "status", "--porcelain", "--ignored", "--untracked-files=all")) return false;
  return true;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--apply")) {
    throw new Error("用法 node scripts/clean-eval-cache.mjs [--apply]");
  }
  const apply = args.length === 1;
  let count = 0;
  for (const target of candidates(root)) {
    const path = relative(root, target).replaceAll("\\", "/");
    try {
      if (!/^\.tmp\/[a-z0-9-]+\/case\d+\/profile\/\.tmp\/plugins$/u.test(path) ||
          !unmodifiedCache(target) || realpathSync(target) !== resolve(root, path)) {
        console.log("保留", path);
        continue;
      }
      if (apply) rmSync(target, { recursive: true, maxRetries: 2 });
      count++;
      console.log(apply ? "已清理" : "可清理", path);
    } catch {
      console.warn("检查或清理未完成", path);
      process.exitCode = 1;
    }
  }
  console.log(apply ? "已清理缓存" : "预览缓存", count);
}
