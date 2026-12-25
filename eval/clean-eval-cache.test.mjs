import { expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { candidates } from "../scripts/clean-eval-cache.mjs";

it("临时缓存仅匹配有输出、已结束的独立评测，拒绝重定向目录", () => {
  const dir = mkdtempSync(join(tmpdir(), "intentform-profile-test-"));
  const later = Date.now() + 48 * 3600 * 1000;
  try {
    const batch = join(dir, ".tmp", "batch-1");
    const work = join(batch, "case1");
    const cache = join(work, "profile", ".tmp", "plugins");
    mkdirSync(join(cache, ".git"), {recursive:true});
    writeFileSync(join(batch, "fixture.ps1"), "");
    writeFileSync(join(batch, "1.events.jsonl"), "{}");
    expect(candidates(dir,later)).toEqual([]);
    writeFileSync(join(batch, "1.ndjson"), "");
    expect(candidates(dir,later)).toEqual([]);
    writeFileSync(join(batch, "1.ndjson"), "{}");
    expect(candidates(dir)).toEqual([]);
    expect(candidates(dir,later)).toEqual([cache]);
    writeFileSync(join(batch, "2.events.jsonl"), "{}");
    writeFileSync(join(batch, "2.ndjson"), "{}");
    symlinkSync(work, join(batch, "case2"), "junction");
    expect(candidates(dir,later)).toEqual([cache]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
