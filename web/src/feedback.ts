/** 协议仍保留精确错误码和修复指令，页面给教师可采取的操作。 */
import type { ErrorCode, SseErrorCode } from "@intentform/schema";

export const QUESTION_ISSUE: Readonly<Record<ErrorCode, string>> = {
  E_DUP_ID: "有重复的题目或分节编号，请重新生成",
  E_ANSWER_NOT_IN_OPTIONS: "请从已有选项中选择正确答案",
  E_MULTI_ANSWER_INVALID: "请勾选所有正确选项，至少选一项",
  E_OPTIONS_INVALID: "请填写 2 至 8 个互不重复的选项",
  E_ANSWER_MISSING: "请补全答案并检查允许误差",
  E_SCORE_SUM: "题目分值之和与总分不一致",
  E_SURVEY_HAS_ANSWER: "问卷不计分，请移除答案和分值",
  E_LATEX_INVALID: "公式无法显示，请检查括号和公式符号",
  E_BLOOM_INVALID: "请重新选择这道题考查的能力",
  E_KP_UNKNOWN: "请从已有知识点中重新选择",
  E_ANSWER_DISPUTED: "两次作答的结果不一致，请核对答案",
  E_SCHEMA_SHAPE: "题目信息不完整或格式有误，请检查或重新生成",
};

const GENERATION_FAILURE: Readonly<Record<SseErrorCode, string>> = {
  llm_timeout: "等待生成结果超时，请稍后重试或减少一次生成的题量。",
  llm_upstream: "生成服务连接中断，请检查网络后重试。",
  llm_invalid_output: "部分题目未能生成。请检查现有题目，调整要求后再试。",
  llm_cancelled: "已取消生成。",
  llm_config: "当前模型无法使用，请在「模型设置」中检查生成方式和服务配置。",
  internal: "生成服务暂不可用，请稍后重试。",
};

export const REPLAY_HELP = "没有与本次要求匹配的生成记录。可在「模型设置」选择「离线演示」查看示例，或选择「在线生成并保存记录」重新生成。";

export function generationFailure(code: SseErrorCode, message: string): string {
  if (code === "llm_config" && /回放|录制|replay/iu.test(message)) return REPLAY_HELP;
  if (code === "llm_invalid_output" && /截断|长度上限|输出上限/u.test(message)) {
    return "本次内容过长，生成提前结束。请减少题量或缩短每题的解析。";
  }
  return GENERATION_FAILURE[code];
}

/** 兼容历史回放中的文字。只处理程序生成的摘要，不改题干、学生答案或原始记录。 */
export function progressSummary(summary: string): string {
  if (summary.startsWith("回放说明：")) return "本次展示以前保存的结果，未使用最新出题设置。";
  if (summary.startsWith("蓝图对照：")) return summary.endsWith("结构与蓝图有偏差")
    ? "实际出题与计划有差异，请在预览中核对。" : "题型、知识点和分节与计划一致。";
  if (/^按 .* 模式开始生成$/u.test(summary)) {
    if (summary.includes("mock")) return "离线演示使用固定示例，不会根据输入重新出题。";
    if (summary.includes("replay")) return "正在读取已保存的生成记录。";
    return summary.includes("record") ? "正在生成题目并保存记录。" : "正在生成题目。";
  }
  const validation = /^校验完成：(\d+) 个节点通过，(\d+) 行失败$/u.exec(summary);
  if (validation) {
    return validation[2] === "0"
      ? `题目和分节共 ${validation[1]} 项，均通过初次检查。`
      : `初次检查时有 ${validation[2]} 项未通过。`;
  }
  return summary.replace(/^蓝图已确认：/u, "已确认出题计划 · ").replace(/^蓝图共/u, "计划共")
    .replace(/已按 (\d+) 批并行生成以缩短耗时/u, "正在分 $1 批生成。")
    .replace(/尚有 (\d+) 题未落位，正在单独补齐该批剩余题目…/u, "缺少 $1 题，正在补齐…")
    .replace(/未落位/gu, "尚未生成").replace(/输出被截断/gu, "内容过长").replace(/请求波动/gu, "连接中断");
}

/** 兼容旧服务的 code@path 描述，位置按原表单的条目计（其中包含分节）。 */
export function readableMessage(message: string): string {
  if (/回放未命中|LLM_MODE=mock|缺少匹配录像/iu.test(message)) return REPLAY_HELP;
  if (/仅在 live \/ mock/u.test(message)) return "请切换到在线生成或离线演示后再试。";
  if (/LLM_API_KEY|API Key|apiKey|API 端点/iu.test(message)) {
    return "请在「模型设置」中检查服务地址和模型密钥。更换地址后需要重新填写密钥。";
  }
  if (/搜索端点|SEARCH_API/iu.test(message)) return "请在「模型设置」中检查搜索服务地址和密钥。";
  if (/ADMIN_EMAIL/u.test(message)) return "仅管理员可修改设置，请联系管理员。";
  if (message.startsWith("未知字段")) return "有些题目已变更，请刷新页面后重新检查作答内容。";
  if (message.startsWith("缺少必答项")) return "还有必答题未完成，请检查后再提交。";
  if (message.startsWith("多选题答案有重复选项")) return "多选题有重复选择，请重新勾选。";
  if (/\b(?:Origin|CSRF)\b|请求头/iu.test(message)) return "请从原链接重新打开页面，再试一次。";
  if (/请求体超过/u.test(message)) return "内容过多，请缩短文字或压缩图片后再试。";
  if (/^蓝图不合法|请求品类/u.test(message)) return "出题计划与本次要求不符，请检查题型和分值后重新生成计划。";
  if (/^(?:题目|表单|分节|选项) id (?:不合法|无效)/iu.test(message)) return "找不到对应内容，请刷新页面后再试。";
  if (/版本快照损坏|基准版本不存在/u.test(message)) return "无法打开这个版本，请刷新后再试或选择其他版本。";
  if (/配图资产/u.test(message)) return "找不到这张图，请重新上传或生成配图。";
  const readable = message.replace(/表单未通过发布校验：/gu, "请先修改以下问题：")
    .replace(/(E_[A-Z_]+)@([\w.[\]-]+)/gu, (_, code: string, path: string) => {
      const index = /^items\[(\d+)\]/u.exec(path)?.[1];
      const issue = Object.hasOwn(QUESTION_ISSUE, code) ? QUESTION_ISSUE[code as ErrorCode] : "请检查题目设置";
      return index === undefined ? issue : `第 ${Number(index) + 1} 项 · ${issue}`;
    });
  if (!readable.trim() || /^(?:Failed to fetch|NetworkError|HTTP |TypeError|Error:)|\b(?:schema|JSON|Zod|NDJSON|SSE|TypeError|SyntaxError|ReferenceError|AbortError|fetch failed|[a-z]+\.v\d+|[a-z]+Override|(?:q|kp|sec)_[a-z\d_-]+|(?:E|LLM)_[a-z\d_]+)\b|items\[|\b(?:live|mock|replay|record)\s*模式|字段|上游|端点|请求体|服务器返回了空响应/iu.test(readable)) {
    return "操作未完成。请检查填写的内容和设置，稍后再试。";
  }
  return readable;
}
