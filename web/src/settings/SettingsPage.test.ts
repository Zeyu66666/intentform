import { describe, expect, it } from "vitest";

import { filterModelOptions } from "./SettingsPage";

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
