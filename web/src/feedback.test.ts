import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@intentform/schema";
import { generationFailure, progressSummary, QUESTION_ISSUE, readableMessage } from "./feedback";
import { TimelinePanel } from "./panels/TimelinePanel";
import { initialGenerateState } from "./stream/generate-machine";

describe("生成过程用教师可读的文字说明问题", () => {
  it("每种题目错误都有中文说明，保留协议的原始错误码供内部处理", () => {
    for (const code of ERROR_CODES) {
      expect(QUESTION_ISSUE[code]).toMatch(/[一-龥]/u);
      expect(QUESTION_ISSUE[code]).not.toMatch(/[a-z_]/iu);
    }
  });
  it("旧录像和演示数据都如实说明来源", () => {
    expect(progressSummary("按 mock 模式开始生成")).toContain("固定示例");
    expect(progressSummary("回放说明：本机录制的是 generate.v7")).toContain("以前保存的结果");
    expect(progressSummary("按 record 模式开始生成")).toContain("保存记录");
  });
  it("首次检查与最终结果分开，按实际修复的条目数统计", () => {
    const markup = renderToStaticMarkup(createElement(TimelinePanel, { state: {
      ...initialGenerateState, status: "done",
      terminal: { kind: "done", seq: 6, versionId: "preview", stats: { fields: 2, errors: 0, repairs: 2, ms: 600 } },
      fieldErrors: [{seq: 1, index: 0, id: "sample", raw: "", codes: ["E_SCORE_SUM"], resolvedBySeq: 3}],
      thinking: [{seq: 2, kind: "summary", delta: "校验完成：0 个节点通过，2 行失败"}],
      repairs: [{seq: 4, id: "sample", round: 1, status: "fixed", codesBefore: ["E_SCORE_SUM"], codesAfter: []}],
    } }));
    expect(markup).toContain("初次检查时有 2 项未通过");
    expect(markup).toContain("已修复 2 项");
    expect(markup).not.toMatch(/请|题目分值之和|修复 2 轮|仍有|需修正/u);
    expect(progressSummary("校验完成：7 个节点通过，0 行失败")).toBe("题目和分节共 7 项，均通过初次检查。");
    expect(progressSummary("蓝图共 8 题，已按 3 批并行生成以缩短耗时")).toBe("计划共 8 题，正在分 3 批生成。");
  });

  it("未命中时说明两种选择，不把原始诊断信息直接交给教师", () => {
    const text = generationFailure("llm_config", "回放未命中，请用 LLM_MODE=mock 或 record");
    expect(text).toContain("离线演示");
    expect(text).toContain("在线生成并保存记录");
    expect(text).not.toMatch(/LLM_MODE|mock|record/u);
  });
  it("渲染错误提示时不显示机器标识、传输记录和模型原文", () => {
    const markup = renderToStaticMarkup(createElement(TimelinePanel, {state:{
      ...initialGenerateState, status:"error",
      terminal:{kind:"error", seq:4, retryable:true, code:"llm_timeout", message:"internal detail"},
      anomalies:[{kind:"malformed", seq:1, note:"bad frame"}],
      fieldErrors:[{seq:2,index:0,id:"q_broken",raw:"private content",codes:["E_BLOOM_INVALID"],resolvedBySeq:null}],
      repairs:[{seq:3,id:"q_broken",round:1,status:"failed",codesBefore:["E_BLOOM_INVALID"],codesAfter:["E_BLOOM_INVALID"]}],
    }}));
    expect(markup).toContain("等待生成结果超时");
    expect(markup).toContain("请重新选择这道题考查的能力");
    expect(markup).not.toMatch(/q_broken|E_BLOOM|bad frame|internal detail|private content/u);
  });
});

it("保留旧服务返回的可用位置，避免显示程序路径和配置名", () => {
  expect(readableMessage("表单未通过发布校验：E_SCORE_SUM@meta.totalScore、E_ANSWER_MISSING@items[2].answer"))
    .toBe("请先修改以下问题：题目分值之和与总分不一致、第 3 项 · 请补全答案并检查允许误差");
  expect(readableMessage("请检查第 2 题的单位")).toBe("请检查第 2 题的单位");
  expect(readableMessage("缺少必答项 q_abc")).not.toContain("q_abc");
  expect(readableMessage("LLM_API_KEY is empty")).toContain("检查服务地址和模型密钥");
});

it("只把独立技术标记当作诊断，保留含相似字母的正常文字", () => {
  for (const message of ["请核对 Original Text 的拼写", "JSONPath 示例缺少括号", "请检查 FAQ_code 选项"]) {
    expect(readableMessage(message)).toBe(message);
  }
  for (const message of ["生成失败：E_FIG_X_RANGE", "fetch failed", "题目 id 不合法", "版本快照损坏", "异常 Zod", "mock模式"]) {
    expect(readableMessage(message)).not.toContain(message);
  }
});
