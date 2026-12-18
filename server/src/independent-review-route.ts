import { independentReviewRequestSchema, LIMITS } from "@intentform/schema";
import { independentlyReview, LlmError } from "@intentform/llm";
import { requireTeacher } from "./auth.ts";
import { readJsonBody, sendApiError, sendJson, type RouteHandler } from "./http.ts";

/** 只接收教师正在编辑的题目。无表单 ID、无答卷读取、无版本写入。 */
export const handleIndependentReview: RouteHandler = async ctx => {
  if (!requireTeacher(ctx)) return;
  if (!ctx.llm) {
    sendApiError(ctx.res,"internal","审题服务尚未配置");
    return;
  }
  const input=await readJsonBody(ctx,LIMITS.reviewBodyMaxBytes,"题目过长，请分题复核");
  if (!input.ok) return;
  const parsed=independentReviewRequestSchema.safeParse(input.value);
  if (!parsed.success) {
    sendApiError(ctx.res,"bad_request","请检查题号、题目内容与填写格式后重试");
    return;
  }
  const cancel=new AbortController();
  const close=()=>{ if (!ctx.res.writableEnded) cancel.abort(); };
  ctx.res.once("close",close);
  try {
    if (ctx.res.destroyed) return;
    const report=await independentlyReview({config:ctx.llm.config,signal:cancel.signal},parsed.data);
    if (cancel.signal.aborted || ctx.res.destroyed) return;
    sendJson(ctx.res,200,report,{"cache-control":"no-store"});
  } catch(error) {
    if (cancel.signal.aborted || ctx.res.destroyed) return;
    if (error instanceof LlmError && error.code==="llm_config") {
      sendApiError(ctx.res,"bad_request","在线审题未启用，请检查模型设置。仍可查看本地检查结果。");
      return;
    }
    sendApiError(ctx.res,"internal","审题未完成，请稍后重试或人工复核");
  } finally {
    ctx.res.off("close",close);
  }
};
