import { readFileSync } from "node:fs";
import { it, expect } from "vitest";

it("构建阶段包含 workspace 和根 TypeScript 配置", () => {
  const dockerfile = readFileSync("Dockerfile", "utf8");
  const build = dockerfile.split("RUN pnpm --filter @intentform/web build")[0];
  const inputs = Array.from(build.matchAll(/^COPY (.+) \S+\s*$/gm), m => m[1].split(/\s+/)).flat();
  expect(inputs).toEqual(expect.arrayContaining(["tsconfig.base.json", "web", "packages", "package.json"]));
});

it("Compose 显式传入首次登录、限流与出题额度", () => {
  const compose = readFileSync("compose.yaml", "utf8");
  for (const name of ["ADMIN_EMAIL", "INITIAL_TEACHER_PASSWORD", "RATE_SUBMIT_PER_MIN",
    "RATE_GENERATE_PER_MIN", "RATE_SUGGEST_PER_MIN", "LLM_GENERATION_CALL_LIMIT", "LLM_MAX_TOKENS"]) {
    expect(compose).toContain(name + ": ${" + name + ":-}");
  }
});
