import {
  LIMITS, blindReviewBatches, reviewPeerNumbers, reviewLocally,
  type IndependentReviewRow, type ReviewTask,
} from "@intentform/schema";

export interface ReviewTokenUsage {
  readonly reportedCalls?: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface ReviewAccounting {
  readonly calls: number;
  readonly usage?: ReviewTokenUsage;
  readonly usageMissing: boolean;
}

export interface ReviewCacheEntry {
  readonly row: IndependentReviewRow;
  readonly ownSignature: string;
  readonly peers: Readonly<Record<string, string>>;
}

export interface ReviewContext {
  readonly scopeKey: string;
  readonly key: string;
  readonly tasks: readonly ReviewTask[];
  readonly local: readonly IndependentReviewRow[];
  readonly signatures: ReadonlyMap<string, string>;
  readonly taskByNumber: ReadonlyMap<number, string>;
  readonly peers: ReadonlyMap<string, ReadonlySet<string>>;
}

const QUESTION_REF = /第\s*(\d+)\s*题/gu;
const HIGH_RISK_TEXT = /综合|压轴|分类讨论|论证|探究/u;

function sortedValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedValue);
  if (value !== null && typeof value === "object") {
    const record = value as Readonly<Record<string, unknown>>;
    return Object.fromEntries(Object.keys(record).sort().flatMap(key => {
      const item = record[key];
      return item === undefined ? [] : [[key, sortedValue(item)]];
    }));
  }
  return value;
}

export function taskSignature(task: ReviewTask): string {
  return JSON.stringify(sortedValue(task));
}

export function reviewRelationPeers(
  tasks: readonly ReviewTask[],
  local: readonly IndependentReviewRow[] = reviewLocally(tasks),
): ReadonlyMap<string, ReadonlySet<string>> {
  const peers = new Map<string, Set<string>>();
  const byNumber = new Map(tasks.map(task => [task.number, task.item.id]));
  const link = (a: string, b: string) => {
    if (a === b) return;
    const left = peers.get(a) ?? new Set<string>();
    left.add(b);
    peers.set(a, left);
    const right = peers.get(b) ?? new Set<string>();
    right.add(a);
    peers.set(b, right);
  };
  for (const row of local) {
    for (const finding of row.findings) {
      for (const match of `${finding.evidence}\n${finding.correction}`.matchAll(QUESTION_REF)) {
        const peer = byNumber.get(Number(match[1]));
        if (peer) link(row.itemId, peer);
      }
    }
  }
  for (const [number, related] of reviewPeerNumbers(tasks)) {
    for (const other of related) link(byNumber.get(number)!,byNumber.get(other)!);
  }
  return peers;
}

export function buildReviewContext(
  tasks: readonly ReviewTask[], scopeKey: string, key: string,
): ReviewContext {
  const local = reviewLocally(tasks);
  const signatures = new Map(tasks.map(task => [task.item.id, taskSignature(task)]));
  const taskByNumber = new Map(tasks.map(task => [task.number, task.item.id]));
  return {
    scopeKey, key, tasks, local, signatures, taskByNumber,
    peers: reviewRelationPeers(tasks, local),
  };
}

export function validCacheEntries(
  entries: Readonly<Record<string, ReviewCacheEntry>>, context: ReviewContext,
): Readonly<Record<string, ReviewCacheEntry>> {
  const kept: Record<string, ReviewCacheEntry> = Object.create(null);
  for (const [itemId, entry] of Object.entries(entries)) {
    const own = context.signatures.get(itemId);
    if (!own || own !== entry.ownSignature) continue;
    let valid = true;
    for (const [peerId, signature] of Object.entries(entry.peers)) {
      if (context.signatures.get(peerId) !== signature) {
        valid = false;
        break;
      }
    }
    if (valid) {
      for (const peerId of context.peers.get(itemId) ?? []) {
        if (entry.peers[peerId] !== context.signatures.get(peerId)) {
          valid = false;
          break;
        }
      }
    }
    if (valid) kept[itemId] = entry;
  }
  return kept;
}

