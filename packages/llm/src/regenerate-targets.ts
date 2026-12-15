import { normalizeBlueprintItems } from "./replay-key.ts";
/** 仅从可信蓝图题位和当前卷面推导目标，保留原题标识及评分约束。 */
import {
  assertNever, resolveBlueprintItemBindings,
  type BlueprintItemSpec, type DifficultyLevel, type FieldType,
  type FormBlueprint, type FormItem, type FormKind,
} from "@intentform/schema";
import { LlmError } from "./errors.ts";
import { formatQuestionId } from "./generate-batches.ts";

export interface RegenerateItemsInput {
  readonly requirement: string;
  readonly kind: FormKind;
  readonly mode: "single" | "missing";
  readonly blueprint?: FormBlueprint;
  readonly existingItems: readonly FormItem[];
  readonly targetItemId?: string;
  readonly missingNumbers?: readonly number[];
  readonly instruction?: string;
  readonly signal?: AbortSignal;
}

export interface ResolvedRegenerateTarget {
  readonly id: string;
  readonly number?: number;
  readonly section?: number;
  readonly sectionTitle?: string;
  readonly type: Exclude<FieldType, "section">;
  readonly score?: number;
  readonly knowledgePoint?: string;
  readonly knowledgePointName?: string;
  readonly difficulty?: DifficultyLevel;
  readonly action?: string;
  readonly material?: string;
  readonly pitfall?: string;
  readonly rubric?: string;
  readonly previousItem?: FormItem;
}

export function scoreOf(item: FormItem): number | undefined {
  switch (item.type) {
    case "single":
    case "multi":
    case "fill":
    case "number":
    case "short":
      return item.score;
    case "scale":
    case "section":
      return undefined;
    default:
      return assertNever(item);
  }
}

export function knowledgePointOf(item: FormItem): string | undefined {
  switch (item.type) {
    case "single":
    case "multi":
    case "fill":
    case "number":
    case "short":
      return item.knowledgePoint;
    case "scale":
    case "section":
      return undefined;
    default:
      return assertNever(item);
  }
}

function inferTypeFromSectionTitle(title: string): Exclude<FieldType, "section"> | undefined {
  if (/多选|多项选/u.test(title)) return "multi";
  if (/单选|单项选/u.test(title)) return "single";
  if (/填空/u.test(title)) return "fill";
  if (/数值|计算填空/u.test(title)) return "number";
  if (/解答|简答|计算题|证明题|主观/u.test(title)) return "short";
  if (/量表|评分/u.test(title)) return "scale";
  return undefined;
}

function allocateFreeId(baseId: string, occupied: ReadonlySet<string>): string {
  const clean = baseId.toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 26);
  const prefix = clean.length >= 3 ? clean : `q_${clean || "new"}`;
  if (!occupied.has(prefix)) return prefix;
  for (let suffix = 2; suffix <= 999; suffix += 1) {
    const candidate = `${prefix}_${String(suffix)}`.slice(0, 32);
    if (!occupied.has(candidate)) return candidate;
  }
  return `${prefix.slice(0, 20)}_${String(Date.now()).slice(-8)}`;
}

function sectionNumberForPosition(blueprint: FormBlueprint, number: number): number {
  let acc = 0;
  for (let index = 0; index < blueprint.sections.length; index += 1) {
    acc += blueprint.sections[index]?.count ?? 0;
    if (number <= acc) return index + 1;
  }
  return Math.max(1, blueprint.sections.length);
}

/**
 * 问卷（survey）字段纪律（P1-7）：问卷题严禁携带答案、分值、bloom、知识点或非空解析。
 * `validateLine` 对 `short.score` 与 `bloom`/`knowledgePoint` 较为宽松，A2 在此统一收严。
 */
export function surveyFieldViolation(node: FormItem): string | undefined {
  if (node.type === "section" || node.type === "scale") return undefined;
  if ("answer" in node && node.answer !== undefined) return "问卷题不能带 answer";
  if ("score" in node && node.score !== undefined) return "问卷题不能带 score";
  if ("bloom" in node && node.bloom !== undefined) return "问卷题不能带 bloom";
  if ("knowledgePoint" in node && node.knowledgePoint !== undefined) {
    return "问卷题不能带 knowledgePoint";
  }
  if ("explanation" in node && node.explanation !== undefined && node.explanation.trim() !== "") {
    return "问卷题不能带 explanation";
  }
  return undefined;
}

