import { LIMITS, type QuizIssue } from "@intentform/schema";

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
        <p key={issue.kind} className="m-0 break-words">
          {issue.evidence}。<span className="text-muted">{issue.correction}。</span>
        </p>
      ))}
    </aside>
  );
}

/** 下一个指向当前可见题之后的首个问题，改题后按剩余问题重新计算。 */
export function reviewNext(container: HTMLElement | null): void {
  if (!container) return;
  const nodes = [...container.querySelectorAll<HTMLElement>("[data-needs-review]")];
  const top = container.getBoundingClientRect().top;
  const next = nodes.find((node) => node.getBoundingClientRect().top > top + 12) ?? nodes[0];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "start" });
}
