/**
 * 学生端两个接口：取公开视图、提交答卷。
 *
 * 这一层只做"路径 + 方法 + 是否带 CSRF"，不做状态与文案：那些在 `fill/*.ts`
 * 里，纯函数、可测。这样改文案不需要碰网络代码。
 */

import {
  API_PATHS,
  type FillViewResponse,
  type SubmitRequest,
  type SubmitResponse,
} from "@intentform/schema";

import type { ApiResult, HttpClient } from "./http";

export interface FillApi {
  /** `GET /f/:slug` → 公开视图（结构上不含答案，见 `public-view.ts`）。 */
  readonly load: (slug: string) => Promise<ApiResult<FillViewResponse>>;
  readonly submit: (request: SubmitRequest) => Promise<ApiResult<SubmitResponse>>;
}

export function createFillApi(client: HttpClient): FillApi {
  const post = (body: SubmitRequest) =>
    client.request<SubmitResponse>(API_PATHS.submit, { method: "POST", body, csrf: true });
  return {
    load: (slug) => client.request<FillViewResponse>(API_PATHS.fill(slug)),
    async submit(request) {
      const result = await post(request);
      if (result.ok || !request.submitToken) return result;
      const renewed = result.failure.renewedSubmitToken;
      // 仅在服务端明确未收卷并换发同一尝试的凭据时重投一次。绝不切换试卷版本。
      if (!renewed || renewed.split(".")[0] !== request.submitToken.split(".")[0]) return result;
      return post({ ...request, submitToken: renewed });
    },
  };
}
