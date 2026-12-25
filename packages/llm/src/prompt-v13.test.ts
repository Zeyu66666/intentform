import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { FormBlueprint, FormItem } from "@intentform/schema";

import { buildBatchMessages } from "./generate-batches.ts";
import { buildMessages, buildSystemPrompt } from "./prompt.ts";
import { buildRegenerateMessages } from "./regenerate-items.ts";

const V13_SIGNALS = [
  "用最短合法路径反证",
  "改所求量",
  "枚举两三种",
  "不预置关键转化",
  "比值不能消去所考电阻",
  "无跨题提示",
  "实验范围与边界",
  "评分按独立步骤",
  "低档题干与解析要简短",
] as const;

const V12_SYSTEM_SHA256 = {
  paper: "019fb1bfc98dfb37d3d47f8bc62fe4fe25aa1f78fa8f623d063f279a05551c76",
  items: "b593da6d03ca78b8baa8030f397e31d26238051abd1ab8b87f93741b90036d94",
} as const;

describe("generate.v13 命题提示", () => {
  it("整卷与定向共用实际难度规则，v12 系统提示逐字节不变", () => {
    for (const scope of ["paper", "items"] as const) {
      const prompt = buildSystemPrompt("generate.v13", scope);
      for (const signal of V13_SIGNALS) expect(prompt).toContain(signal);
      expect(prompt.match(/以下只适用于测验/gu)).toHaveLength(1);

      const legacy = buildSystemPrompt("generate.v12", scope);
      const digest = createHash("sha256").update(legacy, "utf8").digest("hex");
      expect(digest).toBe(V12_SYSTEM_SHA256[scope]);
      expect(legacy).not.toContain("最短合法路径反证");
    }
  });

  it("合并旧规则而非叠加长提示，不再鼓励冗长解析", () => {
    for (const scope of ["paper", "items"] as const) {
      const v13 = buildSystemPrompt("generate.v13", scope);
      const v12 = buildSystemPrompt("generate.v12", scope);
      expect(v13.length).toBeLessThanOrEqual(v12.length);
      expect(v13).not.toContain("先试着推翻预设解法");
      expect(v13).not.toContain("解析必须写出关键推理链（为什么这样变形、为什么用这个定理）");
    }
  });

  it("整卷、分批与单题再生入口都使用 v13 系统提示", () => {
    const spec = {
      number: 1,
      section: 1,
      score: 8,
      type: "short" as const,
      knowledgePoint: "kp_em",
      difficulty: "advanced" as const,
      action: "独立判断临界状态",
      material: "给出装置、磁场边界和数据",
    };
    const blueprint: FormBlueprint = {
      title: "物理测验",
      kind: "quiz",
      sections: [{ title: "解答题", count: 1 }],
      totalCount: 1,
      typeMix: { short: 1 },
      totalScore: 8,
      knowledgePoints: [{ id: "kp_em", name: "电磁感应" }],
      items: [spec],
    };
    const entries = [{ slotIndex: 1, recommendedId: "q01", sectionTitle: "解答题", spec }];
    const oldItem: FormItem = {
      type: "short",
      id: "q01",
      title: "旧题",
      required: true,
      maxLength: 500,
      score: 8,
      bloom: "analyze",
      knowledgePoint: "kp_em",
      explanation: "旧解析",
    };

    const paper = buildMessages("出一份物理测验", "generate.v13", blueprint);
    const batch = buildBatchMessages({
      requirement: "出一份物理测验",
      blueprint,
      entries,
      batchIndex: 0,
      totalBatches: 1,
      allEntries: entries,
      promptVersion: "generate.v13",
    });
    const regenerate = buildRegenerateMessages({
      input: {
        requirement: "出一份物理测验",
        kind: "quiz",
        mode: "single",
        blueprint,
        existingItems: [oldItem],
        targetItemId: "q01",
      },
      targets: [
        { id: "q01", number: 1, type: "short", score: 8, knowledgePoint: "kp_em", difficulty: "advanced" },
      ],
      promptVersion: "generate.v13",
    });

    expect(paper[0]?.content).toBe(buildSystemPrompt("generate.v13"));
    expect(batch[0]?.content).toBe(buildSystemPrompt("generate.v13", "items"));
    expect(regenerate[0]?.content).toBe(buildSystemPrompt("generate.v13", "items"));
    for (const messages of [paper, batch, regenerate]) {
      expect(messages[0]?.content).toContain("不预置关键转化");
    }
  });
});
