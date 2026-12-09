import { describe, expect, it } from "vitest";

import { LIMITS } from "./constants.ts";
import { ERROR_CODES, ERROR_HINTS } from "./errors.ts";
import { PHASE_NAMES } from "./sse-events.ts";
import {
  answerDisputePayloadSchema,
  canonicalizeFillMath,
  compareFillAnswer,
  compareMultiAnswer,
  compareNumberAnswer,
  compareSingleAnswer,
  formatVerifySummary,
  normalizeFillText,
  parseDisputePayload,
  parseVerifySummary,
  serializeDisputePayload,
  splitFillInput,
  VERIFY_SUMMARY_PREFIX,
  VERIFY_VERDICTS,
  type AnswerDisputePayload,
} from "./verify.ts";

describe("P45 契约枚举与错误码登记", () => {
  it("VERIFY_VERDICTS 包含三态且顺序固定", () => {
    expect(VERIFY_VERDICTS).toEqual(["agree", "disagree", "unsure"]);
  });

  it("E_ANSWER_DISPUTED 已登记在 ERROR_CODES 与 ERROR_HINTS 中", () => {
    expect(ERROR_CODES).toContain("E_ANSWER_DISPUTED");
    expect(ERROR_HINTS.E_ANSWER_DISPUTED).toBe(
      "模型独立作答得到的答案与生成答案不一致，请教师复核后再发布。",
    );
  });

  it("PHASE_NAMES 在 repair 与 done 之间包含 verify", () => {
    const repairIdx = PHASE_NAMES.indexOf("repair");
    const verifyIdx = PHASE_NAMES.indexOf("verify");
    const doneIdx = PHASE_NAMES.indexOf("done");
    expect(repairIdx).toBeGreaterThanOrEqual(0);
    expect(verifyIdx).toBe(repairIdx + 1);
    expect(doneIdx).toBe(verifyIdx + 1);
  });
});

