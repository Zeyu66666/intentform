import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { resolveLlmRuntimeConfig } from "@intentform/llm";
import { readServerEnv } from "../server/src/env.ts";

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

it("按 Compose 同名环境映射传入的出题成本、时长和限流参数能被服务实际读取", () => {
  const compose = readFileSync("compose.yaml","utf8");
  const selected = {
    RATE_SUBMIT_PER_MIN: "90", RATE_SUGGEST_PER_MIN: "14", RATE_GENERATE_PER_MIN: "15",
    LLM_GENERATION_CALL_LIMIT: "1", LLM_MAX_TOKENS: "4096", LLM_COST_MODE: "quick",
    LLM_REASONING_EFFORT: "low", LLM_SEED: "7", LLM_TIMEOUT_MS: "140000",
    LLM_IDLE_TIMEOUT_MS: "70000", SESSION_TTL_HOURS: "8", ARGON2_MEMORY_KIB: "32768",
  };
  const entries = [...compose.matchAll(/^      ([A-Z0-9_]+): \$\{([A-Z0-9_]+):-\}\r?$/gm)];
  const env = Object.fromEntries(entries.filter(m => Object.hasOwn(selected,m[2])).map(m=>[m[1],selected[m[2]]]));
  expect(env).toEqual(selected);
  expect(readServerEnv(env)).toMatchObject({
    rateSubmitPerMin: 90, rateSuggestPerMin: 14, rateGeneratePerMin: 15,
    sessionTtlHours: 8, argon2MemoryKib: 32768,
  });
  expect(resolveLlmRuntimeConfig("mock",env)).toMatchObject({
    generationCallLimit: 1, maxTokens: 4096, costMode: "quick", reasoningEffort: "low",
    timeoutMs: 140000, idleTimeoutMs: 70000, seed: 7,
  });
});

it("部署模板只列实际生效的开关，输入上限仍由共享契约控制", () => {
  for (const file of [".env.example", "compose.yaml"]) {
    const settings = readFileSync(file, "utf8");
    expect(settings).not.toMatch(/^\s*(LLM_REASONING_MODEL|REQUIREMENT_MAX_CHARS|SUBMISSION_MAX_KB|FIELDS_MAX|EVAL_REPORT_DIR|DAILY_TOKEN_BUDGET)\s*[:=]/m);
    expect(settings).toMatch(/^\s*LLM_REASONING_EFFORT\s*[:=]/m);
    expect(settings).toMatch(/^\s*LLM_GENERATION_CALL_LIMIT\s*[:=]/m);
  }
});
