/**
 * 学生填写页 `/f/:slug`。
 *
 * 这一层只做三件事：取数、把事件转成 action、按状态选一块界面。判断全在
 * `fill/*.ts` 里（`mapFillLoad` / `beginSubmit` / `mapSubmitOutcome` / `canSubmit`），
 * 因为 vitest 只收 `.ts`，逻辑留在 `.tsx` 就等于没有测试。
 *
 * 三条红线在这里体现为"不渲染"：
 *   1. 成功态默认只显示提交状态和分数，只有教师明确开启时才展示本次响应里的解析。
 *   2. 版本变更时先让学生确认，保留未变题目的作答，不自动提交。
 *   3. 渲染只用 `view.form`（`PublicForm`），类型上就没有答案/解析/层级/知识点。
 */

import { useEffect, useMemo, useReducer, useState } from "react";
import type { FormEvent } from "react";

import { COLLECTION_CLOSED_MESSAGE } from "@intentform/schema";

import { createFillApi } from "../api/fill";
import { createHttpClient } from "../api/http";
import { formatDateTime } from "../format";
import { Link } from "../Link";
import { ThemeToggle } from "../theme/ThemeToggle";
import { answerReducer, EMPTY_ANSWERS } from "./answers";
import { mapFillLoad, type FillLoad } from "./errors";
import {
  reviewExpectedText,
  reviewGivenText,
  reviewStatusText,
  reviewToneClass,
} from "./review";
import { MathText } from "../render/Latex";
import { StudentField } from "./StudentField";
import { VersionUpdate } from "./VersionUpdate";
import { collectMissingRequired } from "./validate";
import {
  beginSubmit,
  buildSubmitRequest,
  canSubmit,
  mapSubmitOutcome,
  missingSummary,
  resolveRosterSelection,
  submissionCapacity,
  type SubmitState,
} from "./submit";

const MAX_WIDTH = "mx-auto w-full max-w-2xl px-2 py-3";

function InlineThemeBar(): JSX.Element {
  return (
    <div className="mb-2 flex justify-end">
      <ThemeToggle variant="inline" />
    </div>
  );
}

