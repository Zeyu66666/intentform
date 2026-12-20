import { reviewLanguage } from "./review-language";
import { checkSubjectData, fixedChallengeRevision, LIMITS, type FormItem, type QuizIssue, type QuizIssueKind, type ReviewFinding } from "@intentform/schema";

// 模型的自由文本只供教师查看。换题只使用类别对应的固定动作，避免转发参考答案或嵌入指令。
const revisionByKind: Record<ReviewFinding["kind"],string> = {
  condition:"先验算题设能否同时成立，补齐解题必需的条件和材料",
  options:"逐项独立验算，排除等值的干扰项，保证正确选项数量符合题型",
  answer:"独立重算答案，核对解析与实际允许的作答格式",
  rubric:"逐问列出给分点，核对总分并接受等价的正确解法",
  bypass:"检查能否绕过目标动作，删除泄露思路的提示，让关键条件都参与解题",
  action:"让考生必须完成指定的关键步骤",
  uncertain:"检查边界与隐含假设，确保答案有充分依据",
  difficulty:"按最短正确解法对照目标难度，压轴题须留给学生独立选择策略或论证的步骤",
  repeat:"更换关键设问和解题方法，避免同卷重复",
  figure:"把解题所需数据和标注写全，保证文字与图示一致",
};

export function revisionInstruction(issues?: readonly QuizIssue[]): string | undefined {
  if (!issues?.length) return undefined;
  const actions = issues.map(issue=>fixedChallengeRevision(issue) ?? (Object.hasOwn(revisionByKind,issue.kind)
    ? revisionByKind[issue.kind as ReviewFinding["kind"]] : issue.correction));
  let text="";
  for (const action of new Set(actions)) {
    const next = text ? text+"。"+action : action;
    if (next.length<=LIMITS.regenerateInstructionMax) text=next;
  }
  return text || undefined;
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
        <p key={`${issue.kind}-${issue.evidence}`} className="m-0 [overflow-wrap:anywhere]">
          {reviewLanguage(issue.evidence).replace(/[。]+$/u,"")}。<span className="text-muted">{reviewLanguage(issue.correction).replace(/[。]+$/u,"")}。</span>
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
  "condition", "options", "answer", "rubric",
]);

export function reviewRows(items: readonly FormItem[], review: Review, numbers?: ReadonlyMap<string,number>): readonly {
  readonly id: string; readonly ordinal: number; readonly count: number;
  readonly evidence: string; readonly direct: boolean;
}[] {
  return items.filter(item => item.type !== "section").flatMap((item, i) => {
    const issues = review.get(item.id);
    if (!issues?.length) return [];
    const direct = issues.find(issue => directChecks.has(issue.kind));
    return [{
      id: item.id, ordinal: numbers?.get(item.id) ?? i+1, count: issues.length, direct: !!direct,
      evidence: direct?.evidence ?? issues[0]?.evidence ?? "",
    }];
  }).sort((a,b) => Number(b.direct) - Number(a.direct));
}

/** 只在教师视角渲染。数值与结构检查优先，其余提示须结合教学意图判断。 */
export function ReviewIndex({ items, review, numbers, onPick }: {
  readonly items: readonly FormItem[];
  readonly review: Review;
  readonly numbers?: ReadonlyMap<string,number> | undefined;
  readonly onPick: (id: string) => void;
}): JSX.Element | null {
  const rows = reviewRows(items, review, numbers);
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
            <span className="min-w-0 flex-1 break-words text-xs text-ink">{reviewLanguage(row.evidence)}</span>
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
  const next = itemId ? [...container.querySelectorAll<HTMLElement>("[data-review-item]")].find(n => n.dataset.reviewItem === itemId)
    : nodes.find(node => node.getBoundingClientRect().top > top + 12) ?? nodes[0];
  next?.focus({ preventScroll: true });
  next?.scrollIntoView({ block: "start" });
}
