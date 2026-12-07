/**
 * 蓝图确认卡：模型给结构，教师先改再生成。
 *
 * 之前这里只读，教师不同意只能回去改需求、重新规划一遍；现在章节、题型分布、
 * 总分与知识点都能就地改。编辑动作由 `blueprint-edit.ts` 维持三条自洽：
 * 章节和 = 题型和 = 总题量；问卷总分恒为 0。
 */

import {
  DIFFICULTY_LABELS,
  DIFFICULTY_LEVELS,
  FIELD_TYPE_LABELS,
  FIELD_TYPES,
  QUOTA_TYPES,
  assessBlueprintFigureEligibility,
  parseBlueprint,
  summarizeBlueprint,
  type DifficultyLevel,
  type FieldType,
  type FormBlueprint,
} from "@intentform/schema";

import {
  addKnowledgePoint,
  addQuota,
  addSection,
  quotaPairFree,
  quotaRemaining,
  removeKnowledgePoint,
  removeQuota,
  removeSection,
  withDifficultyCount,
  withFigurePlanEnabled,
  withKnowledgeName,
  withQuotaCount,
  withQuotaKnowledgePoint,
  withQuotaType,
  withSectionCount,
  withSectionTitle,
  withTitle,
  withTotalScore,
  withTypeCount,
} from "./blueprint-edit";

export interface BlueprintCardProps {
  readonly blueprint: FormBlueprint;
  readonly onConfirm: () => void;
  readonly onSkip: () => void;
  readonly onChange: (blueprint: FormBlueprint) => void;
}

const INPUT =
  "min-h-[36px] rounded-sm border border-line bg-surface px-2 text-sm text-ink focus:outline-none focus:ring-1 focus:ring-accent";

