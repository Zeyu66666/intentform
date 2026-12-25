import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { LIMITS, normalizeDisplayText } from "@intentform/schema";

import { compactExplanationLine } from "./compact-explanation.ts";
import { validateLine } from "./validate-line.ts";

const shortItem = (explanation: string): Record<string, unknown> => ({
  type: "short",
  id: "q_compact",
  title: "示例题",
  required: true,
  score: 5,
  bloom: "apply",
  knowledgePoint: "kp1",
  explanation,
});

const explanationOf = (raw: string): string =>
  (JSON.parse(raw) as { explanation: string }).explanation;

const layoutCanonical = (text: string): string =>
  text.replace(/(?<=[\d})])\\ (?=\\mathrm\{)/gu, "").replace(/ /gu, "");

describe("compactExplanationLine", () => {
  it("P126 q07/q08 通过 validateLine，推导、单位与评分点完整保留", () => {
    const log = readFileSync(
      new URL("../../../docs/prompt-log/P126/raw-20261218-cli.jsonl", import.meta.url),
      "utf8",
    );
    const row = JSON.parse(log.split(/\r?\n/u)[3] ?? "") as { reply: string };
    const raws = new Map<string, string>();
    for (const line of row.reply.split(/\r?\n/u).filter(Boolean)) {
      const item = JSON.parse(line) as { id: string };
      raws.set(item.id, line);
    }
    const scores = (text: string): string[] =>
      [...text.matchAll(/\d+分/gu)].map((match) => match[0] ?? "");
    const units = (text: string): string[] =>
      [...text.matchAll(/\\mathrm\{[^}]+\}/gu)].map((match) => match[0] ?? "");
    for (const id of ["q07", "q08"]) {
      const raw = raws.get(id);
      expect(raw).toBeDefined();
      if (raw === undefined) continue;
      const before = JSON.parse(raw) as Record<string, unknown> & { explanation: string };
      expect(validateLine(raw).ok).toBe(false);
      const opts = {kind:"quiz", compactExplanation:true} as const;
      expect(validateLine(raw,opts).ok).toBe(true);
      expect(validateLine(raw,{...opts,seenIds:new Set([id])})).toMatchObject({ok:false,codes:["E_DUP_ID"]});
      expect(normalizeDisplayText(before.explanation).length).toBeGreaterThan(LIMITS.explanationMax);
      const compacted = compactExplanationLine(raw);
      expect(validateLine(compacted).ok).toBe(true);
      const after = JSON.parse(compacted) as Record<string, unknown> & { explanation: string };
      expect(normalizeDisplayText(after.explanation).length).toBeLessThanOrEqual(LIMITS.explanationMax);
      const { explanation: beforeExplanation, ...beforeRest } = before;
      const { explanation: afterExplanation, ...afterRest } = after;
      expect(afterRest).toEqual(beforeRest);
      expect(layoutCanonical(afterExplanation)).toBe(layoutCanonical(beforeExplanation));
      expect(scores(afterExplanation)).toEqual(scores(beforeExplanation));
      expect(scores(afterExplanation).length).toBeGreaterThan(0);
      expect(units(afterExplanation)).toEqual(units(beforeExplanation));
      expect(afterExplanation).toContain("【评分要点】");
      if (id === "q07") expect(afterExplanation).toContain("$v(t)=v_c e^{-t/\\tau}$");
    }
  });

  it("未超长、恰好上限或字面换行归一后合格时不改动", () => {
    const base = "设 $x$ 时，";
    const exact = base.repeat(120) + "字".repeat(LIMITS.explanationMax - base.length * 120);
    expect(exact.length).toBe(LIMITS.explanationMax);
    const raw = JSON.stringify(shortItem(exact));
    expect(compactExplanationLine(raw)).toBe(raw);
    const literalBreaks = "\\n".repeat(LIMITS.explanationMax);
    const rawBreaks = JSON.stringify(shortItem(literalBreaks));
    expect(validateLine(rawBreaks).ok).toBe(true);
    expect(compactExplanationLine(rawBreaks)).toBe(rawBreaks);
  });

  it("JSON 语法错误、未知节点、分节说明与无法压入上限时原样返回", () => {
    const broken = '{"type":"short","id":"q1","explanation":"x"';
    expect(compactExplanationLine(broken)).toBe(broken);
    const essay = JSON.stringify({ type: "essay", id: "q1", explanation: "设 $x$ 时，".repeat(160) });
    expect(compactExplanationLine(essay)).toBe(essay);
    const section = JSON.stringify({
      type: "section",
      id: "sec1",
      title: "分节",
      description: "设 $x$ 时，".repeat(160),
    });
    expect(compactExplanationLine(section)).toBe(section);
    const dense = JSON.stringify(shortItem("字".repeat(LIMITS.explanationMax + 1)));
    expect(compactExplanationLine(dense)).toBe(dense);
  });

  it("保护公式内空格、转义美元、换行、单位与评分点", () => {
    const tail =
      "$x + y$ 与 $a\\ b$、$\\sin\\ x$、$3\\ \\mathrm{m}$、\\$5；\n【评分要点】建模 2 分：步骤 1 分。";
    const explanation = "设 $x + y$ 时，".repeat(84) + tail;
    const raw = JSON.stringify(shortItem(explanation));
    const out = compactExplanationLine(raw);
    expect(out).not.toBe(raw);
    expect(validateLine(out).ok).toBe(true);
    const after = explanationOf(out);
    expect(after).toContain("$x + y$");
    expect(after).toContain("$a\\ b$");
    expect(after).toContain("$\\sin\\ x$");
    expect(after).toContain("$3\\mathrm{m}$");
    expect(after).toContain("\\$5");
    expect(after).toContain("\n【评分要点】建模 2 分：步骤 1 分。");
    expect(layoutCanonical(after)).toBe(layoutCanonical(explanation));
    expect(after.match(/\n/gu)?.length).toBe(explanation.match(/\n/gu)?.length);
  });

  it("公式语法错误时不压缩并原样返回", () => {
    const raw = JSON.stringify(shortItem("设 $\\frac{1}{$ 时，".repeat(100)));
    expect(compactExplanationLine(raw)).toBe(raw);
  });

  it("只替换 explanation 字符串值，其他字段的原始 JSON 文本不变", () => {
    const explanation = "设 $x$ 时，".repeat(140);
    const token = JSON.stringify(explanation);
    const raw = `{ "type": "short", "id": "q_keep", "title": "\\u9898\\u76ee", "score": 5, "explanation": ${token}, "required": true }`;
    const start = raw.indexOf(token);
    const out = compactExplanationLine(raw);
    expect(out).not.toBe(raw);
    expect(out.slice(0, start)).toBe(raw.slice(0, start));
    expect(out.endsWith('"required": true }')).toBe(true);
    expect((JSON.parse(out) as { title: string }).title).toBe("题目");
    expect(validateLine(out).ok).toBe(true);
  });
});
