import { checkSubjectData, LIMITS, type FormItem, type QuizIssue, type QuizIssueKind } from "@intentform/schema";

export function revisionInstruction(issues?: readonly QuizIssue[]): string | undefined {
  if (!issues?.length) return undefined;
  const text = [...new Set(issues.map((issue) => issue.correction))].join("。");
  return text.slice(0, LIMITS.regenerateInstructionMax);
}

export function QuizReview({
  issues, itemId, separateFigureNotice = false,
}: {
  readonly issues: readonly QuizIssue[] | undefined;
  readonly itemId: string;
  readonly separateFigureNotice?: boolean;
}): JSX.Element | null {
  const visible = issues?.filter((issue) => !(separateFigureNotice && issue.kind === "missingFigure"));
  if (!visible?.length) return null;
  return (
    <aside
      data-testid={`quiz-review-${itemId}`}
      aria-label="审题提示"
      className="mb-1 flex flex-col gap-1 border-l-2 border-accent bg-bg px-2 py-1 text-sm text-ink"
    >
      {visible.map((issue) => (
        <p key={`${issue.kind}-${issue.evidence}`} className="m-0 break-words">
          {issue.evidence}。<span className="text-muted">{issue.correction}。</span>
        </p>
      ))}
    </aside>
  );
}

export function SubjectFacts({ item }: { readonly item: FormItem }): JSX.Element | null {
  const result = checkSubjectData(item);
  if (!result) return null;
  return (
    <details data-testid={`subject-facts-${item.id}`} className="no-print mb-1 rounded-sm bg-bg px-2 py-1 text-sm text-ink">
      <summary className="cursor-pointer py-1 text-accent">{result.title}</summary>
      <ul className="my-1 list-disc space-y-1 pl-4 tabular-nums">
        {result.facts.map(fact => <li className="break-words" key={fact}>{fact}</li>)}
      </ul>
    </details>
  );
}

type Review = ReadonlyMap<string, readonly QuizIssue[]>;
const directChecks = new Set<QuizIssueKind>([
  "duplicateStem", "multiCount", "fillMode", "duplicateChoice", "rubricTotal", "calculationConflict",
]);

export function reviewRows(items: readonly FormItem[], review: Review): readonly {
  readonly id: string; readonly ordinal: number; readonly count: number;
  readonly evidence: string; readonly direct: boolean;
}[] {
  return items.filter(item => item.type !== "section").flatMap((item, i) => {
    const issues = review.get(item.id);
    if (!issues?.length) return [];
    const direct = issues.find(issue => directChecks.has(issue.kind));
    return [{
      id: item.id, ordinal: i+1, count: issues.length, direct: !!direct,
      evidence: direct?.evidence ?? issues[0]?.evidence ?? "",
    }];
  }).sort((a,b) => Number(b.direct) - Number(a.direct));
}

/** 只在教师视角渲染。数值与结构检查优先，其余提示须结合教学意图判断。 */
export function ReviewIndex({ items, review, onPick }: {
  readonly items: readonly FormItem[];
  readonly review: Review;
  readonly onPick: (id: string) => void;
}): JSX.Element | null {
  const rows = reviewRows(items, review);
  if (!rows.length) return null;
  return (
    <details className="no-print shrink-0 border-b border-line bg-surface px-2 text-sm" data-testid="review-index">
      <summary className="cursor-pointer py-2 font-medium text-ink">
        审题清单 · {rows.length} 题
      </summary>
      <div className="mb-1 max-h-48 overflow-y-auto">
        {rows.map(row => (
          <button type="button" key={row.id} data-testid={`review-jump-${row.id}`}
            className="flex min-h-[40px] w-full items-center gap-2 rounded-sm px-1 py-1 text-left hover:bg-bg focus-visible:ring-1 focus-visible:ring-accent"
            onClick={event => {
              const list = event.currentTarget.closest("details");
              if (list) list.open = false;
              onPick(row.id);
            }}>
            <span className="shrink-0 tabular-nums text-accent">第 {row.ordinal} 题</span>
            <span className="min-w-0 flex-1 break-words text-xs text-ink">{row.evidence}</span>
            {row.count > 1 && <span className="shrink-0 text-xs text-muted">{row.count} 项</span>}
          </button>
        ))}
      </div>
    </details>
  );
}

export function revealIssue(container: HTMLElement | null, itemId?: string): void {
  if (!container) return;
  const nodes = [...container.querySelectorAll<HTMLElement>("[data-needs-review]")];
  const top = container.getBoundingClientRect().top;
  const next = itemId ? nodes.find(n => n.dataset.needsReview === itemId)
    : nodes.find(node => node.getBoundingClientRect().top > top + 12) ?? nodes[0];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "start" });
}
