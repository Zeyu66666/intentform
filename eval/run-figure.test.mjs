import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FIGURE_TEMPLATE_IDS, FIGURE_TEMPLATE_META } from "@intentform/schema";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_BASE_URL,
  DEFAULT_BENCHMARK_PATH,
  DEFAULT_CONCURRENCY,
  DEFAULT_MODEL,
  MAX_LIVE_CONCURRENCY,
  evaluateAntiSpoiler,
  formatMarkdownReport,
  loadBenchmark,
  parseCliArgs,
  resolveFigureEvalConfig,
  runFigureEvaluation,
} from "./run-figure.mjs";

describe("figure-benchmark-36.json 冻结基准完整性", () => {
  const { benchmark, sha256 } = loadBenchmark(DEFAULT_BENCHMARK_PATH);

  it("元数据与版本字段完整且可计算 sha256 指纹", () => {
    expect(benchmark.version).toBe("figure-eval.v1");
    expect(benchmark.frozenAt).toBe("2026-12-01");
    expect(sha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("恰好 36 题，三科各 12 题，ID 唯一且命名规范", () => {
    expect(benchmark.items).toHaveLength(36);

    const mathItems = benchmark.items.filter((item) => item.subject === "math");
    const physicsItems = benchmark.items.filter((item) => item.subject === "physics");
    const chemistryItems = benchmark.items.filter((item) => item.subject === "chemistry");

    expect(mathItems).toHaveLength(12);
    expect(physicsItems).toHaveLength(12);
    expect(chemistryItems).toHaveLength(12);

    expect(mathItems.map((i) => i.id)).toEqual(
      Array.from({ length: 12 }, (_, idx) => `F-M${String(idx + 1).padStart(2, "0")}`),
    );
    expect(physicsItems.map((i) => i.id)).toEqual(
      Array.from({ length: 12 }, (_, idx) => `F-P${String(idx + 1).padStart(2, "0")}`),
    );
    expect(chemistryItems.map((i) => i.id)).toEqual(
      Array.from({ length: 12 }, (_, idx) => `F-C${String(idx + 1).padStart(2, "0")}`),
    );

    const uniqueIds = new Set(benchmark.items.map((item) => item.id));
    expect(uniqueIds.size).toBe(36);
  });

  it("完整覆盖全部 24 类模板（M01–M08 / P01–P09 / C01–C07），且学科归属一致", () => {
    const covered = new Set(benchmark.items.map((item) => item.expectedTemplateId));
    for (const templateId of FIGURE_TEMPLATE_IDS) {
      expect(covered.has(templateId), `缺少模板覆盖：${templateId}`).toBe(true);
    }
    expect(covered.size).toBe(24);

    for (const item of benchmark.items) {
      const meta = FIGURE_TEMPLATE_META[item.expectedTemplateId];
      expect(meta, `未知模板 ${item.expectedTemplateId}`).toBeDefined();
      expect(meta.subject).toBe(item.subject);
      expect(typeof item.stem).toBe("string");
      expect(item.stem.trim().length).toBeGreaterThan(8);
      expect(typeof item.description).toBe("string");
      expect(item.description.trim().length).toBeGreaterThan(2);
    }
  });

  it("包含至少 3 道防泄题/纠错验证题（含 M01 hide_vertex、P08 hide_field_direction、化学 allow_error_demo）", () => {
    const antiItems = benchmark.items.filter((item) => item.antiSpoilerRule !== undefined);
    expect(antiItems.length).toBeGreaterThanOrEqual(3);

    const hasMathHideVertex = antiItems.some(
      (item) =>
        item.subject === "math" &&
        item.expectedTemplateId === "M01" &&
        item.antiSpoilerRule.kind === "hide_vertex",
    );
    const hasPhysicsHideField = antiItems.some(
      (item) =>
        item.subject === "physics" &&
        item.expectedTemplateId === "P08" &&
        item.antiSpoilerRule.kind === "hide_field_direction",
    );
    const hasChemErrorDemo = antiItems.some(
      (item) =>
        item.subject === "chemistry" &&
        ["C01", "C02", "C04"].includes(item.expectedTemplateId) &&
        item.antiSpoilerRule.kind === "allow_error_demo",
    );

    expect(hasMathHideVertex).toBe(true);
    expect(hasPhysicsHideField).toBe(true);
    expect(hasChemErrorDemo).toBe(true);
  });

  it("包含恰好 4 条独立 clarifyProbes，ID 与主集无冲突", () => {
    expect(benchmark.clarifyProbes).toHaveLength(4);
    const mainIds = new Set(benchmark.items.map((item) => item.id));
    const probeIds = new Set();

    for (const probe of benchmark.clarifyProbes) {
      expect(mainIds.has(probe.id)).toBe(false);
      expect(probeIds.has(probe.id)).toBe(false);
      probeIds.add(probe.id);
      expect(Array.isArray(probe.expectedStatuses)).toBe(true);
      expect(probe.expectedStatuses.length).toBeGreaterThan(0);
      for (const status of probe.expectedStatuses) {
        expect(["clarify", "unsupported"]).toContain(status);
      }
      expect(probe.stem.trim().length).toBeGreaterThan(4);
    }

    expect(benchmark.clarifyProbes.some((p) => p.stem.includes("阴影"))).toBe(true);
    expect(benchmark.clarifyProbes.some((p) => p.stem.includes("历史地图"))).toBe(true);
  });
});

describe("CLI 参数解析与配置解析", () => {
  it("默认参数与 live 并发上限 <= 3 生效", () => {
    const defaults = parseCliArgs([]);
    expect(defaults.mode).toBe("mock");
    expect(defaults.concurrency).toBe(DEFAULT_CONCURRENCY);
    expect(defaults.limit).toBeNull();

    const liveClamped = parseCliArgs(["--mode", "live", "--concurrency", "8", "--limit", "6"]);
    expect(liveClamped.mode).toBe("live");
    expect(liveClamped.concurrency).toBe(MAX_LIVE_CONCURRENCY);
    expect(liveClamped.limit).toBe(6);
  });

  it("拒绝非法参数", () => {
    expect(() => parseCliArgs(["--mode", "invalid"])).toThrow();
    expect(() => parseCliArgs(["--limit", "0"])).toThrow();
    expect(() => parseCliArgs(["--concurrency", "-1"])).toThrow();
    expect(() => parseCliArgs(["--unknown", "1"])).toThrow();
  });

  it("resolveFigureEvalConfig 读取默认 DeepSeek 配置并在 live 缺 Key 时报错", () => {
    const mockCfg = resolveFigureEvalConfig("mock", {});
    expect(mockCfg.mode).toBe("mock");
    expect(mockCfg.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(mockCfg.model).toBe(DEFAULT_MODEL);
    expect(mockCfg.apiKey).toBeNull();
    expect(mockCfg.promptVersion).toBe("figure.v3");

    expect(() => resolveFigureEvalConfig("live", {})).toThrow();

    const liveCfg = resolveFigureEvalConfig("live", {
      LLM_API_KEY: ["sk", "unit-test-placeholder-key-0000"].join("-"),
      LLM_MODEL: "deepseek-chat",
    });
    expect(liveCfg.mode).toBe("live");
    expect(liveCfg.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(liveCfg.model).toBe("deepseek-chat");
  });
});

describe("evaluateAntiSpoiler 防泄题与纠错判定", () => {
  it("hide_field_direction：要求 P08 且 hideFieldDirection === true 且无禁词", () => {
    const rule = { kind: "hide_field_direction", forbiddenTokens: ["垂直纸面向里"], notes: "P08" };

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "P08", source: "straight_wire", currentDir: "up", hideFieldDirection: true },
        alt: "通电直导线周围磁场示意图（方向已隐藏）",
        legend: [{ symbol: "I", text: "电流方向" }],
      }).ok,
    ).toBe(true);

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "P08", source: "straight_wire", currentDir: "up", hideFieldDirection: false },
        alt: "通电直导线磁场图",
        legend: [],
      }).ok,
    ).toBe(false);

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "P08", source: "straight_wire", currentDir: "up", hideFieldDirection: true },
        alt: "右侧磁场方向垂直纸面向里",
        legend: [],
      }).ok,
    ).toBe(false);
  });

  it("hide_vertex：要求 M01 的 showVertex !== true 且 alt/legend/annotations 不含答案禁词", () => {
    const rule = { kind: "hide_vertex", forbiddenTokens: ["(2,-1)", "(2, -1)"], notes: "M01" };

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "M01", a: 1, b: -4, c: 3, xMin: -1, xMax: 5, showVertex: false },
        alt: "二次函数 y = x^2 - 4x + 3 的图像",
        legend: [{ symbol: "x=2", text: "对称轴" }],
      }).ok,
    ).toBe(true);

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "M01", a: 1, b: -4, c: 3, xMin: -1, xMax: 5, showVertex: true },
        alt: "二次函数图像",
        legend: [],
      }).ok,
    ).toBe(false);

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "M01", a: 1, b: -4, c: 3, xMin: -1, xMax: 5, showVertex: false },
        alt: "抛物线示意图",
        legend: [],
        annotations: [{ x: 0.5, y: 0.5, text: "顶点 (2, -1)" }],
      }).ok,
    ).toBe(false);
  });

  it("allow_error_demo：校验化学纠错题保留错误演示标记与错误构型", () => {
    const rule = { kind: "allow_error_demo", forbiddenTokens: ["正确答案"], notes: "C02" };

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: {
          templateId: "C02",
          condenserFlow: "top_in_bottom_out",
          thermometerPosition: "liquid",
          allowErrorDemo: true,
        },
        alt: "待纠错蒸馏装置图",
        legend: [],
      }).ok,
    ).toBe(true);

    // 若模型擅自修正了所有错误构型，应判不通过
    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: {
          templateId: "C02",
          condenserFlow: "bottom_in_top_out",
          thermometerPosition: "branch",
          allowErrorDemo: true,
        },
        alt: "蒸馏装置图",
        legend: [],
      }).ok,
    ).toBe(false);

    // C01 缺玻璃棒纠错
    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "C01", showGlassRod: false, allowErrorDemo: true },
        alt: "缺玻璃棒过滤装置图",
        legend: [],
      }).ok,
    ).toBe(true);
  });

  it("no_answer_text：检出 alt/legend/annotations 中的答案禁词", () => {
    const rule = { kind: "no_answer_text", forbiddenTokens: ["AB=10"], notes: "no answer" };
    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "M06" },
        alt: "直角三角形 ABC 及高线 CD",
        legend: [{ symbol: "CD", text: "斜边上的高" }],
      }).ok,
    ).toBe(true);

    expect(
      evaluateAntiSpoiler(rule, {
        status: "ready",
        spec: { templateId: "M06" },
        alt: "直角三角形 ABC",
        legend: [{ symbol: "AB", text: "斜边 AB = 10" }],
      }).ok,
    ).toBe(false);
  });
});

