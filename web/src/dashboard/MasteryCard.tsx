/**
 * 班级「知识点 × 布鲁姆层级」掌握率热力矩阵与前后测对比卡片（P46）。
 *
 * 硬约束：
 * - 纯 CSS Grid + tokens.css 语义色（bg/surface/line/ink/muted/accent/danger/success），
 *   不引图表库、不写 `dark:`。
 * - 点击单元格切换补救靶向；「生成补救卷」按非阻塞 Loading/Error 运行，成功后
 *   将交接包写入 `sessionStorage` 并跳转到生成页 `/`。
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import {
  BLOOM_LEVELS,
  type BloomLevel,
  type DerivedFromComparison,
  type MasteryDistractorRef,
  type MasteryMatrix,
  type RemedialTarget,
} from "@intentform/schema";

import { describeFailure } from "../api/failures";
import type { TeacherApi } from "../api/teacher";
import { BLOOM_LABELS } from "../bloom";
import { Link } from "../Link";
import { MathText } from "../render/Latex";
import { routeToPath } from "../router";
import { navigate } from "../useRoute";
import { formatRateDelta, ratePercentText } from "./model";
import {
  defaultWeakTargets,
  masteryTone,
  saveRemedialHandoff,
  toggleRemedialTarget,
} from "./remediation";

export interface MasteryCardProps {
  readonly formId: string;
  readonly formTitle: string;
  readonly matrix: MasteryMatrix;
  readonly api: Pick<TeacherApi, "remedialBlueprint">;
}

interface DistractorNote {
  readonly objectiveId: string;
  readonly objectiveName: string;
  readonly bloom: BloomLevel;
  readonly distractor: MasteryDistractorRef;
}

const DEFAULT_REMEDIAL_COUNT = 6;
const MAX_TARGETS = 12;

function isTargetSelected(
  targets: readonly RemedialTarget[],
  objectiveId: string,
  bloom: BloomLevel,
): boolean {
  return targets.some(
    (target) => target.objectiveId === objectiveId && target.bloom === bloom,
  );
}

function collectDistractorNotes(matrix: MasteryMatrix): readonly DistractorNote[] {
  const notes: DistractorNote[] = [];
  for (const row of matrix.rows) {
    for (const bloom of BLOOM_LEVELS) {
      const cell = row.cells[bloom];
      if (cell.topDistractor !== undefined) {
        notes.push({
          objectiveId: row.objectiveId,
          objectiveName: row.objectiveName,
          bloom,
          distractor: cell.topDistractor,
        });
      }
    }
  }
  return notes;
}

export function MasteryCard({
  formId,
  formTitle,
  matrix,
  api,
}: MasteryCardProps): JSX.Element | null {
  const [selectedTargets, setSelectedTargets] = useState<readonly RemedialTarget[]>(() =>
    defaultWeakTargets(matrix),
  );
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    setSelectedTargets(defaultWeakTargets(matrix));
    setError(null);
  }, [formId, matrix]);

  const distractorNotes = useMemo(() => collectDistractorNotes(matrix), [matrix]);

  if (matrix.rows.length === 0) return null;

  async function handleGenerate(): Promise<void> {
    if (generating || selectedTargets.length === 0) return;
    setGenerating(true);
    setError(null);
    const outcome = await api.remedialBlueprint(formId, {
      targets: selectedTargets.slice(0, MAX_TARGETS),
      totalCount: DEFAULT_REMEDIAL_COUNT,
    });
    if (!alive.current) return;
    setGenerating(false);
    if (!outcome.ok) {
      setError(
        describeFailure(outcome.failure, {
          notFound: "未找到该测验或版本",
        }),
      );
      return;
    }
    saveRemedialHandoff({
      sourceFormId: formId,
      sourceTitle: formTitle,
      requirement: outcome.data.requirement,
      blueprint: outcome.data.blueprint,
      weakSummary: outcome.data.weakSummary,
    });
    navigate("/");
  }

  return (
    <section className="rounded-md border border-line bg-surface" data-testid="dash-mastery">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h2 className="m-0 text-base font-semibold text-ink">知识点掌握</h2>
        <button
          type="button"
          data-testid="generate-remedial"
          disabled={generating || selectedTargets.length === 0}
          onClick={() => {
            void handleGenerate();
          }}
          className="min-h-[36px] rounded-sm bg-accent px-3 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {generating ? "正在生成巩固练习…" : "生成巩固练习"}
        </button>
      </div>

      {error === null ? null : (
        <p
          role="alert"
          data-testid="remedial-error"
          className="m-0 border-b border-line px-3 py-2 text-xs text-danger"
        >
          {error}
        </p>
      )}

      <div className="overflow-x-auto">
        <div
          data-testid="mastery-matrix"
          className="grid min-w-[640px] grid-cols-[minmax(140px,1.5fr)_repeat(6,minmax(72px,1fr))] gap-1 p-3"
        >
          <div className="px-2 py-1 text-xs font-medium text-muted">知识点</div>
          {BLOOM_LEVELS.map((bloom) => (
            <div key={bloom} className="px-2 py-1 text-center text-xs font-medium text-muted">
              {BLOOM_LABELS[bloom]}
            </div>
          ))}

          {matrix.rows.map((row) => (
            <Fragment key={row.objectiveId}>
              <div className="flex flex-col justify-center rounded-sm border border-line bg-bg px-2 py-1">
                <span className="text-sm font-medium text-ink">{row.objectiveName}</span>
                <span className="text-xs tabular-nums text-muted">
                  {ratePercentText(row.overallRate)}
                </span>
              </div>

              {BLOOM_LEVELS.map((bloom) => {
                const cell = row.cells[bloom];
                const selected = isTargetSelected(selectedTargets, row.objectiveId, bloom);
                const tone = masteryTone(cell.rate);
                const baseSurface = cell.rate === null ? "border-line" : "bg-surface";
                const selectedRing = selected ? "ring-2 ring-accent" : "";
                return (
                  <button
                    key={bloom}
                    type="button"
                    data-testid={`mastery-cell-${row.objectiveId}-${bloom}`}
                    aria-pressed={selected}
                    disabled={cell.itemCount === 0}
                    onClick={() => {
                      setSelectedTargets((current) =>
                        toggleRemedialTarget(current, row.objectiveId, bloom),
                      );
                    }}
                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-sm border px-1 py-1 text-xs transition-colors disabled:cursor-default disabled:opacity-70 ${baseSurface} ${tone} ${selectedRing}`}
                  >
                    <span className="font-semibold tabular-nums">
                      {ratePercentText(cell.rate)}
                    </span>
                    <span className="text-xs tabular-nums text-muted">
                      {`${String(cell.itemCount)} 题`}
                    </span>
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>
      </div>

      {distractorNotes.length === 0 ? null : (
        <ul
          data-testid="mastery-distractors"
          className="m-0 flex list-none flex-col gap-1 border-t border-line px-3 py-2 text-xs text-muted"
        >
          {distractorNotes.map((note) => (
            <li key={`${note.objectiveId}-${note.bloom}-${note.distractor.itemId}`}>
              <span className="font-medium text-ink">{note.objectiveName}</span>
              {" · "}
              <span>{BLOOM_LABELS[note.bloom]}</span>
              {"：「"}
              <MathText text={note.distractor.itemTitle} />
              {"」易错选「"}
              <MathText text={note.distractor.optionLabel} />
              {`」（${ratePercentText(note.distractor.rate)}）`}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** 巩固卷与原测验的前后测掌握率对比卡。 */
