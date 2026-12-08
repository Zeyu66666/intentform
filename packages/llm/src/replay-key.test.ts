import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { SCHEMA_VERSION, type FormBlueprint } from "@intentform/schema";

import { buildUserPrompt } from "./prompt.ts";
import {
  REPLAY_HASH_PATTERN,
  blueprintFingerprint,
  normalizeRequirement,
  replayKey,
  requirementPreview,
} from "./replay-key.ts";

const MODEL = "deepseek-chat";
const PROMPT = "generate.v1";

describe("normalizeRequirement", () => {
  it("NFC 规范化：全角/组合字符收敛成同一种编码", () => {
    const decomposed = "e\u0301"; // e + 组合尖音符
    expect(normalizeRequirement(decomposed)).toBe("\u00e9");
  });

  it("换行统一为 \\n，\\r\\n 与 \\r 都折成 \\n", () => {
    expect(normalizeRequirement("a\r\nb\rc")).toBe("a\nb\nc");
  });

  it("行内连续空格/制表符/全角空格折叠为一个半角空格，每行去首尾空白", () => {
    expect(normalizeRequirement("  出  一份\t\t测验\u3000\u3000吧  ")).toBe("出 一份 测验 吧");
  });

  it("连续 3 行以上空行折叠为 1 个空行，整体去首尾空白", () => {
    expect(normalizeRequirement("\n\n甲\n\n\n\n乙\n\n")).toBe("甲\n\n乙");
  });

  it("只差首尾空白与换行风格的两段文本规范化后相同（＝同一个回放键）", () => {
    const a = "出一份初二数学测验，8 道题。";
    const b = "\n\n  出一份初二数学测验，8 道题。\r\n\r\n";
    expect(normalizeRequirement(a)).toBe(normalizeRequirement(b));
    expect(replayKey({ requirement: a, model: MODEL, promptVersion: PROMPT, schemaVersion: SCHEMA_VERSION })).toBe(
      replayKey({ requirement: b, model: MODEL, promptVersion: PROMPT, schemaVersion: SCHEMA_VERSION }),
    );
  });
});

describe("replayKey", () => {
  const requirement = "出一份初二数学《二次函数》的入门测验";

  it("按 README 第 2 节的拼法算 sha256：normalize + \\0 + model + \\0 + promptVersion + \\0 + 'v' + schemaVersion", () => {
    const expected = createHash("sha256")
      .update(
        [
          normalizeRequirement(requirement),
          MODEL,
          PROMPT,
          `v${String(SCHEMA_VERSION)}`,
        ].join("\u0000"),
        "utf8",
      )
      .digest("hex");
    expect(replayKey({ requirement, model: MODEL, promptVersion: PROMPT, schemaVersion: SCHEMA_VERSION })).toBe(
      expected,
    );
  });

  it("是完整 64 位小写十六进制，不截断", () => {
    const hash = replayKey({ requirement, model: MODEL, promptVersion: PROMPT, schemaVersion: SCHEMA_VERSION });
    expect(hash).toMatch(REPLAY_HASH_PATTERN);
    expect(hash).toHaveLength(64);
  });

  it("模型或 prompt 版本任一变化都换键（schema 版本是字面量类型，运行期无法变化）", () => {
    const base = replayKey({ requirement, model: MODEL, promptVersion: PROMPT, schemaVersion: SCHEMA_VERSION });
    expect(replayKey({ requirement, model: "other-model", promptVersion: PROMPT, schemaVersion: SCHEMA_VERSION })).not.toBe(base);
    expect(replayKey({ requirement, model: MODEL, promptVersion: "generate.v2", schemaVersion: SCHEMA_VERSION })).not.toBe(base);
  });
});

describe("requirementPreview", () => {
  it("取规范化后前 80 字，且本身是规范化的", () => {
    const preview = requirementPreview(normalizeRequirement("  甲  \n\n\n\n 乙 "));
    expect(preview).toBe("甲\n\n乙");
    const long = "字".repeat(120);
    expect(requirementPreview(long).length).toBe(80);
  });
});

describe("replayKey · 参考卷指纹", () => {
  const requirement = "出一份高三数学试卷";
  const base = { requirement, model: MODEL, promptVersion: "generate.v4", schemaVersion: SCHEMA_VERSION };

  it("没有参考卷时与旧公式逐字节相同", () => {
    const expected = createHash("sha256")
      .update(
        [normalizeRequirement(requirement), MODEL, "generate.v4", `v${String(SCHEMA_VERSION)}`].join("\u0000"),
        "utf8",
      )
      .digest("hex");
    expect(replayKey(base)).toBe(expected);
  });

  it("加参考卷换键；空白差异不换键", () => {
    const withRef = replayKey({ ...base, reference: "参考卷：立体几何 1 单选 1 简答" });
    const sameRef = replayKey({ ...base, reference: "  参考卷：立体几何  1 单选 1 简答  " });
    const otherRef = replayKey({ ...base, reference: "参考卷：函数与导数" });
    expect(withRef).not.toBe(replayKey(base));
    expect(withRef).toBe(sameRef);
    expect(withRef).not.toBe(otherRef);
  });
});

