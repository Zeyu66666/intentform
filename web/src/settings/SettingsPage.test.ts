import { describe, expect, it } from "vitest";

import {
  filterModelOptions,
  formatGenerationCallLimit,
  parseGenerationCallLimitInput,
} from "./SettingsPage";

describe("filterModelOptions", () => {
  const MODELS = ["deepseek-chat", "deepseek-reasoner", "qwen-max"] as const;

  it("未处于输入过滤态时返回完整模型列表（即便当前已选中某个模型）", () => {
    expect(filterModelOptions(MODELS, "deepseek-chat", false)).toEqual(MODELS);
  });

  it("处于输入过滤态时按大小写不敏感子串筛选，空串时回到全量", () => {
    expect(filterModelOptions(MODELS, "REASON", true)).toEqual(["deepseek-reasoner"]);
    expect(filterModelOptions(MODELS, "deepseek", true)).toEqual(["deepseek-chat", "deepseek-reasoner"]);
    expect(filterModelOptions(MODELS, "   ", true)).toEqual(MODELS);
    expect(filterModelOptions(MODELS, "custom-model", true)).toEqual([]);
  });
});

describe("单次生成的出题请求上限输入（P113）", () => {
  it("未设上限显示为空，已设显示十进制整数", () => {
    expect(formatGenerationCallLimit()).toBe("");
    expect(formatGenerationCallLimit(undefined)).toBe("");
    expect(formatGenerationCallLimit(1)).toBe("1");
    expect(formatGenerationCallLimit(100)).toBe("100");
  });

  it("留空表示不限，1..100 的整数规范化为数字后提交", () => {
    for (const [raw, value] of [
      ["", null],
      ["   ", null],
      ["1", 1],
      [" 37 ", 37],
      ["100", 100],
    ] as const) {
      expect(parseGenerationCallLimitInput(raw)).toEqual({ ok: true, value });
    }
  });

  it("拒绝非整数、越界与科学计数法输入", () => {
    for (const raw of ["0", "101", "-1", "1.5", "1e2", "abc"]) {
      const parsed = parseGenerationCallLimitInput(raw);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain("1–100");
    }
  });
});
