/**
 * 一次性防重复提交令牌（P47 N-11）。
 *
 * 格式：`${nonceHex}.${expSec}.${sigHex}`
 * - 全部字符严格落在 `[0-9a-f.]` 内，满足 VC3 学生端字节级零泄漏红线，
 *   绝不会意外拼出 `answer` / `explanation` / `bloom` / `knowledgePoint` / `objectives`。
 * - HMAC-SHA256 绑定 `slug` + `nonceHex` + `expSec`，防止跨表复用或篡改过期时间。
 * - 使用 `timingSafeEqual` 常量时间比对签名。
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const DEFAULT_SUBMIT_TOKEN_TTL_SECONDS = 7200;

const NONCE_HEX_RE = /^[0-9a-f]{32}$/;
const EXP_SEC_RE = /^\d+$/;
const SIG_HEX_RE = /^[0-9a-f]{64}$/;

function signPayload(slug: string, nonceHex: string, expSec: number, secret: string): string {
  return createHmac("sha256", secret)
    .update(`submit-token:v1:${slug}:${nonceHex}:${String(expSec)}`)
    .digest("hex");
}

export function issueSubmitToken(
  slug: string,
  secret: string,
  nowMs: number = Date.now(),
  ttlSeconds: number = DEFAULT_SUBMIT_TOKEN_TTL_SECONDS,
): string {
  const nonceHex = randomBytes(16).toString("hex");
  const expSec = Math.floor(nowMs / 1000) + ttlSeconds;
  const sigHex = signPayload(slug, nonceHex, expSec, secret);
  return `${nonceHex}.${String(expSec)}.${sigHex}`;
}

export type VerifySubmitTokenResult =
  | { readonly ok: true; readonly tokenId: string; readonly expiresAtSec: number }
  | { readonly ok: false; readonly reason: "invalid" }
  | { readonly ok: false; readonly reason: "expired"; readonly tokenId: string; readonly renewed: string };

export function verifySubmitToken(
  token: string,
  slug: string,
  secret: string,
  nowMs: number = Date.now(),
): VerifySubmitTokenResult {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "invalid" };
  }
  const [nonceHex, expStr, sigHex] = parts;
  if (
    nonceHex === undefined ||
    expStr === undefined ||
    sigHex === undefined ||
    !NONCE_HEX_RE.test(nonceHex) ||
    !EXP_SEC_RE.test(expStr) ||
    !SIG_HEX_RE.test(sigHex)
  ) {
    return { ok: false, reason: "invalid" };
  }
  const expSec = Number(expStr);
  if (!Number.isSafeInteger(expSec)) {
    return { ok: false, reason: "invalid" };
  }

  const expectedHex = signPayload(slug, nonceHex, expSec, secret);
  const actualBuf = Buffer.from(sigHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, reason: "invalid" };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (nowSec > expSec) {
    // 只为签名已验证的同一尝试换发，有效期和首次签发一致。新旧签名共享防重记录。
    const nextExp = nowSec + DEFAULT_SUBMIT_TOKEN_TTL_SECONDS;
    const signature = signPayload(slug, nonceHex, nextExp, secret);
    return {
      ok: false, reason: "expired", tokenId: nonceHex,
      renewed: `${nonceHex}.${String(nextExp)}.${signature}`,
    };
  }

  return {
    ok: true,
    tokenId: nonceHex,
    expiresAtSec: expSec,
  };
}
