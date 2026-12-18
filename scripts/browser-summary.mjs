/** 只公开固定的步骤、耗时和核对结果。保留原日志在本地，不带入链接、答卷、账号或路径。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

function source(file) {
  return readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r\n", "\n");
}

export function browserStepNames() {
  return [...source("./browser-closed-loop.mjs").matchAll(/await step\(\s*"([^"]+)"\s*,\s*async/gu)].map(match => match[1]);
}

export function suiteDigest() {
  return createHash("sha256").update(source("./browser-closed-loop.mjs")).update("\n")
    .update(source("./browser-figure-checks.mjs")).update("\n").update(source("./browser-review-checks.mjs")).digest("hex");
}

const checks = {
  independentReview:{ independent:true,rechecked:true,studentHidden:true,cancellation:true,readOnly:true,provider:"loopback" },
  generate: { source:"演示" },
  submitted: { score:20, maxScore:25, pending:5 },
  graded: { gradedScore:4 },
  answerReview: { reviewed:true },
  aiGrading: { autoSaved:false },
  image: { wordHasMedia:true },
  aiFigure: { recipeRestored:true, unsupportedPreservedOriginal:true, printImageCount:2,
    wordHasSecondMedia:true, cspViolations:0, consoleErrorsInStep:0 },
  itemBlueprint: { studentHidden:true, cspViolations:0, consoleErrorsInStep:0 },
  multipleBlanks: { blankCount:2, focusBlank:2, score:6, originalAnswersExported:true },
  draftConflict: { manualRetained:true, staleSuggestionsRemoved:true, latestVersionLoaded:true, cancelPreservesEdits:true },
  studentConflict: { cancelKeepsAnswers:true, unchangedRetained:1, changedCleared:1, score:10 },
  practice: { attempts:2, pending:1, exportedRows:1, sourceVersion:1, plannedItems:6, distinctActions:6,
    canUnlink:true, scoreDifferenceConfirmed:true, studentViewClean:true, comparedAfterSubmit:true },
  requirementChange: { practiceDetached:true, staleClarificationDropped:true, stalePlanDropped:true, resetClearsPlan:true },
  scoringPlan: { count:5, total:25, exactScores:true, lengthWarning:true, correctionClearsWarning:true, fitsPhone:true, checkedWidths:6 },
  replayFigure: { source:"replay", pdfEmbeddedImage:true, wordEmbeddedImage:true },
};

function publicResult(report) {
  const names = browserStepNames();
  if (!report || report.ok !== true || report.cspViolations !== 0 || report.suiteSha256 !== suiteDigest() ||
      !names.length || !Array.isArray(report.steps) || names.length !== report.steps.length ||
      report.steps.some((step, i) => step?.ok !== true || step.name !== names[i] ||
        !Number.isSafeInteger(step.durationMs) || step.durationMs < 0)) {
    throw new Error("浏览器实测记录与当前验收脚本不一致，请重新运行浏览器验收");
  }
  const { completedAt } = report;
  if (typeof completedAt !== "string" || !Number.isFinite(Date.parse(completedAt)) ||
      new Date(completedAt).toISOString() !== completedAt) throw new Error("浏览器验收缺少有效的完成时间");
  const result = {
    ok:report.ok, completedAt, suiteSha256:report.suiteSha256,
    mode:"生产构建，离线演示和已有记录回放",
    cspViolations:report.cspViolations,
    steps:report.steps.map(({name,ok,durationMs}) => ({name,ok,durationMs})),
  };
  for (const [section, fields] of Object.entries(checks)) {
    result[section] = {};
    for (const [name, expected] of Object.entries(fields)) {
      const actual = report[section]?.[name];
      if (actual !== expected) throw new Error(`浏览器验收缺少通过记录 ${section}.${name}`);
      result[section][name] = actual;
    }
  }
  const editor = report.aiFigure?.editorChecks;
  result.aiFigure.editorChecks = {};
  for (const key of ["localTrial","protectedVertex","splitAndRender","touchDrag","opticalProtection","reviewMismatch","strictFormats","opticalSketch"]) {
    if (editor?.[key] !== true) throw new Error("缺少绘图与试判核对 " + key);
    result.aiFigure.editorChecks[key] = true;
  }
  return result;
}

export function checkBrowserReport(report) {
  if (!isDeepStrictEqual(report, publicResult(report))) {
    throw new Error("公开记录包含未核对的内容，请用原始日志重新生成摘要");
  }
  return report.steps.length;
}

export function browserSummary(logPath) {
  const log = readFileSync(logPath, "utf8").replace(/^\uFEFF/u, "").replaceAll("\r\n", "\n").trim();
  const start = log.lastIndexOf('\n{\n  "ok":');
  const raw = log.startsWith('{\n  "ok":') ? log : log.slice(start + 1);
  let report;
  try {
    report = JSON.parse(raw.replace(/\nexitcode=0$/u, ""));
  } catch {
    throw new Error("没有找到完整的浏览器验收报告，请检查日志和退出状态");
  }
  return publicResult(report);
}

if (import.meta.main) {
  const [path] = process.argv.slice(2);
  if (!path) throw new Error("用法 node scripts/browser-summary.mjs <日志路径>");
  console.log(JSON.stringify(browserSummary(path), null, 2));
}
