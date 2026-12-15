import type { AnswerValue, FillViewResponse, PublicFormItem } from "@intentform/schema";
import { isAnswered, type AnswerState } from "./answers";

export interface VersionChange {
  readonly kept: AnswerState;
  readonly discarded: readonly number[];
  readonly firstChanged?: string;
}

// 只比较学生看到的题目和所在分节的材料。仅分值、必答设置改变时，作答内容仍可复用。
function questions(items: readonly PublicFormItem[]) {
  let section: PublicFormItem | null = null;
  const byId = new Map<string, string>();
  for (const item of items) {
    if (item.type === "section") {
      section = item;
      continue;
    }
    byId.set(item.id, JSON.stringify([section, { ...item, required: undefined, score: undefined }]));
  }
  return byId;
}

/** 在当前页面内比对两份公开内容，既不持久化答案，也不复用提交凭据。 */
export function compareVersions(
  before: FillViewResponse,
  after: FillViewResponse,
  answers: AnswerState,
): VersionChange | null {
  if (before.formId !== after.formId || before.slug !== after.slug || before.form.meta.kind !== after.form.meta.kind) {
    return null;
  }
  const prior = questions(before.form.items);
  const latest = questions(after.form.items);
  const discarded: number[] = [];
  const kept: Record<string, AnswerValue> = {};
  let ordinal = 0;
  for (const [id, signature] of prior) {
    ordinal++;
    const value = answers[id];
    if (!Object.hasOwn(answers, id) || !isAnswered(value)) continue;
    if (latest.get(id) === signature) kept[id] = value;
    else discarded.push(ordinal);
  }
  const firstChanged = [...latest.keys()].find(id => prior.get(id) !== latest.get(id));
  return { kept, discarded, ...(firstChanged ? { firstChanged } : {}) };
}