describe("replayKey · 蓝图指纹", () => {
  const requirement = "出一份二次函数测验";
  const base = { requirement, model: MODEL, promptVersion: "generate.v8", schemaVersion: SCHEMA_VERSION };
  const bpA: FormBlueprint = {
    title: "二次函数测验",
    kind: "quiz",
    sections: [{ title: "基础", count: 1 }],
    totalCount: 1,
    typeMix: { single: 1 },
    totalScore: 5,
    knowledgePoints: [{ id: "kp_open", name: "开口方向" }],
    items: [
      {
        number: 1,
        section: 1,
        score: 5,
        type: "single",
        knowledgePoint: "kp_open",
        difficulty: "basic",
        action: "读出开口方向",
      },
    ],
  };

  it("没有蓝图时指纹为空且与旧公式逐字节相同", () => {
    expect(blueprintFingerprint(undefined)).toBe("");
    const expected = createHash("sha256")
      .update([normalizeRequirement(requirement), MODEL, "generate.v8", `v${String(SCHEMA_VERSION)}`].join("\u0000"), "utf8")
      .digest("hex");
    expect(replayKey(base)).toBe(expected);
  });

  it("带蓝图换键；改逐题题型/分值/考点换键；字段键序不同不换键", () => {
    const keyA = replayKey({ ...base, blueprint: bpA });
    expect(keyA).not.toBe(replayKey(base));

    const reordered: FormBlueprint = {
      items: [
        {
          action: "读出开口方向",
          difficulty: "basic",
          knowledgePoint: "kp_open",
          type: "single",
          score: 5,
          section: 1,
          number: 1,
        },
      ],
      knowledgePoints: [{ name: "开口方向", id: "kp_open" }],
      totalScore: 5,
      typeMix: { single: 1 },
      totalCount: 1,
      sections: [{ count: 1, title: "基础" }],
      kind: "quiz",
      title: "二次函数测验",
    };
    expect(replayKey({ ...base, blueprint: reordered })).toBe(keyA);

    const changedScore: FormBlueprint = {
      ...bpA,
      totalScore: 6,
      items: [{ ...bpA.items![0]!, score: 6 }],
    };
    expect(replayKey({ ...base, blueprint: changedScore })).not.toBe(keyA);

    const changedType: FormBlueprint = {
      ...bpA,
      typeMix: { fill: 1 },
      items: [{ ...bpA.items![0]!, type: "fill" }],
    };
    expect(replayKey({ ...base, blueprint: changedType })).not.toBe(keyA);
  });

  it("逐题 items 数组仅重排顺序时不改变提示词也不换回放键；sections 换序必须换键", () => {
    const bpOrdered: FormBlueprint = {
      title: "函数两题测",
      kind: "quiz",
      sections: [
        { title: "单选题", count: 1 },
        { title: "填空题", count: 1 },
      ],
      totalCount: 2,
      typeMix: { single: 1, fill: 1 },
      totalScore: 10,
      knowledgePoints: [{ id: "kp_open", name: "开口方向" }],
      items: [
        {
          number: 1,
          section: 1,
          score: 5,
          type: "single",
          knowledgePoint: "kp_open",
          difficulty: "basic",
          action: "读开口方向",
        },
        {
          number: 2,
          section: 2,
          score: 5,
          type: "fill",
          knowledgePoint: "kp_open",
          difficulty: "standard",
          action: "写顶点横坐标",
        },
      ],
    };
    const bpReversedItems: FormBlueprint = {
      ...bpOrdered,
      items: [bpOrdered.items![1]!, bpOrdered.items![0]!],
    };
    const bpSwappedSections: FormBlueprint = {
      ...bpOrdered,
      sections: [bpOrdered.sections[1]!, bpOrdered.sections[0]!],
    };

    expect(blueprintFingerprint(bpReversedItems)).toBe(blueprintFingerprint(bpOrdered));
    expect(replayKey({ ...base, blueprint: bpReversedItems })).toBe(
      replayKey({ ...base, blueprint: bpOrdered }),
    );
    expect(buildUserPrompt(base.requirement, bpReversedItems)).toBe(
      buildUserPrompt(base.requirement, bpOrdered),
    );
    expect(blueprintFingerprint(bpSwappedSections)).not.toBe(blueprintFingerprint(bpOrdered));
  });
});