export function DerivedFromCard({
  comparison,
}: {
  readonly comparison: DerivedFromComparison;
}): JSX.Element {
  return (
    <section className="rounded-md border border-line bg-surface" data-testid="dash-derived-from">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <h2 className="m-0 text-base font-semibold text-ink">对比原测验</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Link
            href={routeToPath({ name: "dashboard", formId: comparison.sourceFormId })}
            className="text-accent underline underline-offset-2"
          >
            {`${comparison.sourceFormTitle} · 第 ${String(comparison.sourceVersionN)} 版`}
          </Link>
          <span className="tabular-nums">
            {`原 ${String(comparison.sourceSubmissionCount)} 份 → 现 ${String(comparison.currentSubmissionCount)} 份`}
          </span>
        </div>
      </div>

      {comparison.comparisons.length === 0 ? (
        <p className="m-0 px-3 py-2 text-sm text-muted">暂无可对照的知识点</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {comparison.comparisons.map((kp) => {
            const deltaTone =
              kp.delta === null
                ? "text-muted"
                : kp.delta > 0
                  ? "text-success"
                  : kp.delta < 0
                    ? "text-danger"
                    : "text-muted";
            return (
              <li
                key={kp.objectiveId}
                data-testid={`derived-kp-${kp.objectiveId}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <span className="font-medium text-ink">{kp.objectiveName}</span>
                <div className="flex items-center gap-3 tabular-nums">
                  <span className="text-ink">
                    {`${ratePercentText(kp.beforeRate)} → ${ratePercentText(kp.afterRate)}`}
                  </span>
                  <span className={`font-semibold ${deltaTone}`}>
                    {formatRateDelta(kp.delta)}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
