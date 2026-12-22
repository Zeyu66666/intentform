/**
 * 表单轻量名单管理路由（P47 N-10）：
 * - `GET  /api/forms/:id/roster`
 * - `POST /api/forms/:id/roster`
 *
 * 隐私红线：严禁在日志、stderr 或错误响应中回显学生姓名或名单内容。
 */

import {
  extractRosterLabels,
  updateRosterRequestSchema,
  type FormRosterResponse,
} from "@intentform/schema";
import { requireTeacher } from "./auth.ts";
import {
  getCollectionControl,
  listRosterEntries,
  replaceRosterEntries,
} from "./db/classroom.ts";
import { requireOwnedForm } from "./forms-route.ts";
import { issueRosterSubmitCode } from "./roster-submit-code.ts";
import {
  describeZodError,
  readJsonBody,
  sendApiError,
  sendJson,
  type RouteContext,
} from "./http.ts";

const ROSTER_BODY_MAX_BYTES = 64 * 1024;

export async function handleGetFormRoster(ctx: RouteContext): Promise<void> {
  const teacher = requireTeacher(ctx);
  if (teacher === undefined) return;
  const formId = ctx.params["id"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;

  const entries = listRosterEntries(ctx.db, form.id);
  const control = getCollectionControl(ctx.db, form.id);
  const response: FormRosterResponse = {
    ok: true,
    entries: entries.map((entry) => ({ ...entry, submitCode: issueRosterSubmitCode(form.id, entry.id, ctx.env.sessionSecret) })),
    allowResubmit: control.rosterAllowResubmit,
  };
  sendJson(ctx.res, 200, response, { "cache-control": "no-store" });
}

export async function handleUpdateFormRoster(ctx: RouteContext): Promise<void> {
  const teacher = requireTeacher(ctx);
  if (teacher === undefined) return;
  const formId = ctx.params["id"];
  if (formId === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }
  const form = requireOwnedForm(ctx, formId);
  if (form === undefined) return;

  const body = await readJsonBody(ctx, ROSTER_BODY_MAX_BYTES, "名单请求体过大");
  if (!body.ok) return;

  const parsed = updateRosterRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const message =
      first?.code === "custom" && first.message !== ""
        ? first.message
        : describeZodError(parsed.error);
    sendApiError(ctx.res, "bad_request", message);
    return;
  }

  const labels = extractRosterLabels(parsed.data);
  const entries = replaceRosterEntries(ctx.db, form.id, labels, new Date().toISOString());
  if (entries === undefined) {
    sendApiError(ctx.res, "bad_request", "名单未保存。请保留已交卷成员的原姓名或学号，同名新成员请使用不同学号。");
    return;
  }
  const control = getCollectionControl(ctx.db, form.id);
  const response: FormRosterResponse = {
    ok: true,
    entries: entries.map((entry) => ({ ...entry, submitCode: issueRosterSubmitCode(form.id, entry.id, ctx.env.sessionSecret) })),
    allowResubmit: control.rosterAllowResubmit,
  };
  sendJson(ctx.res, 200, response, { "cache-control": "no-store" });
}