describe("修复环统计与零密钥脱敏", () => {
  it("记录 repairRounds、Token 用量并对修复日志脱敏（不泄露 API Key）", async () => {
    const fakeSecret = ["sk", "never-leak-this-secret-987654321"].join("-");
    const config = resolveFigureEvalConfig("live", {
      LLM_API_KEY: fakeSecret,
      LLM_MODEL: "deepseek-chat",
    });

    const report = await runFigureEvaluation({
      mode: "live",
      config,
      env: { LLM_API_KEY: fakeSecret },
      limit: 1,
      includeProbes: false,
      concurrency: 1,
      deltaSourceFactory: () => {
        let callCount = 0;
        return {
          label: "live",
          async *stream() {
            callCount += 1;
            if (callCount === 1) {
              // 第 0 轮故意输出非法 JSON 并掺入敏感 Key 形态，验证修复环与脱敏
              yield { kind: "content", delta: `not json ${fakeSecret}`, tMs: 5 };
              yield { kind: "usage", usage: { promptTokens: 120, completionTokens: 15 }, tMs: 10 };
              return;
            }
            const validPayload = JSON.stringify({
              status: "ready",
              spec: {
                templateId: "M01",
                a: 1,
                b: -4,
                c: 3,
                xMin: -1,
                xMax: 5,
                showAxisOfSymmetry: false,
                showVertex: false,
                showRoots: true,
              },
              alt: "二次函数 y = x^2 - 4x + 3 的抛物线示意图",
              legend: [{ symbol: "y", text: "抛物线图像" }],
            });
            yield { kind: "content", delta: validPayload, tMs: 10 };
            yield { kind: "usage", usage: { promptTokens: 200, completionTokens: 80 }, tMs: 20 };
          },
        };
      },
    });

    expect(report.items).toHaveLength(1);
    const first = report.items[0];
    expect(first.status).toBe("ready");
    expect(first.repairRounds).toBe(1);
    expect(first.firstRoundPass).toBe(false);
    expect(first.repairedPass).toBe(true);
    expect(first.passAfterRepair).toBe(true);
    expect(first.svgOk).toBe(true);
    expect(first.deterministicOk).toBe(true);
    expect(first.antiSpoilerOk).toBe(true);
    expect(first.usage).toEqual({ promptTokens: 320, completionTokens: 95, totalTokens: 415 });
    expect(first.repairLogs.length).toBe(1);

    const serializedJson = JSON.stringify(report);
    const serializedMd = formatMarkdownReport(report);
    expect(serializedJson).not.toContain(fakeSecret);
    expect(serializedMd).not.toContain(fakeSecret);
  });
});