export function StudentPage({ slug }: { readonly slug: string }): JSX.Element {
  // 一个客户端一个实例：`createHttpClient()` 里只有 fetch，没有可变状态，
  // 但保持引用稳定能让下面两个 effect 的依赖数组老实（不然每次渲染都会重新取数）。
  const api = useMemo(() => createFillApi(createHttpClient()), []);

  const [load, setLoad] = useState<FillLoad | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [answers, dispatch] = useReducer(answerReducer, EMPTY_ANSWERS);
  const [submit, setSubmit] = useState<SubmitState>({ kind: "idle" });
  const [rosterCode, setRosterCode] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoad(null);
    setRosterCode("");
    void api.load(slug).then((outcome) => {
      // 组件已卸载或 slug 变了：这次响应作废，不 setState（否则会把新 slug 的界面写脏）。
      if (cancelled) return;
      setLoad(mapFillLoad(outcome));
    });
    return () => {
      cancelled = true;
    };
  }, [api, slug, attempt]);

  const view = load !== null && load.kind === "ready" ? load.view : null;
  const request = useMemo(() => view === null ? null : buildSubmitRequest(
    view, answers, view.roster ? rosterCode.trim() : undefined,
  ), [view, answers, rosterCode]);
  const capacity = useMemo(() => request && submissionCapacity(request), [request]);

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (view === null || !request || capacity?.over || !canSubmit(submit)) return;

    const rosterCheck = resolveRosterSelection(view.roster, rosterCode);
    if (!rosterCheck.ok) {
      setSubmit({ kind: "failed", message: rosterCheck.message });
      return;
    }

    const next = beginSubmit(view.form.items, answers);
    setSubmit(next);
    if (next.kind !== "submitting") return;

    void api.submit(request).then((outcome) => {
      setSubmit(mapSubmitOutcome(outcome, view.form.meta.kind));
    });
  };

  if (load === null) {
    return (
      <main className={MAX_WIDTH}>
        <InlineThemeBar />
        <p className="text-sm text-muted">正在加载表单…</p>
      </main>
    );
  }

  if (load.kind === "error") {
    return (
      <main className={MAX_WIDTH}>
        <InlineThemeBar />
        <section className="rounded-md border border-line bg-surface p-3">
          <p className="m-0 text-base text-danger" role="alert">
            {load.message}
          </p>
          {load.retryable ? (
            <button
              type="button"
              className="mt-2 min-h-[44px] rounded-sm border border-accent px-2 py-1 text-sm text-accent"
              onClick={() => {
                setAttempt((value) => value + 1);
              }}
            >
              重试
            </button>
          ) : (
            <p className="m-0 mt-1 text-sm text-muted">请向老师确认链接是否正确。</p>
          )}
        </section>
      </main>
    );
  }

  if (submit.kind === "success") {
    const review = submit.success.review;
    return (
      <main className={MAX_WIDTH}>
        <InlineThemeBar />
        <section className="rounded-md border border-success bg-surface p-3 text-center">
          <p className="m-0 text-sm text-muted">{view === null ? "" : view.form.meta.title}</p>
          <p className="m-0 mt-1 text-xl font-semibold text-success">{submit.success.summary}</p>
          {submit.success.pendingNotice && (
            <p className="m-0 mt-1 text-base text-ink">{submit.success.pendingNotice}</p>
          )}
          <p className="m-0 mt-1 text-sm text-muted">{review?.length ? "答案已记录，可在下方查看解析" : "答案已记录，可以关闭这个页面"}</p>
        </section>

        {/* 提交后答案解析（A-18）：只有教师打开了开关，服务端才会返回 review。 */}
        {review === undefined || review.length === 0 ? null : (
          <section className="mt-2 text-left" data-testid="fill-review">
            <h2 className="m-0 text-base font-semibold text-ink">答案解析</h2>
            <ul className="m-0 mt-1 flex list-none flex-col gap-2 p-0">
              {review.map((item, index) => {
                const expected = reviewExpectedText(item);
                return (
                  <li
                    key={item.itemId}
                    data-testid={`fill-review-${item.itemId}`}
                    className="rounded-md border border-line bg-surface p-2"
                  >
                    <p className="m-0 flex flex-wrap items-baseline gap-1 text-base font-medium text-ink">
                      <span className="min-w-0 break-words">{index + 1}. <MathText text={item.title} /></span>
                      <span className={`ml-auto text-sm ${reviewToneClass(item)}`}>
                        {reviewStatusText(item)}
                      </span>
                    </p>
                    <p className="m-0 mt-1 text-sm text-muted">
                      {"你的答案："}
                      <span className="break-words text-ink"><MathText text={reviewGivenText(item)} /></span>
                    </p>
                    {expected === null ? null : (
                      <p className="m-0 mt-1 text-sm text-muted">
                        {"正确答案："}
                        <span className="break-words text-ink"><MathText text={expected} /></span>
                      </p>
                    )}
                    {item.explanation === undefined ? null : (
                      <p className="m-0 mt-1 break-words text-sm text-muted">解析：<MathText text={item.explanation} /></p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </main>
    );
  }

  if (view === null) {
    // 理论不可达：`load.kind === "ready"` 时 view 必非 null。留着是为了让类型收敛。
    return (
      <main className={MAX_WIDTH}>
        <InlineThemeBar />
        <p className="text-sm text-muted">表单数据异常，请刷新页面。</p>
      </main>
    );
  }

  if (view.collectionStatus?.closed === true) {
    const closedText =
      view.collectionStatus.reason === "deadline"
        ? `已于 ${view.collectionStatus.closesAt === undefined ? "截止时间" : formatDateTime(view.collectionStatus.closesAt)} 自动截止`
        : COLLECTION_CLOSED_MESSAGE;
    return (
      <main className={MAX_WIDTH}>
        <InlineThemeBar />
        <section
          className="rounded-md border border-line bg-surface p-3"
          data-testid="fill-closed"
        >
          <h1 className="m-0 text-lg font-semibold text-ink">{view.form.meta.title}</h1>
          <p className="m-0 mt-2 text-sm text-danger" role="alert">
            {closedText}
          </p>
        </section>
      </main>
    );
  }

  const missing = submit.kind === "blocked" ? collectMissingRequired(view.form.items, answers) : [];
  let ordinal = 0;
  const missingIds = new Set(missing.map((field) => field.fieldId));
  const meta = view.form.meta;
  const roster = view.roster;

  return (
    <main className={MAX_WIDTH}>
      <header className="mb-2">
        <div className="flex items-start gap-2">
          <h1 className="m-0 min-w-0 flex-1 text-lg font-semibold text-ink">{meta.title}</h1>
          <div className="shrink-0">
            <ThemeToggle variant="inline" />
          </div>
        </div>
        <p className="m-0 mt-1 text-xs text-muted">
          {meta.kind === "quiz"
            ? meta.totalScore === undefined
              ? "测验"
              : `测验 · 满分 ${String(meta.totalScore)} 分`
            : "问卷 · 不计分"}
        </p>
        <p className="m-0 mt-1 text-xs text-muted">
          {roster?.enabled
            ? "使用老师发放的个人提交码作答"
            : "匿名填写，请勿在答案中填写姓名等个人信息。" }
        </p>
      </header>

      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          onSubmit(event);
        }}
        noValidate
      >
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={submit.kind === "submitting"}>
          {roster?.enabled ? (
            <section
              className="rounded-md border border-line bg-surface p-3"
              data-testid="fill-roster-picker"
            >
              <label htmlFor="fill-roster-input" className="block text-sm font-medium text-ink">
                个人提交码
              </label>
              <input
                id="fill-roster-input"
                type="text"
                data-testid="fill-roster-input"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="粘贴老师发放的提交码"
                className="mt-1 min-h-[44px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink"
                value={rosterCode}
                onChange={(event) => {
                  setRosterCode(event.target.value);
                  if (submit.kind === "failed") setSubmit({ kind: "idle" });
                }}
              />
            </section>
          ) : null}

          {view.form.items.map((item) => (
            <StudentField
              key={item.id}
              item={item}
              ordinal={item.type === "section" ? 0 : ++ordinal}
              answers={answers}
              invalid={missingIds.has(item.id)}
              dispatch={dispatch}
            />
          ))}

        </fieldset>
        {missing.length > 0 ? (
          <section
            className="rounded-md border border-danger bg-surface p-2"
            role="alert"
            data-testid="fill-missing"
          >
            <p className="m-0 text-sm font-medium text-danger">{missingSummary(missing)}</p>
            <ul className="m-0 mt-1 list-disc pl-3 text-sm text-danger">
              {missing.map((field) => (
                <li key={field.fieldId} data-testid={`fill-missing-${field.fieldId}`}>
                  <button type="button" className="min-h-[44px] max-w-full break-words text-left underline"
                    onClick={() => {
                      const question = document.getElementById(`fill-${field.fieldId}`);
                      question?.scrollIntoView({ block: "center" });
                      const inputs = question?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea");
                      if (inputs) {
                        const target = Array.from(inputs).find(input => !input.value.trim()) ?? inputs[0];
                        target?.focus({ preventScroll: true });
                      }
                    }}
                  >
                    第 {field.position} 题 · <MathText text={field.title} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {submit.kind === "conflict" && (
          <VersionUpdate api={api} view={view} answers={answers} onSwitch={(next, change) => {
            dispatch({ type: "restore", kept: change.kept });
            setLoad({ kind: "ready", view: next });
            if (!next.roster?.enabled) setRosterCode("");
            setSubmit({ kind: "idle" });
            requestAnimationFrame(() => {
              const changed = change.firstChanged && document.getElementById(`fill-${change.firstChanged}`);
              if (changed) changed.scrollIntoView({ block: "center" });
              else window.scrollTo(0, 0);
            });
          }} />
        )}

        {submit.kind === "duplicate" ? (
          <section
            className="rounded-md border border-danger bg-surface p-2"
            role="alert"
            data-testid="fill-duplicate"
          >
            <p className="m-0 text-sm text-danger">{submit.message}</p>
            <button
              type="button"
              className="mt-2 min-h-[44px] rounded-sm border border-accent px-2 py-1 text-sm text-accent"
              onClick={() => {
                window.location.reload();
              }}
            >
              刷新页面
            </button>
          </section>
        ) : null}

        {submit.kind === "closed" ? (
          <section
            className="rounded-md border border-danger bg-surface p-2"
            role="alert"
            data-testid="fill-closed-error"
          >
            <p className="m-0 text-sm text-danger">{submit.message}</p>
          </section>
        ) : null}

        {submit.kind === "failed" ? (
          <p className="m-0 text-sm text-danger" role="alert" data-testid="fill-failed">
            {submit.message}
          </p>
        ) : null}

        {capacity?.message && (
          <p data-testid="fill-capacity" role={capacity.over ? "alert" : "status"}
            className={capacity.over ? "m-0 text-sm text-danger" : "m-0 text-sm text-muted"}>
            {capacity.message}
          </p>
        )}
        <button
          type="submit"
          disabled={capacity?.over || !canSubmit(submit)}
          data-testid="fill-submit"
          className="min-h-[44px] w-full rounded-sm bg-accent px-2 py-1 text-base font-medium text-surface disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitLabel(submit)}
        </button>

        <p className="m-0 text-center text-xs text-muted">
          <Link href="/" className="text-muted underline">
            意卷 IntentForm
          </Link>
        </p>
      </form>
    </main>
  );
}

/** 按钮文案。穷举 `SubmitState`，新增状态时编译不过。 */
function submitLabel(state: SubmitState): string {
  switch (state.kind) {
    case "idle":
    case "blocked":
    case "failed":
      return "提交";
    case "submitting":
      return "提交中…";
    case "success":
      return "已提交";
    case "conflict":
      return "请先切换到新版";
    case "duplicate":
      return "请刷新页面";
    case "closed":
      return "已停止收集";
    default:
      return assertNeverState(state);
  }
}

function assertNeverState(state: never): never {
  throw new Error(`未处理的提交状态: ${JSON.stringify(state)}`);
}