export function cacheEntryFor(
  row: IndependentReviewRow, context: ReviewContext, selected: readonly ReviewTask[],
): ReviewCacheEntry {
  const peerIds = new Set(context.peers.get(row.itemId) ?? []);
  let mentionedPeer = false;
  const texts = [
    row.basis, row.solution, row.comparison ?? "", ...(row.answers ?? []),
    ...row.findings.flatMap(finding => [finding.evidence, finding.correction]),
  ];
  for (const text of texts) {
    for (const match of text.matchAll(QUESTION_REF)) {
      const peerId = context.taskByNumber.get(Number(match[1]));
      if (peerId && peerId !== row.itemId) {
        peerIds.add(peerId);
        mentionedPeer = true;
      }
    }
  }
  if (!mentionedPeer && row.findings.some(finding => finding.kind === "repeat")) {
    for (const task of selected) {
      if (task.number < row.number) peerIds.add(task.item.id);
    }
  }
  const peers: Record<string, string> = {};
  for (const peerId of [...peerIds].sort()) {
    const signature = context.signatures.get(peerId);
    if (signature) peers[peerId] = signature;
  }
  return { row, ownSignature: context.signatures.get(row.itemId)!, peers };
}

function highDifficulty(level: string | null): boolean {
  return level === "comprehensive" || level === "advanced";
}

export function riskReasons(
  task: ReviewTask, row: IndependentReviewRow, retry = false,
): readonly string[] {
  const reasons: string[] = [];
  if (retry) reasons.push("未完成");
  if (row.level === null) reasons.push("待判断");
  else if (row.target !== null && row.level !== row.target) reasons.push("目标冲突");
  if (row.findings.length > 0) reasons.push("有警告");
  const text = [
    task.item.title, task.item.explanation ?? "",
    task.target?.action ?? "", task.target?.rubric ?? "",
  ].join("\n");
  if (highDifficulty(task.target?.difficulty ?? null) || highDifficulty(row.target) ||
    highDifficulty(row.level) || HIGH_RISK_TEXT.test(text)) {
    reasons.push("综合压轴");
  }
  return reasons;
}

const NO_RETRY: ReadonlySet<string> = new Set();

export function selectRiskTasks(
  tasks: readonly ReviewTask[],
  local: readonly IndependentReviewRow[],
  entries: Readonly<Record<string, ReviewCacheEntry>>,
  retryIds: ReadonlySet<string> = NO_RETRY,
): readonly ReviewTask[] {
  const completed = new Set(Object.values(entries)
    .filter(entry => entry.row.source === "model").map(entry => entry.row.itemId));
  const localById = new Map(local.map(row => [row.itemId, row]));
  return tasks.filter(task => {
    const itemId = task.item.id;
    if (completed.has(itemId)) return false;
    const row = localById.get(itemId);
    if (!row) return false;
    const retry = entries[itemId]?.row?.source === "incomplete" || retryIds.has(itemId);
    return riskReasons(task, row, retry).length > 0;
  });
}

export function reviewCallsUpperBound(tasks: readonly ReviewTask[]): number {
  if (!tasks.length) return 0;
  return blindReviewBatches(tasks).length + Math.ceil(tasks.length / LIMITS.reviewBatchSize);
}

export function readReviewAccounting(data: {
  readonly calls: number;
  readonly usage?: ReviewTokenUsage | undefined;
}): ReviewAccounting | undefined {
  if (!Number.isSafeInteger(data.calls) || data.calls < 0) return undefined;
  const usage = data.usage;
  if (usage !== undefined && (
    !usage || typeof usage !== "object" ||
    !Number.isSafeInteger(usage.promptTokens) || usage.promptTokens < 0 ||
    !Number.isSafeInteger(usage.completionTokens) || usage.completionTokens < 0
  )) return undefined;
  return {
    calls: data.calls,
    usageMissing: data.calls > 0 && (usage === undefined || (usage.reportedCalls ?? data.calls) < data.calls),
    ...(usage ? { usage: { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens } } : {}),
  };
}

export function addAccounting(current: ReviewAccounting, next: ReviewAccounting): ReviewAccounting {
  const usage = current.usage || next.usage ? {
    promptTokens: (current.usage?.promptTokens ?? 0) + (next.usage?.promptTokens ?? 0),
    completionTokens: (current.usage?.completionTokens ?? 0) + (next.usage?.completionTokens ?? 0),
  } : undefined;
  return {
    calls: current.calls + next.calls,
    usageMissing: current.usageMissing || next.usageMissing,
    ...(usage ? { usage } : {}),
  };
}
