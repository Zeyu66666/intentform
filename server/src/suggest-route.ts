/**
 * `POST /api/forms/:id/suggest` —— 一句话改这份表单（R-03 的"建议"半步）。
 *
 * 这一层做四件事，其余推给 `@intentform/llm`：
 *   1. 教师归属校验（不是自己的表单 404——与 GET 同口径，不给"存在但不是你的"更多信息）；
 *   2. 乐观锁：`baseVersionId` 必须是当前草稿指针，否则 409。建议是基于某一版算的，
 *      套到新版上可能对不上题号，所以宁可让界面重算，也不"按最新版猜"；
 *   3. 调 `suggestPatch` 拿 ops（模型输出在那里已经过 JSON / 结构 / 可应用三重校验）；
 *   4. 顺手把"套用后的可发布状态"算出来一起回，界面就能在确认前看见后果。
 *
 * **不写库**：对数据库而言这条路由是只读的。写库只有 `PATCH /api/forms/:id` 一个入口，
 * 所以"模型理解错了"在人看见并确认之前，不会变成一次真实的版本增量。
 */

import {
  applyPatch,
  formForDisplay,
  formSchema,
  ITEM_SCOPE_PATCH_OPS_SET,
  suggestPatchRequestSchema,
  validateForm,
  VERSION_CONFLICT_MESSAGE,
  type FormSchema,
  type PatchIssue,
  type SuggestPatchResponse,
  type SuggestScope,
} from "@intentform/schema";
import { suggestPatch } from "@intentform/llm";
import { requireTeacher } from "./auth.ts";
import { findForm, findVersion } from "./db/forms.ts";
import { describeZodError, readJsonBody, sendApiError, sendJson, type RouteContext } from "./http.ts";

/** 指令最多 4000 字，32KiB 的体上限足够，也挡住无脑大包。 */
const SUGGEST_BODY_MAX_BYTES = 32 * 1024;
const TOO_LARGE_MESSAGE = "修改要求过长";

/** 把"建议套用后的表单"跑一遍发布门禁，回成界面能直接显示的提示。 */
function issuesOf(schema: FormSchema): readonly PatchIssue[] {
  const checked = validateForm(schema);
  if (checked.ok) return [];
  return checked.errors.map((error) => ({ code: error.code, path: error.path, message: error.message }));
}

/** 读基准版本的 schema；坏快照回 500（数据坏了，不是请求的问题）。 */
function readSchema(ctx: RouteContext, formId: string, versionId: string): FormSchema | undefined {
  const version = findVersion(ctx.db, formId, versionId);
  if (version === undefined) {
    sendApiError(ctx.res, "not_found", "基准版本不存在");
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(version.schema_json);
  } catch {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  const parsed = formSchema.safeParse(raw);
  if (!parsed.success) {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  return parsed.data;
}

export async function handleSuggestPatch(ctx: RouteContext): Promise<void> {
  const teacher = requireTeacher(ctx);
  if (teacher === undefined) return;

  const formId = ctx.params["id"] ?? "";
  const form = findForm(ctx.db, teacher.id, formId);
  if (form === undefined) {
    sendApiError(ctx.res, "not_found", "表单不存在");
    return;
  }

  const body = await readJsonBody(ctx, SUGGEST_BODY_MAX_BYTES, TOO_LARGE_MESSAGE);
  if (body.ok === false) return;

  const parsed = suggestPatchRequestSchema.safeParse(body.value);
  if (parsed.success === false) {
    sendApiError(ctx.res, "bad_request", describeZodError(parsed.error));
    return;
  }

  // 乐观锁：只认"界面上看到的那一版"。
  if (parsed.data.baseVersionId !== form.draft_version_id) {
    sendApiError(ctx.res, "version_conflict", VERSION_CONFLICT_MESSAGE);
    return;
  }
  const schema = readSchema(ctx, form.id, parsed.data.baseVersionId);
  if (schema === undefined) return;

  // 单题作用域的第一道闸：目标题必须在**这一版**里存在。不存在时给 422 而不是
  // 让模型对着一份过期的题号猜。
  const target = parsed.data.targetItemId;
  if (target !== undefined && !schema.items.some((item) => item.id === target)) {
    sendApiError(ctx.res, "unprocessable", "要改的那道题在当前草稿里不存在，请刷新后重试");
    return;
  }

  // 配置取运行时快照：网页切了模式后，下一条建议立即跟着走。
  if (ctx.llm === undefined) {
    sendApiError(ctx.res, "internal", "服务端未配置模型，无法生成建议");
    return;
  }
  const config = ctx.llm.config;

  // 新建议以编辑页的正文为准，录制与回放仍走同一套原始输入。
  const editable = config.mode === "mock" || config.mode === "live" ? formForDisplay(schema) : schema;
  let result;
  try {
    result = await suggestPatch({
      config,
      schema: editable,
      instruction: parsed.data.instruction,
      ...(target === undefined ? {} : { targetItemId: target }),
    });
  } catch (error) {
    // 上游/模型的问题：配置类归 400（使用者能改），其余归 500（不是请求的错）。
    // message 只来自 `LlmError`，它已过滤 Key 与内网 URL，不回显上游报文。
    const code = (error as { code?: unknown }).code;
    const message = error instanceof Error ? error.message : "生成建议失败";
    sendApiError(ctx.res, code === "llm_config" ? "bad_request" : "internal", message);
    return;
  }

  // 第二道闸：服务端不信 `suggestPatch` 内部的拦截结果也仍然再验一次——
  // 越界改动整体拒绝（不是过滤），界面上能看见「这句会改到别的题」。
  if (target !== undefined) {
    const stray = result.ops.filter(
      (op) => !("itemId" in op) || op.itemId !== target || !ITEM_SCOPE_PATCH_OPS_SET.has(op.op),
    );
    if (stray.length > 0) {
      const index = schema.items.findIndex((item) => item.id === target);
      const place = schema.items[index]?.type === "section" ? "当前分节"
        : `第 ${schema.items.slice(0, index + 1).filter(item => item.type !== "section").length} 题`;
      sendApiError(
        ctx.res,
        "unprocessable",
        `这句要求会改到别的题，已拦下（当前只允许改${place}）`,
      );
      return;
    }
  }

  // 套用后的表单只用于算 issues，不落库。
  const applied = applyPatch(editable, result.ops);
  const source: SuggestPatchResponse["source"] = result.source;
  const scope: SuggestScope = target === undefined ? { kind: "form" } : { kind: "item", itemId: target };
  const response: SuggestPatchResponse = {
    ok: true,
    ops: result.ops,
    changes: result.changes,
    scope,
    // 建议为空时也要回 issues：使用者点开面板就能看到「这份草稿现在还不能发布」。
    issues: applied.ok ? issuesOf(applied.schema) : [],
    source,
    promptVersion: result.promptVersion,
  };
  sendJson(ctx.res, 200, response);
}
