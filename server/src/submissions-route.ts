/**
 * 学生提交：`POST /api/submissions`。
 *
 * 顺序是有讲究的，每一步都对应一种真实事故：
 *
 * 1. **原始请求体先卡 64 KiB**（`LIMITS.submissionMaxBytes`）——在读之前就卡，
 *    不把大包读进内存；
 * 2. 契约解析（`submitRequestSchema`）——形状不对就是 400，不是 500；
 * 3. **版本一致**：提交携带的 `formVersionId` 必须等于表单**当前**
 *    `published_version_id`，否则 409 `version_conflict`。这是「旧标签页」的
 *    兜底：老师换了版，学生手上那张旧页面点提交会被明确拒绝并提示刷新，
 *    而不是「按旧题判分后混进新版本看板」；
 * 4. **只按提交携带的那个版本判分**（版本行自己带 schema_json）；
 * 5. 判分成功后落库，响应**只有** `{ok, submissionId, score, maxScore}`——
 *    不带每题对错、不带正确答案、不回显学生答案（否则就是一个现成的刷分探针）。
 *
 * `ip_hash = sha256(SESSION_SECRET + ip)`：能按 IP 归并异常提交，又不落明文 IP。
 */

import { createHash } from "node:crypto";
import {
  COLLECTION_CLOSED_MESSAGE,
  DUPLICATE_SUBMISSION_MESSAGE,
  evaluateCollectionStatus,
  formSchema,
  LIMITS,
  submitRequestSchema,
  VERSION_CONFLICT_MESSAGE,
  type ApiErrorBody,
  type RosterEntry,
  type SubmitResponse,
} from "@intentform/schema";
import {
  consumeSubmitToken,
  findRosterEntryById,
  getCollectionControl,
  hasRosterSubmission,
  insertSubmissionIdentity,
  hasRoster,
  wasSubmitTokenUsed,
} from "./db/classroom.ts";
import { findPublishedFormBySlug, findVersion, getFormSettings } from "./db/forms.ts";
import { insertSubmission } from "./db/submissions.ts";
import {
  clientIp,
  describeZodError,
  readJsonBody,
  sendApiError,
  sendJson,
  type RouteContext,
} from "./http.ts";
import { gradeSubmission, type AnswerValue } from "./grading.ts";
import { newId } from "./ids.ts";
import { buildSubmitReview } from "./review.ts";
import { verifyRosterSubmitCode } from "./roster-submit-code.ts";
import { verifySubmitToken } from "./submit-token.ts";
import { rateLimitKey } from "./rate-limit.ts";

function allowAttempt(ctx: RouteContext, bucket: string, memberId?: string): boolean {
  const key = rateLimitKey(bucket, ctx.env.sessionSecret, memberId ?? clientIp(ctx.req));
  const verdict = ctx.limiter.hit(key, ctx.env.rateSubmitPerMin);
  if (verdict.ok) return true;
  sendApiError(ctx.res, "rate_limited", `请求过于频繁，请 ${verdict.retryAfterSeconds} 秒后再试`,
    { "retry-after": String(verdict.retryAfterSeconds) });
  return false;
}

class DuplicateSubmissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateSubmissionError";
  }
}

export function hashIp(secret: string, ip: string): string {
  return createHash("sha256").update(`${secret}${ip}`).digest("hex");
}

