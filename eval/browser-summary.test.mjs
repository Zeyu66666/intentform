import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { browserSummary, checkBrowserReport } from "../scripts/browser-summary.mjs";

function published() {
  return JSON.parse(readFileSync(new URL("../docs/evidence/browser-fixes-20261222.json", import.meta.url), "utf8"));
}

describe("浏览器验收公开记录", () => {
  it("只摘录核对过的内容，兼容 Windows 日志和独立 JSON", () => {
    const report = published();
    expect(checkBrowserReport(report)).toBe(report.steps.length);
    const dir = mkdtempSync(join(tmpdir(), "intentform-report-"));
    const log = join(dir, "run.log");
    try {
      const local = published();
      local.steps[0].page = "local-only";
      local.submitted.privateDetails = ["local-only"];
      local.screenshots = ["local-only"];
      const raw = JSON.stringify(local, null, 2);
      for (const input of [raw, "\uFEFF[loop] start\r\n" + raw.replaceAll("\n", "\r\n") + "\r\nexitcode=0\r\n"]) {
        writeFileSync(log, input);
        expect(browserSummary(log)).toEqual(report);
      }
      for (const input of [raw.slice(0, -1), raw + "\nexitcode=1", ""]) {
        writeFileSync(log, input);
        expect(() => browserSummary(log)).toThrow("没有找到完整");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["漏项", r => { r.steps.pop(); }],
    ["顺序不同", r => { r.steps.reverse(); }],
    ["缺少光学保护", r => { delete r.aiFigure.editorChecks.opticalProtection; }],
    ["未检查分数和正号", r => { delete r.aiFigure.editorChecks.strictFormats; }],
    ["未检查折射方向示意", r => { r.aiFigure.editorChecks.opticalSketch = false; }],
    ["忽略图文差异", r => { r.aiFigure.editorChecks.reviewMismatch = false; }],
    ["夹带原始图文", r => { r.aiFigure.editorChecks.stem = "local-only"; }],
    ["未通过", r => { r.steps[2].ok = false; }],
    ["耗时异常", r => { r.steps[1].durationMs = -1; }],
    ["缺少学生换版核对", r => { delete r.studentConflict; }],
    ["得分不同", r => { r.multipleBlanks.score = 5; }],
    ["没有覆盖六种屏宽", r => { r.scoringPlan.checkedWidths = 1; }],
    ["脚本不一致", r => { r.suiteSha256 = "0".repeat(64); }],
    ["日期不存在", r => { r.completedAt = "2026-02-30T10:00:00.000Z"; }],
    ["缺少完成时间", r => { delete r.completedAt; }],
    ["有页面加载限制违规", r => { r.cspViolations = 1; }],
    ["多余的原始路径", r => { r.screenshots = []; }],
    ["多余的答卷信息", r => { r.submitted.privateDetails = []; }],
    ["步骤中夹带本地数据", r => { r.steps[0].page = "local-only"; }],
  ])("拒绝%s的公开记录", (_title, edit) => {
    const report = published();
    edit(report);
    expect(() => checkBrowserReport(report)).toThrow();
  });
});