export function BlueprintCard({
  blueprint,
  onConfirm,
  onSkip,
  onChange,
}: BlueprintCardProps): JSX.Element {
  const checked = parseBlueprint(blueprint);
  const summary = checked.ok ? summarizeBlueprint(checked.blueprint) : checked.message;
  const valid = checked.ok;
  const quotas = blueprint.quotas ?? [];
  const quotaTypes = QUOTA_TYPES;
  const canAddQuota = blueprint.knowledgePoints.length > 0 && addQuota(blueprint) !== blueprint;
  const figureEligibility =
    blueprint.kind === "survey" || blueprint.knowledgePoints.length === 0
      ? null
      : assessBlueprintFigureEligibility(blueprint);

  return (
    <section
      className="flex flex-col gap-2 rounded-sm border border-accent/40 bg-bg p-2"
      data-testid="plan-card"
      aria-label="生成前的结构蓝图"
    >
      <header className="flex items-baseline justify-between gap-1">
        <h3 className="m-0 text-sm font-semibold text-ink">先确认结构（可以直接改）</h3>
        <span className="text-xs text-muted">{blueprint.kind === "survey" ? "问卷" : "判分卷"}</span>
      </header>

      <label className="flex flex-col gap-1 text-xs text-muted">
        标题
        <input
          className={INPUT}
          data-testid="plan-title"
          value={blueprint.title}
          onChange={(event) => {
            onChange(withTitle(blueprint, event.target.value));
          }}
        />
      </label>

      <p className="m-0 text-xs text-ink" data-testid="plan-summary">
        {summary}
      </p>

      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-medium text-muted">章节与题量</span>
          <button
            type="button"
            className="rounded-sm border border-line px-2 py-1 text-xs text-muted"
            onClick={() => {
              onChange(addSection(blueprint));
            }}
          >
            加章节
          </button>
        </div>
        {blueprint.sections.map((section, index) => (
          <div key={`section-${String(index)}`} className="flex items-center gap-1" data-testid="plan-section">
            <input
              className={`${INPUT} min-w-0 flex-1`}
              aria-label={`第 ${String(index + 1)} 章标题`}
              value={section.title}
              onChange={(event) => {
                onChange(withSectionTitle(blueprint, index, event.target.value));
              }}
            />
            <input
              className={`${INPUT} w-20 text-right tabular-nums`}
              aria-label={`第 ${String(index + 1)} 章题量`}
              inputMode="numeric"
              value={String(section.count)}
              onChange={(event) => {
                onChange(withSectionCount(blueprint, index, Number(event.target.value)));
              }}
            />
            <button
              type="button"
              aria-label={`删除第 ${String(index + 1)} 章`}
              className="rounded-sm border border-line px-2 py-1 text-xs text-muted disabled:opacity-40"
              disabled={blueprint.sections.length <= 1}
              onClick={() => {
                onChange(removeSection(blueprint, index));
              }}
            >
              删
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted">题型分布</span>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          {FIELD_TYPES.filter((type) => type !== "section").map((type) => (
            <label key={type} className="flex items-center justify-between gap-1 text-xs text-muted">
              <span className="shrink-0">{FIELD_TYPE_LABELS[type]}</span>
              <input
                className={`${INPUT} w-16 text-right tabular-nums`}
                inputMode="numeric"
                aria-label={`${FIELD_TYPE_LABELS[type]}数量`}
                value={String(blueprint.typeMix[type] ?? 0)}
                onChange={(event) => {
                  onChange(withTypeCount(blueprint, type as FieldType, Number(event.target.value)));
                }}
              />
            </label>
          ))}
        </div>
      </div>

      {blueprint.difficultyMix === undefined ? null : (
        <div className="flex flex-col gap-1" data-testid="plan-difficulty">
          <span className="text-xs font-medium text-muted">难度分布（基础 → 压轴）</span>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1">
            {DIFFICULTY_LEVELS.map((level) => (
              <label key={level} className="flex items-center justify-between gap-1 text-xs text-muted">
                <span className="shrink-0">{DIFFICULTY_LABELS[level]}</span>
                <input
                  className={`${INPUT} w-16 text-right tabular-nums`}
                  inputMode="numeric"
                  aria-label={`${DIFFICULTY_LABELS[level]}难度数量`}
                  value={String(blueprint.difficultyMix?.[level] ?? 0)}
                  onChange={(event) => {
                    onChange(withDifficultyCount(blueprint, level as DifficultyLevel, Number(event.target.value)));
                  }}
                />
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          总分
          <input
            className={`${INPUT} w-24`}
            data-testid="plan-total-score"
            inputMode="numeric"
            disabled={blueprint.kind === "survey"}
            value={String(blueprint.totalScore)}
            onChange={(event) => {
              onChange(withTotalScore(blueprint, Number(event.target.value)));
            }}
          />
        </label>
        <button
          type="button"
          className="min-h-[36px] rounded-sm border border-line px-2 text-xs text-muted"
          onClick={() => {
            onChange(addKnowledgePoint(blueprint));
          }}
        >
          加知识点
        </button>
      </div>

      {blueprint.knowledgePoints.length === 0 ? null : (
        <div className="flex flex-col gap-1" data-testid="plan-knowledge">
          {blueprint.knowledgePoints.map((point, index) => (
            <div key={`kp-${String(index)}`} className="flex items-center gap-1">
              <input
                className={`${INPUT} min-w-0 flex-1`}
                aria-label={`知识点 ${String(index + 1)} 名称`}
                value={point.name}
                onChange={(event) => {
                  onChange(withKnowledgeName(blueprint, index, event.target.value));
                }}
              />
              <button
                type="button"
                aria-label={`删除知识点 ${String(index + 1)}`}
                className="rounded-sm border border-line px-2 py-1 text-xs text-muted"
                onClick={() => {
                  onChange(removeKnowledgePoint(blueprint, index));
                }}
              >
                删
              </button>
            </div>
          ))}
        </div>
      )}

      {blueprint.kind === "survey" ? null : (
        <div className="flex flex-col gap-1" data-testid="plan-quotas">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-medium text-muted">按知识点指定题目</span>
            <button
              type="button"
              data-testid="plan-quota-add"
              disabled={!canAddQuota}
              title={canAddQuota ? undefined : "先加知识点，并确认对应题型还有余量"}
              className="rounded-sm border border-line px-2 py-1 text-xs text-muted disabled:opacity-40"
              onClick={() => {
                onChange(addQuota(blueprint));
              }}
            >
              加指定
            </button>
          </div>
          {blueprint.knowledgePoints.length === 0 ? (
            <p className="m-0 text-xs text-muted">先在上方添加知识点，才能指定题目。</p>
          ) : null}
          {quotas.map((quota, index) => {
            const remaining = quotaRemaining(blueprint, quota.type, index);
            return (
              <div
                key={`quota-${String(index)}`}
                className="flex flex-col gap-1 rounded-sm border border-line p-1"
                data-testid="plan-quota"
              >
                <div className="flex items-center gap-1">
                  <select
                    className={`${INPUT} min-w-0 flex-1`}
                    data-testid="plan-quota-kp"
                    aria-label={`第 ${String(index + 1)} 条指定知识点`}
                    value={quota.knowledgePoint}
                    onChange={(event) => {
                      onChange(withQuotaKnowledgePoint(blueprint, index, event.target.value));
                    }}
                  >
                    {blueprint.knowledgePoints.map((point) => (
                      <option
                        key={point.id}
                        value={point.id}
                        disabled={
                          point.id !== quota.knowledgePoint &&
                          !quotaPairFree(blueprint, point.id, quota.type, index)
                        }
                      >
                        {point.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    data-testid="plan-quota-remove"
                    aria-label={`删除第 ${String(index + 1)} 条指定`}
                    className="rounded-sm border border-line px-2 py-1 text-xs text-muted"
                    onClick={() => {
                      onChange(removeQuota(blueprint, index));
                    }}
                  >
                    删
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <select
                    className={`${INPUT} min-w-0 flex-1`}
                    data-testid="plan-quota-type"
                    aria-label={`第 ${String(index + 1)} 条指定题型`}
                    value={quota.type}
                    onChange={(event) => {
                      onChange(withQuotaType(blueprint, index, event.target.value as FieldType));
                    }}
                  >
                    {quotaTypes.map((type) => (
                      <option
                        key={type}
                        value={type}
                        disabled={
                          type !== quota.type &&
                          (quotaRemaining(blueprint, type, index) === 0 ||
                            !quotaPairFree(blueprint, quota.knowledgePoint, type, index))
                        }
                      >
                        {FIELD_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <input
                    className={`${INPUT} w-16 text-right tabular-nums`}
                    data-testid="plan-quota-count"
                    aria-label={`第 ${String(index + 1)} 条指定题量`}
                    inputMode="numeric"
                    min={1}
                    max={remaining}
                    value={String(quota.count)}
                    onChange={(event) => {
                      onChange(withQuotaCount(blueprint, index, Number(event.target.value)));
                    }}
                  />
                  <span className="text-xs text-muted">道</span>
                </div>
              </div>
            );
          })}
          {quotas.length === 0 && blueprint.knowledgePoints.length > 0 ? (
            <p className="m-0 text-xs text-muted">未指定；所有题只受题型分布约束。</p>
          ) : null}
          <p className="m-0 text-xs text-muted">只钉住这里的组合；其余题仍按题型分布自由安排。</p>
        </div>
      )}

      {figureEligibility === null ? null : (
        <div className="flex flex-col gap-1" data-testid="plan-figure-plan">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium text-muted">自动配图计划</span>
            <span className="text-xs tabular-nums text-muted" data-testid="plan-figure-summary">
              {`已启用 ${String(figureEligibility.enabledCount)} / ${String(figureEligibility.items.length)}`}
            </span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {figureEligibility.items.map((entry, index) => (
              <li
                key={`fig-${String(index)}`}
                data-testid={entry.recommended ? "plan-figure-recommended" : "plan-figure-skipped"}
                className="flex items-start gap-2 rounded-sm border border-line bg-surface px-2 py-1 text-xs"
              >
                <input
                  type="checkbox"
                  data-testid={`plan-figure-toggle-${String(index)}`}
                  aria-label={`自动配图：${entry.name}`}
                  checked={entry.enabled}
                  className="mt-0.5 size-4 shrink-0 accent-accent"
                  onChange={(event) => {
                    onChange(withFigurePlanEnabled(blueprint, entry.knowledgePoint, event.target.checked));
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className={entry.recommended ? "font-medium text-ink" : "text-muted"}>
                      {entry.name}
                    </span>
                    <span
                      className={`rounded-sm border px-1 py-0 text-[11px] ${
                        entry.recommended
                          ? "border-accent text-accent"
                          : "border-line text-muted"
                      }`}
                    >
                      {entry.recommended ? "建议配图" : "无需配图"}
                    </span>
                  </div>
                  <p className="m-0 mt-0.5 text-[11px] text-muted">{entry.reason}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {valid ? null : (
        <p className="m-0 text-xs text-danger" role="alert">
          {checked.message}
        </p>
      )}

      <div className="sticky bottom-0 -mx-2 -mb-2 flex flex-col gap-1 border-t border-line bg-bg px-2 pb-2 pt-1">
        <button
          type="button"
          onClick={onConfirm}
          data-testid="plan-confirm"
          disabled={!valid}
          className="w-full rounded-sm bg-accent px-2 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          按这个结构生成
        </button>
        <button
          type="button"
          onClick={onSkip}
          data-testid="plan-skip"
          className="w-full rounded-sm border border-line px-2 py-1 text-xs text-muted hover:border-accent hover:text-accent"
        >
          跳过蓝图，直接生成
        </button>
      </div>
    </section>
  );
}
