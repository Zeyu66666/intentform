import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openDatabase } from "../server/src/db/index.ts";
import { DEMO_TEACHER_PASSWORD } from "../server/src/seed.ts";

function run(path, nodeEnv) {
  const env = { DATABASE_PATH: path, SESSION_SECRET: randomUUID(), LLM_MODE: "mock", ARGON2_MEMORY_KIB: "8192" };
  if (nodeEnv) env.NODE_ENV = nodeEnv;
  return spawnSync(process.execPath, ["--experimental-strip-types", "server/src/seed.ts"], {
    env, encoding: "utf8", timeout: 15000,
  });
}

it("生产模式不能在尚不存在的数据库中预建公开演示账号", () => {
  const dir = mkdtempSync(join(tmpdir(),"intentform-no-demo-"));
  try {
    const path = join(dir, "production.db");
    const result = run(path, "production");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("生产环境");
    expect(existsSync(path)).toBe(false);
  } finally { rmSync(dir, { recursive:true, force:true }); }
}, 20000);

it("新演示库只建一次，未指定环境及生产模式均不覆盖旧库或泄露口令", () => {
  const dir = mkdtempSync(join(tmpdir(),"intentform-seed-"));
  try {
    const path = join(dir, "new", "sample.db");
    const created = run(path);
    expect(created.status).toBe(0);
    expect(created.stdout + created.stderr).not.toContain(DEMO_TEACHER_PASSWORD);
    const db = openDatabase(path);
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM submissions").get().n).toBe(30);
    } finally { db.close(); }
    const before = readFileSync(path);
    for (const mode of [undefined, "production"]) {
      const result = run(path, mode);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("已保留原文件");
      expect(readFileSync(path).equals(before)).toBe(true);
    }
  } finally { rmSync(dir, { recursive:true, force:true }); }
}, 30000);

it.each(["-journal", "-wal", "-shm"])("孤立的 SQLite %s 文件也必须保留", suffix => {
  const dir = mkdtempSync(join(tmpdir(),"intentform-sidecar-"));
  try {
    const path = join(dir,"sample.db");
    writeFileSync(path + suffix, "recovery-test");
    const result = run(path);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("已保留原文件");
    expect(existsSync(path)).toBe(false);
    expect(readFileSync(path + suffix, "utf8")).toBe("recovery-test");
  } finally { rmSync(dir, { recursive:true, force:true }); }
}, 20000);