describe("客观题答案比较器（与服务端判分同源）", () => {
  it("normalizeFillText 去除首尾空白并转小写", () => {
    expect(normalizeFillText("  Hello World  ")).toBe("hello world");
    expect(normalizeFillText("\tX^2\n")).toBe("x^2");
    expect(normalizeFillText(" 二次函数 ")).toBe("二次函数");
  });

  it("splitFillInput 单空不拆斜杠，多空同时识别半角 / 与全角 ／", () => {
    expect(splitFillInput("1/2", 1)).toEqual(["1/2"]);
    expect(splitFillInput("1／2", 0)).toEqual(["1／2"]);
    expect(splitFillInput("2/x", 2)).toEqual(["2", "x"]);
    expect(splitFillInput("2／x", 2)).toEqual(["2", "x"]);
    expect(splitFillInput("a/b／c", 3)).toEqual(["a", "b", "c"]);
  });

  it("compareSingleAnswer 精确匹配选项 id 并容忍首尾空白与单元素数组", () => {
    expect(compareSingleAnswer("a", "a")).toBe(true);
    expect(compareSingleAnswer("a", " a ")).toBe(true);
    expect(compareSingleAnswer("a", ["a"])).toBe(true);
    expect(compareSingleAnswer("a", "b")).toBe(false);
    expect(compareSingleAnswer("a", "A")).toBe(false);
    expect(compareSingleAnswer("a", [])).toBe(false);
    expect(compareSingleAnswer("a", ["a", "b"])).toBe(false);
    expect(compareSingleAnswer("", "")).toBe(false);
  });

  it("compareMultiAnswer 顺序无关，少选/多选/重复均判错", () => {
    expect(compareMultiAnswer(["a", "c"], ["c", "a"])).toBe(true);
    expect(compareMultiAnswer(["a", "c"], [" a ", " c "])).toBe(true);
    expect(compareMultiAnswer(["a"], "a")).toBe(true);
    expect(compareMultiAnswer(["a", "c"], ["a"])).toBe(false);
    expect(compareMultiAnswer(["a", "c"], ["a", "b", "c"])).toBe(false);
    expect(compareMultiAnswer(["a", "c"], ["a", "a", "c"])).toBe(false);
    expect(compareMultiAnswer(["a", "c"], ["a", "a"])).toBe(false);
    expect(compareMultiAnswer([], [])).toBe(false);
  });

  it("compareFillAnswer 逐空归一化比较且单空保留斜杠", () => {
    expect(compareFillAnswer(["2", "x"], [" 2 ", " X "])).toBe(true);
    expect(compareFillAnswer(["2", "x"], "2/x")).toBe(true);
    expect(compareFillAnswer(["2", "x"], "2／X")).toBe(true);
    expect(compareFillAnswer(["1/2"], "1/2")).toBe(true);
    expect(compareFillAnswer(["1/2"], "1／2")).toBe(false);
    expect(compareFillAnswer(["2", "x"], "2")).toBe(false);
    expect(compareFillAnswer(["2", "x"], ["2.0", "x"])).toBe(false);
    expect(compareFillAnswer([], [])).toBe(false);
  });

  it("compareFillAnswer 识别 LaTeX 与 Unicode 数学记法等价，同时不误判不等价表达式", () => {
    // 根号等价：$\sqrt{6}$ / \sqrt{6} / \sqrt 6 / √6 / √(6)
    expect(compareFillAnswer(["$\\sqrt{6}$"], ["√6"])).toBe(true);
    expect(compareFillAnswer(["\\sqrt{6}"], ["√6"])).toBe(true);
    expect(compareFillAnswer(["\\sqrt 6"], ["√(6)"])).toBe(true);
    expect(compareFillAnswer(["$2\\sqrt{3}$"], ["2√3"])).toBe(true);
    expect(compareFillAnswer(["$\\frac{\\sqrt{6}}{2}$"], ["√6/2"])).toBe(true);
    expect(compareFillAnswer(["$\\frac{\\sqrt{6}}{2}$"], ["(√6)/2"])).toBe(true);

    // 分数、常数、区间、幂次、集合与角度等价
    expect(compareFillAnswer(["$\\frac{1}{2}$"], ["1/2"])).toBe(true);
    expect(compareFillAnswer(["$-\\frac{1}{2}$"], ["-1/2"])).toBe(true);
    expect(compareFillAnswer(["\\frac{-1}{2}"], ["-1/2"])).toBe(true);
    expect(compareFillAnswer(["$\\frac{\\pi}{3}$"], ["π/3"])).toBe(true);
    expect(compareFillAnswer(["$(-\\infty, 0] \\cup [1, +\\infty)$"], ["(-∞,0]∪[1,+∞)"])).toBe(true);
    expect(compareFillAnswer(["$2x^{2} - 3x + 1$"], ["2x^2-3x+1"])).toBe(true);
    expect(compareFillAnswer(["$\\{1, 2, 3\\}$"], ["{1,2,3}"])).toBe(true);
    expect(compareFillAnswer(["$60^{\\circ}$"], ["60°"])).toBe(true);
    expect(compareFillAnswer(["$x \\le 2$"], ["x≤2"])).toBe(true);
    expect(canonicalizeFillMath("$\\sqrt{6}$")).toBe("sqrt(6)");

    // 不等价表达式与普通空格文本绝不误判为相等
    expect(compareFillAnswer(["$\\sqrt{6}$"], ["√3"])).toBe(false);
    expect(compareFillAnswer(["$\\sqrt{6}$"], ["6"])).toBe(false);
    expect(compareFillAnswer(["$2\\sqrt{6}$"], ["√6"])).toBe(false);
    expect(compareFillAnswer(["$\\sqrt{a+b}$"], ["√a+b"])).toBe(false);
    expect(compareFillAnswer(["$\\frac{a+1}{2}$"], ["a+1/2"])).toBe(false);
    expect(compareFillAnswer(["$\\frac{1}{a+1}$"], ["1/a+1"])).toBe(false);
    expect(compareFillAnswer(["$\\frac{1}{2}$"], ["0.5"])).toBe(false);
    expect(compareFillAnswer(["hello world"], ["helloworld"])).toBe(false);
  });

  it("compareNumberAnswer 支持 number / string / 单元素数组，按容差闭区间判定", () => {
    const exactBoundary = { value: 3.5, tolerance: 0.25 };
    expect(compareNumberAnswer(exactBoundary, 3.25)).toBe(true);
    expect(compareNumberAnswer(exactBoundary, 3.75)).toBe(true);
    expect(compareNumberAnswer(exactBoundary, 3.24)).toBe(false);

    const expected = { value: 3.14, tolerance: 0.01 };
    expect(compareNumberAnswer(expected, 3.14)).toBe(true);
    expect(compareNumberAnswer(expected, 3.145)).toBe(true);
    expect(compareNumberAnswer(expected, 3.135)).toBe(true);
    expect(compareNumberAnswer(expected, " 3.145 ")).toBe(true);
    expect(compareNumberAnswer(expected, ["3.145"])).toBe(true);
    expect(compareNumberAnswer(expected, 3.16)).toBe(false);
    expect(compareNumberAnswer(expected, "3.2")).toBe(false);
    expect(compareNumberAnswer(expected, "")).toBe(false);
    expect(compareNumberAnswer(expected, "   ")).toBe(false);
    expect(compareNumberAnswer(expected, "三点一四")).toBe(false);
    expect(compareNumberAnswer(expected, Number.NaN)).toBe(false);
    expect(compareNumberAnswer(expected, Number.POSITIVE_INFINITY)).toBe(false);
    expect(compareNumberAnswer(expected, ["3.14", "3.15"])).toBe(false);
    expect(compareNumberAnswer(expected, [])).toBe(false);
    expect(compareNumberAnswer({ value: 1, tolerance: -0.1 }, 1)).toBe(false);
  });
});

