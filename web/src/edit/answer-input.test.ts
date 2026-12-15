/**
 * `answer-input.ts` 的测试：Schema ⇄ 面板草稿的转换。
 *
 * 这一层不碰 DOM，也不做业务校验（校验在 `patch-plan` 里，因为它要报题号）。
 * 这里只钉住两件事：**形状转换不丢信息**、**人话标签不露 id**。
 */

import { describe, expect, it } from "vitest";

import type { AnswerPayload, FormItem, RewriteExplanationResponse } from "@intentform/schema";

import type { ApiResult } from "../api/http";
import {
  answerDraftOf,
  answerDraftOfPayload,
  answerLabel,
  answerSignatureOfDraft,
  answerSignatureOfItem,
  resolveDisputeRewriteDecision,
  resolveManualRewriteDecision,
  rewriteSnapshotOfDraft,
  rewriteSnapshotOfItem,
  supportsAnswer,
  toAnswerPayload,
  withExplanationApplied,
} from "./answer-input";

const SINGLE: FormItem = {
  id: "q-single",
  type: "single",
  title: "下列哪个是质数？",
  required: true,
  options: [
    { id: "a", text: "9" },
    { id: "b", text: "11" },
  ],
  answer: "b",
  score: 5,
};

const MULTI: FormItem = {
  id: "q-multi",
  type: "multi",
  title: "选出所有质数",
  required: true,
  options: [
    { id: "a", text: "9" },
    { id: "b", text: "11" },
    { id: "c", text: "13" },
  ],
  answer: ["b", "c"],
  score: 5,
};

const FILL: FormItem = {
  id: "q-fill",
  type: "fill",
  title: "填两个质数",
  required: true,
  answer: ["11", "13"],
  score: 5,
};

const NUMBER: FormItem = {
  id: "q-number",
  type: "number",
  title: "圆周率取三位",
  required: true,
  answer: { value: 2.75, tolerance: 0.25 },
  score: 5,
};

describe("supportsAnswer", () => {
  it("只有四种自动判分题型能编辑答案", () => {
    expect(supportsAnswer(SINGLE)).toBe(true);
    expect(supportsAnswer(MULTI)).toBe(true);
    expect(supportsAnswer(FILL)).toBe(true);
    expect(supportsAnswer(NUMBER)).toBe(true);
    expect(
      supportsAnswer({
        id: "q-short",
        type: "short",
        title: "说说理由",
        required: true,
        maxLength: 200,
        score: 10,
      }),
    ).toBe(false);
    expect(
      supportsAnswer({ id: "q-scale", type: "scale", title: "难度", required: true, min: 1, max: 5 }),
    ).toBe(false);
    expect(supportsAnswer({ id: "q-section", type: "section", title: "第二部分" })).toBe(false);
  });
});

describe("answerDraftOf", () => {
  it("选择题答案转成可编辑草稿", () => {
    expect(answerDraftOf(SINGLE)).toEqual({ type: "single", id: "b" });
    expect(answerDraftOf(MULTI)).toEqual({ type: "multi", ids: ["b", "c"] });
  });

  it("填空一行一个空；数值保留原文", () => {
    expect(answerDraftOf(FILL)).toEqual({ type: "fill", blanks: ["11", "13"] });
    expect(answerDraftOf(NUMBER)).toEqual({ type: "number", value: "2.75", tolerance: "0.25" });
  });

  it("没有答案时给出可渲染的空草稿，而不是 null", () => {
    const bare: FormItem = {
      id: "q-bare",
      type: "number",
      title: "还没写答案",
      required: true,
      score: 5,
    };
    expect(answerDraftOf(bare)).toEqual({ type: "number", value: "", tolerance: "0" });
  });

  it("无答案题型返回 null", () => {
    expect(
      answerDraftOf({ id: "q-short", type: "short", title: "简答", required: true, maxLength: 200, score: 10 }),
    ).toBeNull();
  });
});

