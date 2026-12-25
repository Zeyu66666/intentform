import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { LIMITS } from "@intentform/schema";
import { compactQuizTitleLine } from "./compact-explanation.ts";
import { validateLine } from "./validate-line.ts";

const row = JSON.parse(readFileSync(new URL(
  "../../../docs/prompt-log/P133/raw-20261220-cli.jsonl", import.meta.url
), "utf8").trim().split("\n")[2]!) as { reply: string };
const raw = row.reply.trim();
const original = JSON.parse(raw) as { title: string; explanation: string; id: string };
const options = { kind: "quiz", compactTitle: true, compactExplanation: true } as const;
const formulas = (s: string) => s.match(/\$[^$]+\$/gu);

it("真实物理第八题只清理八个排版空格、两个空行，保留表格、公式和解析", () => {
  expect(original.title.length).toBe(510);
  expect(validateLine(raw, { kind: "quiz", compactExplanation: true }).ok).toBe(false);
  const compact = compactQuizTitleLine(raw);
  const item = JSON.parse(compact) as typeof original;
  expect(item.title.length).toBe(LIMITS.titleMax);
  expect(item.title.replaceAll(" ", "")).toBe(original.title.replaceAll(" ", "").replaceAll("\n\n", "\n"));
  expect(formulas(item.title)).toEqual(formulas(original.title));
  expect(compact).toBe(raw.replace(JSON.stringify(original.title), JSON.stringify(item.title)));
  expect(validateLine(raw, options).ok).toBe(true);
  expect(validateLine(raw, {...options, seenIds: new Set([original.id])}))
    .toMatchObject({ok:false, codes:["E_DUP_ID"]});
  expect(validateLine(raw, {...options, kind:"survey"}).ok).toBe(false);
});

it("同时超限也需完整校验，保留公式内单位空白及其余字段", () => {
  const title = "测量 $3\\ \\mathrm{m}$ 时，".repeat(24);
  const explanation = "测量 $x$ 时，".repeat(116);
  const line = JSON.stringify({...original, title, explanation});
  expect(title.length).toBeGreaterThan(LIMITS.titleMax);
  expect(explanation.length).toBeGreaterThan(LIMITS.explanationMax);
  const valid = validateLine(line, options);
  expect(valid.ok).toBe(true);
  if (valid.ok) expect(formulas(valid.node.title)).toEqual(formulas(title));
  expect(validateLine(JSON.stringify({...original, score: -1}),options).ok).toBe(false);
});

it("格式、代码、公式错误、重复键和无法无损缩短的题干维持失败", () => {
  for (const title of ["字".repeat(501), original.title + "字", "按代码缩进" + original.title,
    original.title.replace("$v$", "$"+String.raw`\frac{1}{`+"$"), "已达标 $x$。"]) {
    const line = JSON.stringify({...original, title});
    expect(compactQuizTitleLine(line)).toBe(line);
  }
  const duplicate = raw.replace("{", '{"ti\\u0074le":"重复",');
  expect(compactQuizTitleLine(duplicate)).toBe(duplicate);
  for (const type of ["section", "single", "fill", "multi", "number"]) {
    const line = JSON.stringify({...original, type});
    expect(compactQuizTitleLine(line)).toBe(line);
  }
});
