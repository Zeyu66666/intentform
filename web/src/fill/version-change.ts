import { assertNever, type AnswerValue, type FillViewResponse, type PublicFormItem } from "@intentform/schema";
import { isAnswered, type AnswerState } from "./answers";

export interface VersionChange {
  readonly kept: AnswerState;
  readonly discarded: readonly number[];
  readonly firstChanged?: string;
}

type Question = Exclude<PublicFormItem, { readonly type: "section" }>;
type Section = Extract<PublicFormItem, { readonly type: "section" }>;
interface QuestionWithSection {
  readonly item: Question;
  readonly section?: Section | undefined;
}

function questions(items: readonly PublicFormItem[]) {
  let section: Section | undefined;
  const byId = new Map<string, QuestionWithSection>();
  for (const item of items) {
    if (item.type === "section") section = item;
    else byId.set(item.id, { section, item });
  }
  return byId;
}

function sameMaterial(a: PublicFormItem | undefined, b: PublicFormItem | undefined): boolean {
  return a?.id === b?.id && a?.title === b?.title &&
    a?.image?.assetId === b?.image?.assetId && a?.image?.alt === b?.image?.alt;
}

// 选项顺序和读屏说明会影响作答。对象属性次序、分值、必答状态不会。
function unchanged(before: QuestionWithSection, after: QuestionWithSection | undefined): boolean {
  if (!after || !sameMaterial(before.section, after.section) ||
      before.section?.description !== after.section?.description) return false;
  const a = before.item;
  const b = after.item;
  if (a.type !== b.type || !sameMaterial(a, b)) return false;
  switch (a.type) {
    case "single":
    case "multi":
      return (b.type === "single" || b.type === "multi") && a.options.length === b.options.length &&
        a.options.every((option, index) => option.id === b.options[index]?.id && option.text === b.options[index]?.text);
    case "fill":
      return b.type === "fill" && a.blankCount === b.blankCount;
    case "short":
      return b.type === "short" && a.maxLength === b.maxLength;
    case "scale":
      return b.type === "scale" && a.min === b.min && a.max === b.max &&
        a.labels?.[0] === b.labels?.[0] && a.labels?.[1] === b.labels?.[1];
    case "number":
      return true;
    default:
      return assertNever(a);
  }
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
  for (const [id, previous] of prior) {
    ordinal++;
    const value = answers[id];
    if (!Object.hasOwn(answers, id) || !isAnswered(value)) continue;
    if (unchanged(previous, latest.get(id))) kept[id] = value;
    else discarded.push(ordinal);
  }
  const firstChanged = [...latest].find(([id, current]) => !unchanged(current, prior.get(id)))?.[0];
  return { kept, discarded, ...(firstChanged ? { firstChanged } : {}) };
}