export async function handleSubmit(ctx: RouteContext): Promise<void> {
  const body = await readJsonBody(ctx, LIMITS.submissionMaxBytes, "答卷过大");
  if (!body.ok) return;
  const parsed = submitRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    if (!allowAttempt(ctx, "submit-invalid")) return;
    sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
    return;
  }
  const request = parsed.data;

  // 契约解析之后再过一次字节上限：值本身合法但把 100 道题都填满的项目符号，
  // 序列化后仍可能超过 64 KiB。超了就 413，而不是让它进库。
  const answersJson = JSON.stringify(request.answers);
  if (Buffer.byteLength(answersJson, "utf8") > LIMITS.submissionMaxBytes) {
    sendApiError(ctx.res, "payload_too_large", "答卷过大");
    return;
  }

  const form = findPublishedFormBySlug(ctx.db, request.slug);
  if (form === undefined || form.published_version_id === null) {
    if (!allowAttempt(ctx, "submit-invalid")) return;
    sendApiError(ctx.res, "not_found", "收集页不存在或已下线");
    return;
  }
  if (form.published_version_id !== request.formVersionId) {
    sendApiError(ctx.res, "version_conflict", VERSION_CONFLICT_MESSAGE);
    return;
  }

  const nowMs = Date.now();
  const control = getCollectionControl(ctx.db, form.id);
  const collectionStatus = evaluateCollectionStatus(control, nowMs);
  if (collectionStatus.closed) {
    sendApiError(ctx.res, "collection_closed", COLLECTION_CLOSED_MESSAGE);
    return;
  }

  const rosterEnabled = hasRoster(ctx.db, form.id);
  let matchedEntry: RosterEntry | undefined;
  if (rosterEnabled && request.rosterSubmitCode !== undefined) {
    const entryId = verifyRosterSubmitCode(form.id, request.rosterSubmitCode, ctx.env.sessionSecret);
    if (entryId !== undefined) matchedEntry = findRosterEntryById(ctx.db, form.id, entryId);
  }
  const bucket = `submit:${form.id}`;
  if (rosterEnabled && request.submitToken === undefined) {
    if (!allowAttempt(ctx, bucket + ":invalid")) return;
    sendApiError(ctx.res, "bad_request", "缺少提交令牌，请刷新页面后重试");
    return;
  }
  if (rosterEnabled && matchedEntry === undefined) {
    if (!allowAttempt(ctx, bucket + ":invalid")) return;
    sendApiError(ctx.res, "bad_request", "请核对老师发放的个人提交码");
    return;
  }

  let verifiedToken: { readonly tokenId: string; readonly expiresAtSec: number } | undefined;
  if (request.submitToken !== undefined) {
    const verdict = verifySubmitToken(
      request.submitToken,
      request.slug,
      ctx.env.sessionSecret,
      nowMs,
    );
    if (!verdict.ok) {
      if (!allowAttempt(ctx, bucket + ":token", matchedEntry?.id)) return;
      if (verdict.reason === "invalid") {
        sendApiError(ctx.res, "bad_request", "提交凭据无效，请保留作答并联系老师");
      } else if (wasSubmitTokenUsed(ctx.db, verdict.tokenId)) {
        sendApiError(ctx.res, "duplicate_submission", DUPLICATE_SUBMISSION_MESSAGE);
      } else {
        sendJson(ctx.res, 400, {
          ok: false, error: "bad_request", message: "提交凭据已续期，请保留作答并重试",
          renewedSubmitToken: verdict.renewed,
        } satisfies ApiErrorBody);
      }
      return;
    }
    verifiedToken = { tokenId: verdict.tokenId, expiresAtSec: verdict.expiresAtSec };
  }

  if (!allowAttempt(ctx, bucket, matchedEntry?.id)) return;

  const version = findVersion(ctx.db, form.id, request.formVersionId);
  if (version === undefined) {
    sendApiError(ctx.res, "not_found", "收集页不存在或已下线");
    return;
  }
  let parsedSchema: unknown;
  try {
    parsedSchema = JSON.parse(version.schema_json);
  } catch {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return;
  }
  const schema = formSchema.safeParse(parsedSchema);
  if (!schema.success) {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return;
  }

  const answers: Record<string, AnswerValue> = {};
  for (const [key, value] of Object.entries(request.answers)) {
    answers[key] = value;
  }
  const grade = gradeSubmission(schema.data, answers);
  if (!grade.ok) {
    sendApiError(ctx.res, "bad_request", grade.message);
    return;
  }

  const submissionId = newId("s");
  const createdAt = new Date(nowMs).toISOString();
  const ipHash = hashIp(ctx.env.sessionSecret, clientIp(ctx.req));

  const persist = ctx.db.transaction((): void => {
    if (verifiedToken !== undefined) {
      const consumed = consumeSubmitToken(ctx.db, {
        tokenId: verifiedToken.tokenId,
        formId: form.id,
        expiresAtSec: verifiedToken.expiresAtSec,
        usedAt: createdAt,
      });
      if (!consumed) {
        throw new DuplicateSubmissionError(DUPLICATE_SUBMISSION_MESSAGE);
      }
    }

    if (matchedEntry !== undefined && !control.rosterAllowResubmit) {
      if (hasRosterSubmission(ctx.db, form.id, version.id, matchedEntry.id)) {
        throw new DuplicateSubmissionError("该成员已提交过，如需修改请联系老师开启重交");
      }
    }

    insertSubmission(ctx.db, {
      id: submissionId,
      formId: form.id,
      formVersionId: version.id,
      answersJson,
      score: grade.score,
      maxScore: grade.maxScore,
      ipHash,
      createdAt,
    });

    if (matchedEntry !== undefined) {
      insertSubmissionIdentity(ctx.db, {
        submissionId,
        formId: form.id,
        formVersionId: version.id,
        rosterEntryId: matchedEntry.id,
        labelSnapshot: matchedEntry.label,
        createdAt,
      });
    }
  });

  try {
    persist();
  } catch (error: unknown) {
    if (error instanceof DuplicateSubmissionError) {
      sendApiError(ctx.res, "duplicate_submission", error.message);
      return;
    }
    throw error;
  }

  // 提交后答案解析（A-18）：默认关闭。只有教师在这份表单上显式打开时，
  // 才随这一次提交的响应带上 review——`publicView()` 与 `GET /f/:slug` 一行都没变，
  // 学生提交之前仍然拿不到任何答案载体。
  const settings = getFormSettings(ctx.db, form.id);
  const response: SubmitResponse = {
    ok: true,
    submissionId,
    score: grade.score,
    maxScore: grade.maxScore,
    pendingScore: grade.pendingScore,
    ...(settings.showAnswersAfterSubmit
      ? { review: buildSubmitReview(schema.data, answers) }
      : {}),
  };
  // 201 + `Location`：这是唯一一个「学生创建了资源」的接口，给它正确的语义。
  // 指向的是**该表单的提交列表**而不是某条提交——契约里没有按 id 读单条提交的路由，
  // 硬编一个不存在的 `/api/submissions/<id>` 只会让前端多点一次 404。
  // 响应体保持 `{ok, submissionId, score, maxScore, pendingScore}`，不加任何其他字段；
  // `pendingScore` 是省赛 R-01 的新增字段：不含它，"40 分卷子只给我 30" 无法自证清白。
  sendJson(ctx.res, 201, response, { location: `/api/forms/${form.id}/submissions` });
}
