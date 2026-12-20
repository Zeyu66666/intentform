import {
  LIMITS, blindReviewBatches,
  type IndependentReviewRow, type ReviewFinding, type ReviewTask,
} from "@intentform/schema";

const LOCAL_FACTUAL: ReadonlySet<ReviewFinding["kind"]> = new Set([
  "condition", "options", "answer", "rubric",
]);
const FINALE_TEXT = /压轴/u;
const COMPREHENSIVE_TEXT = /综合|分类讨论|论证|探究/u;

function taskText(task: ReviewTask): string {
  return [
    task.item.title,
    task.item.explanation ?? "",
    task.target?.action ?? "",
    task.target?.rubric ?? "",
  ].join("\n");
}

function sampleRank(task: ReviewTask, row: IndependentReviewRow | undefined): number {
  if (row?.source === "local" && row.findings.some(finding => LOCAL_FACTUAL.has(finding.kind))) return 6;
  const levels = new Set([task.target?.difficulty, row?.level, row?.target]);
  const text = taskText(task);
  // 先复核有解题捷径或条件疑问的压轴题，避免前部的普通简答占满一批。
  if (levels.has("advanced")) {
    const flagged = row?.source === "local" && row.findings.some(f=>
      f.kind==="bypass" || f.kind==="action" || f.kind==="uncertain" || f.kind==="difficulty");
    return flagged ? 5 : 4;
  }
  if (task.item.type === "short" || FINALE_TEXT.test(text)) return 3;
  if ((row?.findings.length ?? 0) > 0 || levels.has("comprehensive") || COMPREHENSIVE_TEXT.test(text)) return 2;
  if (row?.level === null) return 1;
  return 0;
}

export function selectReviewSample(
  risks: readonly ReviewTask[],
  local: readonly IndependentReviewRow[],
): readonly ReviewTask[] {
  const rows = new Map(local.map(row => [row.itemId, row]));
  const ranked = risks.map((task, index) => ({
    task, index, rank: sampleRank(task, rows.get(task.item.id)),
  }));
  ranked.sort((a, b) => b.rank - a.rank || a.index - b.index);
  const chosen: typeof ranked = [];
  for (const candidate of ranked) {
    if (chosen.length >= LIMITS.reviewBatchSize) break;
    const tasks = [...chosen.map(entry => entry.task), candidate.task];
    if (blindReviewBatches(tasks).length === 1) chosen.push(candidate);
  }
  chosen.sort((a, b) => a.index - b.index);
  return chosen.map(entry => entry.task);
}