describe("toAnswerPayload", () => {
  it("草稿转回契约载荷，填空去首尾空白", () => {
    expect(toAnswerPayload({ type: "single", id: "a" })).toEqual({ type: "single", answer: "a" });
    expect(toAnswerPayload({ type: "multi", ids: ["a", "c"] })).toEqual({
      type: "multi",
      answer: ["a", "c"],
    });
    expect(toAnswerPayload({ type: "fill", blanks: [" 11 ", "13 "] })).toEqual({
      type: "fill",
      answer: ["11", "13"],
    });
    expect(toAnswerPayload({ type: "number", value: "2.5", tolerance: "0.1" })).toEqual({
      type: "number",
      answer: { value: 2.5, tolerance: 0.1 },
    });
  });

  it("数字解析失败保留 NaN，交给 patch-plan 报错，不静默当 0", () => {
    const payload = toAnswerPayload({ type: "number", value: "", tolerance: "abc" });
    expect(payload.type).toBe("number");
    if (payload.type !== "number") return;
    expect(Number.isNaN(payload.answer.value)).toBe(true);
    expect(Number.isNaN(payload.answer.tolerance)).toBe(true);
  });
});

describe("answerDraftOfPayload / toAnswerPayload 往返", () => {
  it("四种载荷往返不丢信息", () => {
    const payloads: readonly AnswerPayload[] = [
      { type: "single", answer: "b" },
      { type: "multi", answer: ["b", "c"] },
      { type: "fill", answer: ["11", "13"] },
      { type: "number", answer: { value: 2.75, tolerance: 0.25 } },
    ];
    for (const payload of payloads) {
      expect(toAnswerPayload(answerDraftOfPayload(payload))).toEqual(payload);
    }
  });
});

describe("answerLabel", () => {
  it("用选项文字，不把内部 id 给教师看", () => {
    expect(answerLabel(SINGLE, { type: "single", answer: "b" })).toBe("11");
    expect(answerLabel(MULTI, { type: "multi", answer: ["b", "c"] })).toBe("11、13");
  });

  it("填空用顿号类分隔；数值带容差时才写 ±", () => {
    expect(answerLabel(FILL, { type: "fill", answer: ["11", "13"] })).toBe("11／13");
    expect(answerLabel(NUMBER, { type: "number", answer: { value: 2.75, tolerance: 0.25 } })).toBe(
      "2.75 ± 0.25",
    );
    expect(answerLabel(NUMBER, { type: "number", answer: { value: 3, tolerance: 0 } })).toBe("3");
  });

  it("指向已删选项时说明原因", () => {
    expect(answerLabel(SINGLE, { type: "single", answer: "z" })).toBe("选项已不存在");
  });
});

describe("answerSignature 与 withExplanationApplied（#3）", () => {
  it("同题答案签名在 Schema 与草稿间保持一致，多选忽略顺序差异", () => {
    expect(answerSignatureOfItem(SINGLE)).toBe(answerSignatureOfDraft({ type: "single", id: "b" }));
    expect(answerSignatureOfItem(MULTI)).toBe(
      answerSignatureOfDraft({ type: "multi", ids: ["c", "b"] }),
    );
    expect(answerSignatureOfItem(FILL)).toBe(
      answerSignatureOfDraft({ type: "fill", blanks: [" 11 ", "13"] }),
    );
    expect(answerSignatureOfItem(NUMBER)).toBe(
      answerSignatureOfDraft({ type: "number", value: "2.75", tolerance: "0.25" }),
    );
    expect(answerSignatureOfItem(SINGLE)).not.toBe(
      answerSignatureOfDraft({ type: "single", id: "a" }),
    );
  });

  it("withExplanationApplied 仅更新支持解析的题型且保持不可变", () => {
    const updated = withExplanationApplied(SINGLE, "新解析内容");
    expect(updated.type === "single" ? updated.explanation : undefined).toBe("新解析内容");
    expect(SINGLE.explanation).toBeUndefined();

    const section: FormItem = { id: "sec-1", type: "section", title: "分节" };
    expect(withExplanationApplied(section, "忽略")).toBe(section);
  });
});

