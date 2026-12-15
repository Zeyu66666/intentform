/**
 * 发布流程的**纯**决策层：把「失败长什么样」翻译成「界面该显示什么、按钮该不该出现」。
 *
 * 放在 `.ts` 而不是组件里，是因为这些判断有明确的对错：401 要给登录入口、
 * 400 要保留具体问题的位置和修正办法、
 * 断网要能重试。写在 `.tsx` 里就只能靠肉眼，写在这里能被 `vitest` 钉住。
 */

import { API_PATHS, type CreateFormResponse, type FormKind, type PublishResponse } from "@intentform/schema";

import { isNetworkFailure, isUnauthorized } from "../api/failures";
import { readableMessage } from "../feedback";
import type { ApiFailure } from "../api/http";
import type { PublishDraftFailure } from "./build-draft";

/** 401 时不自动跳转：跳走会把正在展示的时间线/预览整片抹掉，演示当场断掉。 */
export const PUBLISH_LOGIN_MESSAGE = "登录已过期，请重新登录后再试。";

export type PublishFailureKind =
  /** 本地预检就失败了，根本没有发出请求。 */
  | "draft"
  /** 401：没有会话。 */
  | "unauthorized"
  /** 400：服务端整表检查。 */
  | "gate"
  /** 请求没到达服务端（断网/被拦）。 */
  | "network"
  /** 5xx：服务端自己出错。 */
  | "server"
  | "other";

export interface PublishFailureView {
  readonly kind: PublishFailureKind;
  readonly message: string;
  /** 是否给「先登录」按钮。 */
  readonly showLogin: boolean;
}

/**
 * `ApiFailure` → 视图。
 *
 * 判定次序是有讲究的：**先看是不是未登录，再看是不是连不上**。真实断网时
 * `http.ts` 给的是 `{status: null, code: null}`，所以"连不上"这一支不会误吃 401；
 * 反过来，只要服务端明确说了未登录（状态码或错误码任一命中），用户该看到的就是登录入口。
 *
 * 部分旧服务仍按 code@path 返回位置，转换为教师能读懂的提示。
 */
export function describePublishFailure(failure: ApiFailure): PublishFailureView {
  if (isUnauthorized(failure)) {
    return { kind: "unauthorized", message: PUBLISH_LOGIN_MESSAGE, showLogin: true };
  }
  const message = readableMessage(failure.message);
  if (isNetworkFailure(failure)) {
    return { kind: "network", message, showLogin: false };
  }
  if (failure.status === 400) {
    return { kind: "gate", message, showLogin: false };
  }
  if (failure.status !== null && failure.status >= 500) {
    return { kind: "server", message: "暂时无法保存或发布，请稍后重试。", showLogin: false };
  }
  return { kind: "other", message, showLogin: false };
}

/** 本地预检失败（没发请求）→ 同一种视图，界面只有一条渲染分支。 */
export function describeDraftFailure(draft: PublishDraftFailure): PublishFailureView {
  return { kind: "draft", message: readableMessage(draft.message), showLogin: false };
}

/** 发布成功后界面要留住的东西。 */
export interface PublishedForm {
  readonly formId: string;
  readonly versionId: string;
  readonly slug: string;
  /** 站内路径，例如 `/f/abc123`（`API_PATHS.fill` 的唯一来源）。 */
  readonly path: string;
  readonly title: string;
  readonly kind: FormKind;
  /** quiz 的满分；survey 为 `null`（不判分，不伪填 0）。 */
  readonly totalScore: number | null;
}

/**
 * 用两次响应拼出"已发布"。slug 来自 publish 响应，路径只从 `API_PATHS.fill` 取——
 * 前端手写 `/f/` 前缀，改一处就会和路由/后端漂。
 */
export function toPublishedForm(
  form: CreateFormResponse["form"],
  version: CreateFormResponse["version"],
  slug: PublishResponse["slug"],
  totalScore: number | null,
): PublishedForm {
  return {
    formId: form.id,
    versionId: version.id,
    slug,
    path: API_PATHS.fill(slug),
    title: form.title,
    kind: form.kind,
    totalScore,
  };
}

/**
 * 给学生看/发的绝对地址。
 *
 * `origin` 由调用方从 `window.location` 取（纯函数不碰全局）；末尾多余的 `/` 会去掉，
 * 免得拼出 `http://host//f/slug`。
 */
export function formatStudentUrl(path: string, origin: string): string {
  const base = origin.replace(/\/+$/u, "");
  return `${base}${path}`;
}