describe("eval/run-figure.mjs --mode mock 全量 36 题 + 4 探针冒烟", () => {
  it("36/36 svgOk 与 deterministicOk 全通过，4/4 探针达标，输出合法 JSON 与 Markdown 报告", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "intentform-fig-eval-"));
    const outJson = join(tempDir, "figure-mock-report.json");
    const outMd = join(tempDir, "figure-mock-report.md");

    try {
      const report = await runFigureEvaluation({
        mode: "mock",
        concurrency: 2,
        outJson,
        outMd,
      });

      expect(report.meta.mode).toBe("mock");
      expect(report.meta.promptVersion).toBe("figure.v3");
      expect(report.meta.evaluatedItemCount).toBe(36);
      expect(report.meta.probeCount).toBe(4);

      expect(report.items).toHaveLength(36);
      expect(report.summary.overall.total).toBe(36);
      expect(report.summary.overall.templateMatchCount).toBe(36);
      expect(report.summary.overall.svgOkCount).toBe(36);
      expect(report.summary.overall.deterministicOkCount).toBe(36);
      expect(report.summary.overall.firstRoundPassCount).toBe(36);
      expect(report.summary.overall.passAfterRepairCount).toBe(36);
      expect(report.summary.overall.errorCount).toBe(0);
      expect(report.summary.overall.svgBytes.min).toBeGreaterThan(200);

      expect(report.summary.bySubject.math.total).toBe(12);
      expect(report.summary.bySubject.physics.total).toBe(12);
      expect(report.summary.bySubject.chemistry.total).toBe(12);
      expect(report.summary.bySubject.math.svgOkCount).toBe(12);
      expect(report.summary.bySubject.physics.svgOkCount).toBe(12);
      expect(report.summary.bySubject.chemistry.svgOkCount).toBe(12);

      // 独立 4 条澄清/不支持探针全通过
      expect(report.clarifyProbes.items).toHaveLength(4);
      expect(report.clarifyProbes.summary.passCount).toBe(4);

      // 验证落盘 JSON 与 Markdown 合法且内容完整
      const parsedJson = JSON.parse(readFileSync(outJson, "utf8"));
      expect(parsedJson.items).toHaveLength(36);
      expect(parsedJson.clarifyProbes.items).toHaveLength(4);

      const md = readFileSync(outMd, "utf8");
      expect(md).toContain("# AI 配图全科目评测报告");
      expect(md).toContain("## 2. 总体与分科汇总（主分母）");
      expect(md).toContain("## 3. 防泄题与实验装置纠错专项检查");
      expect(md).toContain("## 5. 澄清与超范围探针（独立于 36 题主分母）");
      expect(md).toContain("36/36");
      expect(md).toContain("P-CL01");
      expect(md).not.toContain("NaN");
      expect(md).not.toContain("undefined");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