describe("延迟 Promise 解析重写竞态守卫（#3 回归）", () => {
  const BASE_CHOICE: FormItem = {
    id: "q-race",
    type: "single",
    title: "下列哪项正确？",
    required: true,
    options: [
      { id: "a", text: "A项" },
      { id: "b", text: "B项" },
      { id: "c", text: "C项" },
    ],
    answer: "b",
    explanation: "原解析",
    score: 5,
  };

  it("新解析没生成时，核对理由中的选项编号也要换成卷面字母", () => {
    const currentItem:FormItem = {...BASE_CHOICE,options:[{id:"two",text:"2"},{id:"ans_3",text:"3"}],answer:"ans_3"};
    const decision = resolveDisputeRewriteDecision({
      currentItem, requestSnapshot:rewriteSnapshotOfItem(currentItem),
      outcome:{ok:false,failure:{status:500,code:"internal",message:"失败"}},
      verifyReason:"1+2=3，故选 ans_3。",
    });
    expect(decision).toMatchObject({kind:"fallback",explanation:"1+2=3，故选 B。"});
  });

  it("采纳 B 后在途改选 C：无论重写失败走 fallback 还是晚到成功，都必须丢弃且绝不把 B 的理由写给 C", async () => {
    let latestItem: FormItem = BASE_CHOICE;
    const requestSnapshot = rewriteSnapshotOfItem(latestItem);

    let resolveFailure: ((value: ApiResult<RewriteExplanationResponse>) => void) | undefined;
    const pendingFailure = new Promise<ApiResult<RewriteExplanationResponse>>((resolve) => {
      resolveFailure = resolve;
    });

    // 请求飞行中：教师点编辑把答案改成 c
    latestItem = { ...BASE_CHOICE, answer: "c" };

    // 模拟 replay 未命中失败，原本会进入 verifyReason 回退分支
    resolveFailure?.({
      ok: false,
      failure: { status: 422, code: "unprocessable", message: "replay miss" },
    });
    const failedOutcome = await pendingFailure;
    const fallbackDecision = resolveDisputeRewriteDecision({
      requestSnapshot,
      currentItem: latestItem,
      outcome: failedOutcome,
      verifyReason: "复核认为 B 正确",
    });
    expect(fallbackDecision).toEqual({ kind: "discard" });

    // 即使晚到的是成功响应，也必须丢弃
    const lateSuccessDecision = resolveDisputeRewriteDecision({
      requestSnapshot,
      currentItem: latestItem,
      outcome: {
        ok: true,
        data: { ok: true, explanation: "选 B 的新解析", source: "live", promptVersion: "explain.v1" },
      },
      verifyReason: "复核认为 B 正确",
    });
    expect(lateSuccessDecision).toEqual({ kind: "discard" });
  });

  it("手动重写在途：教师手输解析或改选 C 时，晚到响应被丢弃，绝不覆盖手写内容", async () => {
    const requestSnapshot = rewriteSnapshotOfDraft(BASE_CHOICE.id, {
      stem: BASE_CHOICE.title,
      options: BASE_CHOICE.options,
      answer: { type: "single", id: "b" },
      explanation: "原解析",
    });

    let resolveRewrite: ((value: ApiResult<RewriteExplanationResponse>) => void) | undefined;
    const pendingRewrite = new Promise<ApiResult<RewriteExplanationResponse>>((resolve) => {
      resolveRewrite = resolve;
    });

    // 场景 A：请求飞行中教师在解析框手打文字
    const typedSnapshot = rewriteSnapshotOfDraft(BASE_CHOICE.id, {
      stem: BASE_CHOICE.title,
      options: BASE_CHOICE.options,
      answer: { type: "single", id: "b" },
      explanation: "教师手写的新解析",
    });

    // 场景 B：请求飞行中教师把答案改选 C
    const reselectedSnapshot = rewriteSnapshotOfDraft(BASE_CHOICE.id, {
      stem: BASE_CHOICE.title,
      options: BASE_CHOICE.options,
      answer: { type: "single", id: "c" },
      explanation: "原解析",
    });

    resolveRewrite?.({
      ok: true,
      data: { ok: true, explanation: "模型给 B 的解析", source: "live", promptVersion: "explain.v1" },
    });
    const outcome = await pendingRewrite;

    expect(
      resolveManualRewriteDecision({
        requestSnapshot,
        currentSnapshot: typedSnapshot,
        outcome,
      }),
    ).toEqual({ kind: "discard" });

    expect(
      resolveManualRewriteDecision({
        requestSnapshot,
        currentSnapshot: reselectedSnapshot,
        outcome,
      }),
    ).toEqual({ kind: "discard" });

    // 未发生中途编辑时正常回填
    expect(
      resolveManualRewriteDecision({
        requestSnapshot,
        currentSnapshot: requestSnapshot,
        outcome,
      }),
    ).toEqual({ kind: "apply", explanation: "模型给 B 的解析" });
  });
});
