/**
 * 旧演示工具曾把运行标记写进卷面。只在展示副本上处理明确可识别的旧模板，
 * 不改数据库、回放文件、学生作答、题目编号或评分依据。
 */
import { choiceLabel, readableChoiceReason } from "./choice.ts";
import type { FormItem, FormSchema } from "./types.ts";

const OLD_SECTION_NOTE = "mock 模式输出，仅用于联调";
const OLD_EXPLANATION = "mock：这道题的解析由演示脚本写入";
const OLD_PLACEHOLDER = "mock：补题脚本生成的占位题";
const SAMPLE_STEMS = new Map([
  ["q_single", "示例单选题："],
  ["q_repair_demo", "示例单选题（故意写坏）："],
  ["q_verify_demo", "示例核对题："],
  ["q_fill", "示例填空题："],
  ["q_number", "示例数值题："],
  ["q_short", "示例简答题："],
]);

const SURVEY_STEMS = new Map([
  ["s_feedback", "这次课程最有收获的一点是什么？"],
  ["s_confidence", "你对本章内容的掌握信心有多大？"],
  ["s_suggest", "还有什么建议？"],
]);

const OLD_EDIT = /(?:\s*[（(]mock\s+改写[）)])+\s*$/u;
const ORIGINAL_STEMS = new Map([
  ["示例单选题：$2+2$ 等于几？", "q_single"],
  ["示例单选题（故意写坏）：$3\\times3$ 等于几？", "q_repair_demo"],
  ["示例核对题：$3\\times 4$ 等于几？", "q_verify_demo"],
  ["示例填空题：$12-___=7$ 中填什么？", "q_fill"],
  ["示例数值题：$\\sqrt{81}$ 等于多少？", "q_number"],
  ["示例简答题：还有什么想补充的？\n（1）写一条建议；\n（2）说明理由。", "q_short"],
]);

/** 仅识别旧离线脚本产生的整句。答案已经修改时，不能把旧解答直接说成新答案。 */
function oldChoiceExplanation(item: FormItem): string | undefined {
  if ((item.type !== "single" && item.type !== "multi") || !item.explanation || !item.answer) return;
  const prefix = "【演示解析】依据题干条件逐步推导与验算，最终标准答案为：";
  const reasonPrefix = "依据最新标准答案（";
  if (!item.explanation.startsWith(prefix) && !item.explanation.startsWith(reasonPrefix)) return;
  const ids = item.type === "single" ? [item.answer] : item.answer;
  const old = (item.type === "single" ? "选项 " : "") + ids.map(id => {
    const option = item.options.find(opt => opt.id === id);
    return option ? id.toUpperCase()+"（"+option.text+"）" : "";
  }).join("、");
  const shown = ids.map(id => choiceLabel(item.options,id)).join("、");
  if (item.explanation === prefix + old + "。") return "演示答案 · " + shown + "。";
  const reason = reasonPrefix + old + "）更新解析：";
  if (item.explanation.startsWith(reason)) {
    return "演示解析 · " + readableChoiceReason(item.options,item.explanation.slice(reason.length));
  }
  // 旧脚本拼出的整段内容仍能逐项匹配，但教师改过答案或选项顺序。
  const summary = item.explanation.startsWith(prefix)
    ? item.explanation.slice(prefix.length).replace(/。$/u, "")
    : item.explanation.slice(reasonPrefix.length).split("）更新解析：")[0];
  if (!summary || !(item.explanation.startsWith(prefix)
    ? item.explanation.endsWith("。") : item.explanation.includes("）更新解析："))) return;
  let rest = summary;
  if (item.type === "single") {
    if (!rest.startsWith("选项 ")) return;
    rest = rest.slice("选项 ".length);
  }
  const previous: string[] = [];
  while (rest) {
    const option = item.options.find(opt => rest.startsWith(opt.id.toUpperCase()+"（"+opt.text+"）"));
    if (!option || previous.includes(option.id)) return;
    previous.push(option.id);
    rest = rest.slice(option.id.length+option.text.length+2);
    if (!rest) break;
    if (item.type !== "multi" || !rest.startsWith("、") || rest.length < 2) return;
    rest = rest.slice(1);
  }
  if (!previous.length) return;
  return previous.length === ids.length && previous.every(id => ids.includes(id))
    ? "演示答案 · " + shown + "。"
    : "这道题的答案已修改，原演示解析不再适用。";
}

