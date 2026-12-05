import { createHmac, timingSafeEqual } from "node:crypto";

export function issueRosterSubmitCode(formId: string, entryId: string, secret: string): string {
  const signature = createHmac("sha256", secret)
    .update(`roster-submit:v1:${formId}:${entryId}`)
    .digest("base64url");
  return `${entryId}.${signature}`;
}

export function verifyRosterSubmitCode(formId: string, code: string, secret: string): string | undefined {
  const separator = code.indexOf(".");
  if (separator < 1) return undefined;
  const entryId = code.slice(0, separator);
  const expected = Buffer.from(issueRosterSubmitCode(formId, entryId, secret));
  const actual = Buffer.from(code);
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? entryId : undefined;
}