/**
 * 解析本次需要重生成或补齐的目标清单（纯函数，单测可直接断言槽位与规格归属）。
 */
export function resolveRegenerateTargets(
  input: RegenerateItemsInput,
): readonly ResolvedRegenerateTarget[] {
  const blueprint =
    input.blueprint === undefined ? undefined : normalizeBlueprintItems(input.blueprint);
  if (blueprint !== undefined && input.kind !== blueprint.kind) {
    throw new LlmError("llm_config", "请求表单类型与蓝图 kind 不一致", {
      detail: `input.kind=${input.kind}, blueprint.kind=${blueprint.kind}`,
    });
  }
  const kpNames = new Map(
    (blueprint?.knowledgePoints ?? []).map((kp) => [kp.id, kp.name] as const),
  );
  const existingQuestions = input.existingItems.filter((item) => item.type !== "section");

  if (input.mode === "single") {
    const targetId = input.targetItemId?.trim() ?? "";
    const targetItem = input.existingItems.find((item) => item.id === targetId);
    if (targetItem === undefined || targetItem.type === "section") {
      throw new LlmError("llm_config", "未找到可重生成的目标题目，请刷新预览后重试", {
        detail: `targetItemId=${targetId} not found or is section`,
      });
    }

    // P1-3：只有 `binding.matched === true`（全卷题位可信且分节/题型/主考点无冲突）时才借用蓝图规格，
    // 绝不从残卷错位后的不可信绑定借隔壁题的规格；分值与主考点始终以当前题目自身为基准。
    const binding =
      blueprint === undefined
        ? undefined
        : resolveBlueprintItemBindings(input.existingItems, blueprint).get(targetItem.id);
    const trustedSpec: BlueprintItemSpec | undefined =
      binding?.matched === true ? binding.spec : undefined;
    const resolvedSection = trustedSpec?.section;
    const sectionTitle =
      resolvedSection === undefined ? undefined : blueprint?.sections[resolvedSection - 1]?.title;
    const ownScore = scoreOf(targetItem);
    const ownKp = knowledgePointOf(targetItem);
    const resolvedScore =
      input.kind === "survey" ? undefined : (ownScore ?? trustedSpec?.score);
    const kpId = input.kind === "survey" ? undefined : (ownKp ?? trustedSpec?.knowledgePoint);

    return [
      {
        id: targetItem.id,
        ...(trustedSpec?.number === undefined ? {} : { number: trustedSpec.number }),
        ...(resolvedSection === undefined ? {} : { section: resolvedSection }),
        ...(sectionTitle === undefined ? {} : { sectionTitle }),
        type: targetItem.type,
        ...(resolvedScore === undefined ? {} : { score: resolvedScore }),
        ...(kpId === undefined ? {} : { knowledgePoint: kpId }),
        ...(kpId === undefined ? {} : { knowledgePointName: kpNames.get(kpId) ?? kpId }),
        ...(trustedSpec?.difficulty === undefined ? {} : { difficulty: trustedSpec.difficulty }),
        ...(trustedSpec?.action === undefined ? {} : { action: trustedSpec.action }),
        ...(trustedSpec?.material === undefined ? {} : { material: trustedSpec.material }),
        ...(trustedSpec?.pitfall === undefined ? {} : { pitfall: trustedSpec.pitfall }),
        ...(trustedSpec?.rubric === undefined ? {} : { rubric: trustedSpec.rubric }),
        previousItem: targetItem,
      },
    ];
  }

  if (blueprint === undefined) {
    throw new LlmError("llm_config", "缺题补齐必须提供已确认的蓝图", {
      detail: "missing blueprint for mode=missing",
    });
  }
  const uniqueNumbers = [...new Set(input.missingNumbers ?? [])].sort((left, right) => left - right);
  if (uniqueNumbers.length === 0) {
    throw new LlmError("llm_config", "请至少指定一道需要补齐的题号");
  }
  for (const number of uniqueNumbers) {
    if (!Number.isInteger(number) || number < 1 || number > blueprint.totalCount) {
      throw new LlmError(
        "llm_config",
        `缺失题号 ${String(number)} 超出蓝图题量范围（1–${String(blueprint.totalCount)}）`,
        { detail: `invalid missing number ${String(number)} for totalCount=${String(blueprint.totalCount)}` },
      );
    }
  }

  const occupiedIds = new Set(input.existingItems.map((item) => item.id));
  const specByNumber = new Map(
    (blueprint.items ?? []).map((spec) => [spec.number, spec] as const),
  );

  // 无逐题规格的旧蓝图兜底：按题型缺口、知识点缺口与剩余分值推算缺失题的合理规格。
  const actualTypeCounts = new Map<FieldType, number>();
  const actualKps = new Set<string>();
  let actualScore = 0;
  for (const item of existingQuestions) {
    actualTypeCounts.set(item.type, (actualTypeCounts.get(item.type) ?? 0) + 1);
    const kp = knowledgePointOf(item);
    if (kp !== undefined) actualKps.add(kp);
    actualScore += scoreOf(item) ?? 0;
  }
  const missingKps = blueprint.knowledgePoints
    .map((kp) => kp.id)
    .filter((id) => !actualKps.has(id));
  let remainingScore = Math.max(0, blueprint.totalScore - actualScore);
  const remainingTypeDeficit = new Map<Exclude<FieldType, "section">, number>();
  for (const [rawType, planned] of Object.entries(blueprint.typeMix)) {
    if (rawType === "section" || planned === undefined) continue;
    const type = rawType as Exclude<FieldType, "section">;
    const deficit = Math.max(0, planned - (actualTypeCounts.get(type) ?? 0));
    if (deficit > 0) remainingTypeDeficit.set(type, deficit);
  }

  const targets: ResolvedRegenerateTarget[] = [];
  uniqueNumbers.forEach((number, idx) => {
    const id = allocateFreeId(formatQuestionId(number), occupiedIds);
    occupiedIds.add(id);
    const spec = specByNumber.get(number);
    if (spec !== undefined) {
      const sectionTitle = blueprint.sections[spec.section - 1]?.title;
      targets.push({
        id,
        number: spec.number,
        section: spec.section,
        ...(sectionTitle === undefined ? {} : { sectionTitle }),
        type: spec.type,
        score: spec.score,
        knowledgePoint: spec.knowledgePoint,
        knowledgePointName: kpNames.get(spec.knowledgePoint) ?? spec.knowledgePoint,
        difficulty: spec.difficulty,
        action: spec.action,
        ...(spec.material === undefined ? {} : { material: spec.material }),
        ...(spec.pitfall === undefined ? {} : { pitfall: spec.pitfall }),
        ...(spec.rubric === undefined ? {} : { rubric: spec.rubric }),
      });
      return;
    }

    const sectionNumber = sectionNumberForPosition(blueprint, number);
    const sectionTitle = blueprint.sections[sectionNumber - 1]?.title;
    const inferredFromTitle =
      sectionTitle === undefined ? undefined : inferTypeFromSectionTitle(sectionTitle);
    let chosenType: Exclude<FieldType, "section"> | undefined =
      inferredFromTitle !== undefined && (remainingTypeDeficit.get(inferredFromTitle) ?? 0) > 0
        ? inferredFromTitle
        : undefined;
    if (chosenType === undefined) {
      for (const [candidate, count] of remainingTypeDeficit.entries()) {
        if (count > 0) {
          chosenType = candidate;
          break;
        }
      }
    }
    chosenType ??= inferredFromTitle ?? (input.kind === "survey" ? "single" : "short");
    const prevDeficit = remainingTypeDeficit.get(chosenType) ?? 0;
    if (prevDeficit > 0) remainingTypeDeficit.set(chosenType, prevDeficit - 1);

    const remainingCount = uniqueNumbers.length - idx;
    const inferredScore =
      input.kind === "quiz" && chosenType !== "scale"
        ? Math.max(1, Math.round(remainingScore / Math.max(1, remainingCount)))
        : undefined;
    if (inferredScore !== undefined) {
      remainingScore = Math.max(0, remainingScore - inferredScore);
    }
    const kpId =
      missingKps[idx] ??
      blueprint.knowledgePoints[idx % Math.max(1, blueprint.knowledgePoints.length)]?.id;

    targets.push({
      id,
      number,
      section: sectionNumber,
      ...(sectionTitle === undefined ? {} : { sectionTitle }),
      type: chosenType,
      ...(inferredScore === undefined ? {} : { score: inferredScore }),
      ...(kpId === undefined ? {} : { knowledgePoint: kpId }),
      ...(kpId === undefined ? {} : { knowledgePointName: kpNames.get(kpId) ?? kpId }),
    });
  });

  return targets;
}