describe("AnswerDisputePayload 序列化与反解析", () => {
  it("四种题型均能通过 schema 校验并完整往返", () => {
    const samples: readonly AnswerDisputePayload[] = [
      { verdict: "disagree", itemType: "single", suggestedAnswer: "b", reason: "导数为 2x" },
      { verdict: "disagree", itemType: "multi", suggestedAnswer: ["a", "c"] },
      { verdict: "disagree", itemType: "fill", suggestedAnswer: ["2", "x"], reason: "合并同类项" },
      { verdict: "disagree", itemType: "number", suggestedAnswer: 42.5, reason: "代入边界值" },
    ];

    for (const sample of samples) {
      expect(answerDisputePayloadSchema.safeParse(sample).success).toBe(true);
      const raw = serializeDisputePayload(sample);
      expect(raw.length).toBeLessThanOrEqual(LIMITS.rawLineMax);
      expect(parseDisputePayload(raw)).toEqual(sample);
    }
  });

  it("超长 reason 会截断至 <= LIMITS.rawLineMax 且仍能合法反解析", () => {
    const longReason = "这是一段很长的推导过程\"含引号\\与换行\n😀".repeat(200);
    const payload: AnswerDisputePayload = {
      verdict: "disagree",
      itemType: "single",
      suggestedAnswer: "b",
      reason: longReason,
    };

    const raw = serializeDisputePayload(payload);
    expect(raw.length).toBeLessThanOrEqual(LIMITS.rawLineMax);

    const parsed = parseDisputePayload(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.itemType).toBe("single");
    expect(parsed?.suggestedAnswer).toBe("b");
    expect(parsed?.reason?.endsWith("…")).toBe(true);
    expect((parsed?.reason?.length ?? 0)).toBeGreaterThan(0);
    expect((parsed?.reason?.length ?? 0)).toBeLessThan(longReason.length);
  });

  it("极端超长 suggestedAnswer 也不会超出 LIMITS.rawLineMax", () => {
    const huge: AnswerDisputePayload = {
      verdict: "disagree",
      itemType: "fill",
      suggestedAnswer: ["x".repeat(LIMITS.rawLineMax + 500)],
      reason: "ignored",
    };

    const raw = serializeDisputePayload(huge);
    expect(raw.length).toBeLessThanOrEqual(LIMITS.rawLineMax);
  });

  it("非法 JSON、错误 verdict 或不匹配题型的 suggestedAnswer 返回 null", () => {
    expect(parseDisputePayload("")).toBeNull();
    expect(parseDisputePayload("   ")).toBeNull();
    expect(parseDisputePayload("{bad json")).toBeNull();
    expect(
      parseDisputePayload(
        JSON.stringify({ verdict: "agree", itemType: "single", suggestedAnswer: "a" }),
      ),
    ).toBeNull();
    expect(
      parseDisputePayload(
        JSON.stringify({ verdict: "disagree", itemType: "single", suggestedAnswer: ["a"] }),
      ),
    ).toBeNull();
    expect(
      parseDisputePayload(
        JSON.stringify({ verdict: "disagree", itemType: "multi", suggestedAnswer: [] }),
      ),
    ).toBeNull();
    expect(
      parseDisputePayload(
        JSON.stringify({ verdict: "disagree", itemType: "number", suggestedAnswer: "42" }),
      ),
    ).toBeNull();
    expect(
      parseDisputePayload(
        JSON.stringify({ verdict: "disagree", itemType: "short", suggestedAnswer: "text" }),
      ),
    ).toBeNull();
  });
});

describe("核对阶段摘要 formatVerifySummary / parseVerifySummary", () => {
  it("格式化以 VERIFY_SUMMARY_PREFIX 开头并可无损反解析", () => {
    const counts = { total: 8, agree: 6, disagree: 1, unsure: 1 };
    const text = formatVerifySummary(counts);
    expect(text.startsWith(VERIFY_SUMMARY_PREFIX)).toBe(true);
    expect(parseVerifySummary(text)).toEqual(counts);
  });

  it("全零统计也能正常往返", () => {
    const counts = { total: 0, agree: 0, disagree: 0, unsure: 0 };
    expect(parseVerifySummary(formatVerifySummary(counts))).toEqual(counts);
  });

  it("非核对摘要文本返回 null", () => {
    expect(parseVerifySummary("")).toBeNull();
    expect(parseVerifySummary("按 mock 模式开始生成")).toBeNull();
    expect(parseVerifySummary(`${VERIFY_SUMMARY_PREFIX}格式不对`)).toBeNull();
  });
});