const REGENERATED_STEMS = new Set([
  "你对本节掌握程度如何？",
  "你希望重点复习哪些内容？",
  "请写出你的核心疑问 ____。",
  "你本周预计投入多少分钟复习？",
  "请为当前难度评分",
  "请简述你的建议",
  "设 $f(x)=x^2-2x+3$，则 $f(1)$ 的值为",
  "关于函数 $g(x)=x^2-4$，下列说法正确的是",
  "若 $2x+1=7$，则 $x=$ ____。",
  "求 $3^2+4^2$ 的算术平方根。",
  "自评掌握度",
  "已知二次函数 $f(x)=x^2-2ax+1$，试讨论其在区间 $[0,2]$ 上的最小值。",
]);

function isDemoSection(item: FormItem): boolean {
  return item.type === "section" && (item.id === "sec_main" || item.id === "sec_survey")
    && (item.description === OLD_SECTION_NOTE ||
      (item.description === OLD_EXPLANATION && OLD_EDIT.test(item.title)));
}

export function itemForDisplay(item: FormItem): FormItem {
  const clean = item.title.replace(OLD_EDIT, "");
  if (isDemoSection(item) && item.type === "section") {
    const title = !clean.trim() || /^模拟(?:表单|问卷)：/u.test(clean)
      ? item.id === "sec_main" ? "基础练习" : "课程反馈"
      : clean;
    return { ...item, title, description: "本页使用演示题目。" };
  }
  const explanation = "explanation" in item ? item.explanation : undefined;
  const originalId = ORIGINAL_STEMS.get(clean);
  const demoId = originalId && (clean !== item.title || explanation === OLD_EXPLANATION ||
    explanation === "bloom 与答案都是错的，用来演示修复环。" || explanation === "故意写错为 7 以验证独立核对")
    ? originalId : item.id;
  const prefix = SAMPLE_STEMS.get(demoId);
  const sample = prefix !== undefined && item.title.startsWith(prefix);
  let title = item.title;
  // 同一试卷可以混有演示题与自编题，不能根据其他题的来源删掉教学文字。
  if (sample || SURVEY_STEMS.get(item.id) === clean || explanation === OLD_EXPLANATION || explanation === OLD_PLACEHOLDER) {
    title = clean;
    if (sample && title.length > prefix.length) title = title.slice(prefix.length);
  }
  // 旧版离线换题的固定前缀，同时要求命中当时的题干，保留普通教学文字。
  const oldStem = /（(?:重生成|补齐)）：(.+)$/u.exec(clean)?.[1];
  if (oldStem && REGENERATED_STEMS.has(oldStem)) title = oldStem;
  if (explanation === OLD_PLACEHOLDER && /（(?:remember|understand|apply|analyze|evaluate|create)）练习$/u.test(title)) {
    title = "演示练习（题干待补充）";
  }
  const updated = title && title !== item.title ? { ...item, title } : item;
  if (!("explanation" in updated)) return updated;
  if (explanation === OLD_EXPLANATION || explanation === OLD_PLACEHOLDER) {
    return { ...updated, explanation: "这是一道演示题，暂无解析。" };
  }
  if (demoId === "q_repair_demo" && explanation === "bloom 与答案都是错的，用来演示修复环。") {
    return { ...updated, explanation: "这是一道演示题，暂无解析。" };
  }
  if (demoId === "q_verify_demo" && explanation === "故意写错为 7 以验证独立核对") {
    return { ...updated, explanation: "这道演示题的答案可能有误，请与老师核对。" };
  }
  const shown = oldChoiceExplanation(updated);
  return shown ? { ...updated, explanation: shown } : updated;
}

/** 列表中的旧卷名可能是当时分节标题的截断版本。还需匹配旧模板说明，避免改写教师同名内容。 */
export function demoTitleForDisplay(title: string, schema: FormSchema): string {
  if (!/^模拟(?:表单|问卷)：/u.test(title)) return title;
  const section = schema.items.find(isDemoSection);
  if (!section || !section.title.startsWith(title)) return title;
  return itemForDisplay(section).title;
}

export function formForDisplay(schema: FormSchema): FormSchema {
  const items = schema.items.map(itemForDisplay);
  if (items.every((item, index) => item === schema.items[index])) return schema;
  const title = demoTitleForDisplay(schema.meta.title, schema);
  return { ...schema, meta: { ...schema.meta, title }, items };
}
