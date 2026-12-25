/**
 * 一次性提交令牌单测（P47 N-11）。
 */

import { describe, expect, it } from "vitest";
import { issueSubmitToken, verifySubmitToken } from "./submit-token.ts";

const TEST_SECRET = "submit-token-unit-test-secret-01"; // secret-scan:allow
const SLUG = "abcde23456";

describe("submit-token", () => {
  it("签发的令牌仅含十六进制与点号，可被同一 slug 与密钥校验通过", () => {
    const nowMs = 1_700_000_000_000;
    const token = issueSubmitToken(SLUG, TEST_SECRET, nowMs, 3600);
    expect(token).toMatch(/^[0-9a-f]{32}\.\d+\.[0-9a-f]{64}$/);

    const verified = verifySubmitToken(token, SLUG, TEST_SECRET, nowMs + 10_000);
    expect(verified).toEqual({
      ok: true,
      tokenId: token.split(".")[0],
      expiresAtSec: Math.floor(nowMs / 1000) + 3600,
    });
  });

  it("跨 slug、错误密钥或篡改字段均被判为 invalid", () => {
    const nowMs = 1_700_000_000_000;
    const token = issueSubmitToken(SLUG, TEST_SECRET, nowMs, 3600);
    const [nonce, exp, sig] = token.split(".");

    expect(verifySubmitToken(token, "other23456", TEST_SECRET, nowMs)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifySubmitToken(token, SLUG, "wrong-secret-for-unit-test-00000", nowMs)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifySubmitToken(`${nonce ?? ""}.${String(Number(exp) + 1)}.${sig ?? ""}`, SLUG, TEST_SECRET, nowMs)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifySubmitToken(`${nonce ?? ""}.${exp ?? ""}.${"0".repeat(64)}`, SLUG, TEST_SECRET, nowMs)).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(verifySubmitToken("not-a-valid-token", SLUG, TEST_SECRET, nowMs)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("超过过期时间后返回 expired，刚好等于过期秒仍有效", () => {
    const nowMs = 1_700_000_000_000;
    const token = issueSubmitToken(SLUG, TEST_SECRET, nowMs, 60);

    expect(verifySubmitToken(token, SLUG, TEST_SECRET, nowMs + 60_000).ok).toBe(true);
    const expired = verifySubmitToken(token, SLUG, TEST_SECRET, nowMs + 61_000);
    expect(expired).toMatchObject({
      ok: false,
      reason: "expired",
    });
    if (expired.ok || expired.reason !== "expired") throw new Error("expected expired");
    expect(verifySubmitToken(expired.renewed, SLUG, TEST_SECRET, nowMs + 62_000)).toMatchObject({
      ok: true, tokenId: token.split(".")[0],
    });
  });

  it("每次签发都产生不同的随机 nonce", () => {
    const nowMs = 1_700_000_000_000;
    const a = issueSubmitToken(SLUG, TEST_SECRET, nowMs);
    const b = issueSubmitToken(SLUG, TEST_SECRET, nowMs);
    expect(a).not.toBe(b);
  });
});
