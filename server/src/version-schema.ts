import { formSchema, validateForm, type FormSchema, type PatchIssue } from "@intentform/schema";
import { findVersion, type FormVersionRow } from "./db/forms.ts";
import { sendApiError, type RouteContext } from "./http.ts";

/** 仅供已核验表单归属的教师路由调用。版本必须属于该表单，损坏时已写入 500 响应。 */
export function readVersionSchema(
  ctx: RouteContext,
  formId: string,
  versionId: string,
  missing = "版本不存在",
): { version: FormVersionRow; schema: FormSchema } | undefined {
  const version = findVersion(ctx.db, formId, versionId);
  if (version === undefined) {
    sendApiError(ctx.res, "not_found", missing);
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(version.schema_json);
  } catch {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  const schema = formSchema.safeParse(raw);
  if (!schema.success) {
    sendApiError(ctx.res, "internal", "版本快照损坏");
    return undefined;
  }
  return { version, schema: schema.data };
}

export function readBaseSchema(ctx: RouteContext, formId: string, versionId: string): FormSchema | undefined {
  return readVersionSchema(ctx, formId, versionId, "基准版本不存在")?.schema;
}

/**
 * 新草稿的门禁提示：草稿允许半成品，但不能让使用者对「现在能不能发布」毫无所知。
 * 与发布用的是同一个 `validateForm`，所以提示和真正发布时的拒绝原因不会两套说法。
 */
export function patchIssues(schema: FormSchema): readonly PatchIssue[] {
  const checked = validateForm(schema);
  if (checked.ok) return [];
  return checked.errors.map((error) => ({
    code: error.code,
    path: error.path,
    message: error.message,
  }));
}
