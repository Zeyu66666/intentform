/**
 * 看板薄弱点诊断与补救卷交接纯函数（P46）。
 *
 * 1. `masteryTone`: 只输出 tokens.css 映射的语义色类，不出现 `dark:`。
 * 2. `defaultWeakTargets`: 从矩阵挑出 `itemCount > 0 && rate !== null && rate < 0.75`
 *    的单元格；若全 >= 0.75，回退到得分率最低的那一格。
 * 3. `saveRemedialHandoff` / `consumeRemedialHandoff`: 通过 `sessionStorage` 在看板与
 *    生成页之间单次传递蓝图与需求，读取时用 `blueprintSchema.safeParse` 校验并立即清除。
 */

import {
  BLOOM_LEVELS,
  LIMITS,
  blueprintSchema,
  type RemedialBlueprintRequest,
  type BloomLevel,
  type FormBlueprint,
  type MasteryMatrix,
  type RemedialTarget,
} from "@intentform/schema";

export const REMEDIAL_HANDOFF_STORAGE_KEY = "intentform:remedial-handoff" as const;

const WEAK_THRESHOLD = 0.75;
const MAX_REMEDIAL_TARGETS = LIMITS.remedialTargetsMax;

export interface PracticeSource {
  readonly sourceFormId: string;
  readonly sourceVersionId?: string;
}

export interface RemedialHandoff extends PracticeSource {
  readonly sourceTitle: string;
  readonly requirement: string;
  readonly blueprint: FormBlueprint;
  readonly weakSummary: string;
}

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    if ("sessionStorage" in globalThis && globalThis.sessionStorage !== undefined) {
      return globalThis.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/** 掌握率语义样式类（纯语义 token，禁止 `dark:`）。 */
export function masteryTone(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "bg-bg text-muted";
  if (rate < 0.6) return "border-danger text-danger";
  if (rate < 0.8) return "border-accent text-accent";
  return "border-success text-success";
}

/**
 * 挑选默认薄弱目标：
 * - 优先选中 `itemCount > 0 && rate !== null && rate < 0.75` 的单元格（按得分率从低到高，最多 12 个）；
 * - 若所有有题单元格均 >= 0.75，则兜底取得分率最低的那一格；
 * - 若矩阵无可用数据，返回空数组。
 */
export function defaultWeakTargets(matrix: MasteryMatrix): readonly RemedialTarget[] {
  const candidates: {
    readonly objectiveId: string;
    readonly bloom: BloomLevel;
    readonly rate: number;
    readonly order: number;
  }[] = [];

  let order = 0;
  for (const row of matrix.rows) {
    for (const bloom of BLOOM_LEVELS) {
      const cell = row.cells[bloom];
      if (cell.itemCount > 0 && cell.rate !== null && Number.isFinite(cell.rate)) {
        candidates.push({
          objectiveId: row.objectiveId,
          bloom,
          rate: cell.rate,
          order,
        });
      }
      order += 1;
    }
  }

  if (candidates.length === 0) return [];

  const sorted = [...candidates].sort((a, b) =>
    a.rate !== b.rate ? a.rate - b.rate : a.order - b.order,
  );
  const weak = sorted.filter((entry) => entry.rate < WEAK_THRESHOLD);
  const chosen = weak.length > 0 ? weak.slice(0, MAX_REMEDIAL_TARGETS) : sorted.slice(0, 1);
  return chosen.map((entry) => ({
    objectiveId: entry.objectiveId,
    bloom: entry.bloom,
  }));
}

/** 切换单个矩阵单元格的选中状态（遵守服务端最多 12 个目标的上限）。 */
export function toggleRemedialTarget(
  targets: readonly RemedialTarget[],
  objectiveId: string,
  bloom: BloomLevel,
): readonly RemedialTarget[] {
  const exists = targets.some(
    (target) => target.objectiveId === objectiveId && target.bloom === bloom,
  );
  if (exists) {
    return targets.filter(
      (target) => !(target.objectiveId === objectiveId && target.bloom === bloom),
    );
  }
  if (targets.length >= MAX_REMEDIAL_TARGETS) return targets;
  return [...targets, { objectiveId, bloom }];
}

/** 教师选择较多考点时，每个选择都要有位置。固定当前查看的测验版本。 */
export function practiceRequest(versionId: string, selected: readonly RemedialTarget[]): RemedialBlueprintRequest {
  const targets = selected.slice(0, MAX_REMEDIAL_TARGETS);
  return { versionId, targets, totalCount: Math.max(LIMITS.remedialQuestionsDefault, targets.length) };
}

/** 只有交接成功才跳转，避免存储不可用时打开空白出题页。 */
export function saveRemedialHandoff(
  handoff: RemedialHandoff,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (storage === null) return false;
  try {
    storage.removeItem(REMEDIAL_HANDOFF_STORAGE_KEY);
    storage.setItem(REMEDIAL_HANDOFF_STORAGE_KEY, JSON.stringify(handoff));
    return true;
  } catch {
    return false;
  }
}

/** 读取并立即清除补救卷交接包；损坏或蓝图不合法时返回 `null`。 */
export function consumeRemedialHandoff(
  storage: StorageLike | null = defaultStorage(),
): RemedialHandoff | null {
  if (storage === null) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(REMEDIAL_HANDOFF_STORAGE_KEY);
    storage.removeItem(REMEDIAL_HANDOFF_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const sourceFormId = record["sourceFormId"];
  const sourceTitle = record["sourceTitle"];
  const versionId = record["sourceVersionId"];
  const requirement = record["requirement"];
  const weakSummary = record["weakSummary"];
  if (
    typeof sourceFormId !== "string" ||
    sourceFormId.trim() === "" ||
    (versionId !== undefined && (typeof versionId !== "string" || !versionId.trim())) ||
    typeof sourceTitle !== "string" ||
    typeof requirement !== "string" ||
    requirement.trim() === "" ||
    typeof weakSummary !== "string"
  ) {
    return null;
  }

  const blueprintResult = blueprintSchema.safeParse(record["blueprint"]);
  if (!blueprintResult.success) return null;

  return {
    sourceFormId: sourceFormId.trim(),
    ...(versionId !== undefined && { sourceVersionId: versionId.trim() }),
    sourceTitle,
    requirement,
    blueprint: blueprintResult.data,
    weakSummary,
  };
}
