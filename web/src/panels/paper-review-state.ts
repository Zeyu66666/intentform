import type { IndependentReviewRow, ReviewTask } from "@intentform/schema";
import {
  addAccounting, cacheEntryFor, validCacheEntries,
  type ReviewAccounting, type ReviewCacheEntry, type ReviewContext,
} from "./paper-review-model";

export interface ReviewState {
  readonly scopeKey: string;
  readonly contextKey: string;
  readonly entries: Readonly<Record<string, ReviewCacheEntry>>;
  readonly retryIds: ReadonlySet<string>;
  readonly accounting: ReviewAccounting;
  readonly pending: string | undefined;
  readonly activeId: number | undefined;
  readonly notice: string | undefined;
}

const NO_ACCOUNTING: ReviewAccounting = { calls: 0, usageMissing: false };

export function createReviewState(scopeKey: string, contextKey: string): ReviewState {
  return {
    scopeKey, contextKey, entries: {}, retryIds: new Set(), accounting: NO_ACCOUNTING,
    pending: undefined, activeId: undefined, notice: undefined,
  };
}

export function pruneReviewState(
  state: ReviewState, scopeKey: string, context: ReviewContext,
): ReviewState {
  if (state.scopeKey !== scopeKey) return createReviewState(scopeKey, context.key);
  const entries = validCacheEntries(state.entries, context);
  const oldKeys = Object.keys(state.entries);
  const newKeys = Object.keys(entries);
  const entriesChanged = oldKeys.length !== newKeys.length ||
    oldKeys.some(key => entries[key] !== state.entries[key]);
  const taskIds = new Set(context.taskByNumber.values());
  const retryIds = new Set([...state.retryIds].filter(id => taskIds.has(id)));
  if (entriesChanged) {
    for (const key of oldKeys) {
      if (entries[key] !== state.entries[key] && taskIds.has(key)) retryIds.add(key);
    }
  }
  const retryChanged = retryIds.size !== state.retryIds.size ||
    [...retryIds].some(id => !state.retryIds.has(id));
  const contextChanged = state.contextKey !== context.key;
  if (!entriesChanged && !retryChanged && !contextChanged) return state;
  return {
    ...state,
    contextKey: context.key,
    entries,
    retryIds,
    pending: undefined,
    activeId: undefined,
    notice: undefined,
  };
}

export function beginReview(
  state: ReviewState, scopeKey: string, context: ReviewContext, pending: string, requestId: number,
): ReviewState {
  const base = pruneReviewState(state, scopeKey, context);
  return { ...base, pending, activeId: requestId, notice: undefined };
}

export function cancelReview(
  state: ReviewState, scopeKey: string, context: ReviewContext,
): ReviewState {
  const base = pruneReviewState(state, scopeKey, context);
  const retained = Object.keys(base.entries).length > 0;
  return {
    ...base,
    pending: undefined,
    activeId: undefined,
    notice: retained ? "已停止审题，保留上次结果。" : "已停止在线审题。",
  };
}

export function applyReviewFailure(
  state: ReviewState, scopeKey: string, context: ReviewContext, requestId: number, notice: string,
): ReviewState {
  if (state.scopeKey !== scopeKey || state.contextKey !== context.key || state.activeId !== requestId) {
    return state;
  }
  return {
    ...state,
    pending: undefined,
    activeId: undefined,
    notice,
  };
}

export function applyReviewSuccess(
  state: ReviewState,
  scopeKey: string,
  context: ReviewContext,
  requestId: number,
  selected: readonly ReviewTask[],
  rows: readonly IndependentReviewRow[],
  accounting: ReviewAccounting,
  notice: string | undefined,
): ReviewState {
  if (state.scopeKey !== scopeKey || state.contextKey !== context.key || state.activeId !== requestId) {
    return state;
  }
  const entries: Record<string, ReviewCacheEntry> = { ...validCacheEntries(state.entries, context) };
  const retryIds = new Set(state.retryIds);
  for (const row of rows) {
    entries[row.itemId] = cacheEntryFor(row, context, selected);
    retryIds.delete(row.itemId);
  }
  return {
    ...state,
    entries,
    retryIds,
    accounting: addAccounting(state.accounting, accounting),
    pending: undefined,
    activeId: undefined,
    notice,
  };
}
