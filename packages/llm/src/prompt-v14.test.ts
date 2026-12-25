import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { LIMITS } from "@intentform/schema";
import { DEFAULT_PROMPT_VERSION, replayPromptVersions } from "./config.ts";
import { buildSystemPrompt } from "./prompt.ts";

it("v14 整卷与定向命题不指定压轴题路线，并按解码后的长度约束解析", () => {
  expect(DEFAULT_PROMPT_VERSION).toBe("generate.v22");
  expect(replayPromptVersions(DEFAULT_PROMPT_VERSION).slice(0,11))
    .toEqual(["generate.v22","generate.v21","generate.v20","generate.v19","generate.v18","generate.v17","generate.v16","generate.v15","generate.v14","generate.v13","generate.v12"]);
  const previous = {
    paper:"3242f305d48f4d21c30b15fca1836ad5cfb076fc0aff71283e2e8ad44df276dc",
    items:"03ffaa73f026932fa81cd3ba3fc2bb12e71e75f3f89267ba971ef3356ea84846",
  };
  for (const scope of ["paper","items"] as const) {
    const legacy = buildSystemPrompt("generate.v13",scope);
    expect(createHash("sha256").update(legacy).digest("hex")).toBe(previous[scope]);
    const current = buildSystemPrompt(DEFAULT_PROMPT_VERSION,scope);
    for (const check of ["把解题路线留给学生","不能靠单一恒定比值","不同时列小计和子分",
      "最多 "+LIMITS.explanationMax+" 字符","边界和所有小问","最短合法路径"]) {
      expect(current).toContain(check);
    }
    expect(current.length).toBeLessThan(legacy.length+180);
  }
});
