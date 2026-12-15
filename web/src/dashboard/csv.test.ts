import { describe, expect, it } from "vitest";

import { API_PATHS, CSV_BASE_COLUMNS } from "@intentform/schema";

import { CSV_HEADER_BASE, containsAnswerColumn, csvFileName, csvHref } from "./csv";

describe("csvHref", () => {
  it("教师下载保留看板所用版本，兼容用代号替换姓名", () => {
    expect(csvHref("原卷", true, "v2/1 &")).toBe(
      "/api/forms/%E5%8E%9F%E5%8D%B7/submissions.csv?redact=1&format=teacher&versionId=v2%2F1%20%26",
    );
  });

  it("与契约 API_PATHS.submissionsCsv 完全一致（不手拼路径）", () => {
    expect(csvHref("form-1")).toBe(API_PATHS.submissionsCsv("form-1", { readable: true }));
    expect(csvHref("form-1")).toBe("/api/forms/form-1/submissions.csv?format=teacher");
  });

  it("formId 里的特殊字符只编码一次", () => {
    expect(csvHref("a/b")).toBe("/api/forms/a%2Fb/submissions.csv?format=teacher");
  });

  it("开启脱敏时追加 redact=1 查询参数", () => {
    expect(csvHref("form-1", true)).toBe(API_PATHS.submissionsCsv("form-1", { redact: true, readable: true }));
    expect(csvHref("form-1", true)).toBe("/api/forms/form-1/submissions.csv?redact=1&format=teacher");
  });
});

describe("csvFileName", () => {
  it("导出多份时不互相覆盖", () => {
    expect(csvFileName("form-1")).toBe("submissions-form-1.csv");
    expect(csvFileName("form-1")).not.toBe(csvFileName("form-2"));
  });

  it("脱敏导出文件名带 -redacted 后缀", () => {
    expect(csvFileName("form-1", true)).toBe("submissions-form-1-redacted.csv");
  });
});

describe("导出的列安全", () => {
  it("固定前缀四列与契约一致", () => {
    expect(CSV_HEADER_BASE).toEqual(CSV_BASE_COLUMNS);
    expect(CSV_HEADER_BASE).toHaveLength(4);
    expect(CSV_HEADER_BASE[0]).toBe("submission_id");
  });

  it("前缀列里不含 answer / explanation（混进去就是泄题材料）", () => {
    expect(containsAnswerColumn(CSV_HEADER_BASE)).toBe(false);
  });

  it("守卫本身能识别出答案列", () => {
    expect(containsAnswerColumn(["submission_id", "answer"])).toBe(true);
    expect(containsAnswerColumn(["submission_id", "explanation"])).toBe(true);
    expect(containsAnswerColumn(["submission_id", "score"])).toBe(false);
  });
});
