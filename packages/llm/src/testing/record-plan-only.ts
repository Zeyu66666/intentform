/**
 * 一次性：只重录蓝图（plan）三条回放录像，不动 generate 那三条。
 *
 * 用法（Key 从当前进程环境变量读，不读 .env）：
 *   node --experimental-strip-types src/testing/record-plan-only.ts --real-upstream
 *
 * 为什么单独写一个：`record-fixtures.ts --real-upstream` 会把 plan 和 generate
 * 六条一起重录，而这次只有提示词升到 `plan.v3`，`generate.v7` 一个字没改，
 * 没必要让三条已通过的生成录像跟着换行、换时间戳。
 */

import { GENERATE_PRESETS } from "@intentform/schema";

import { DEFAULT_FIXTURE_DIR, DEFAULT_PROMPT_VERSION, resolveLlmRuntimeConfig } from "../config.ts";
import { silentLogger } from "../logger.ts";
import { planForm } from "../plan.ts";
import { createRecordSource } from "../sources.ts";
import type { WriteFixtureResult } from "../fixtures.ts";

async function main(): Promise<void> {
  if (!process.argv.includes("--real-upstream")) throw new Error("这条脚本只做真实上游录制");
  const apiKey = (process.env["LLM_API_KEY"] ?? "").trim();
  if (apiKey === "") throw new Error("需要真实 LLM_API_KEY");

  const config = resolveLlmRuntimeConfig("record", process.env, {
    fixtureDir: DEFAULT_FIXTURE_DIR,
    promptVersion: DEFAULT_PROMPT_VERSION,
  });
  process.stdout.write(`蓝图 <- ${config.baseUrl}（model=${config.model}，${String(GENERATE_PRESETS.length)} 次请求）\n`);

  for (const preset of GENERATE_PRESETS) {
    const held: { result: WriteFixtureResult | null } = { result: null };
    const source = createRecordSource(config, {
      onRecorded: (result) => {
        held.result = result;
      },
    });
    const blueprint = await planForm({ config, source, logger: silentLogger }, { requirement: preset.requirement });
    const finished: WriteFixtureResult | null = held.result;
    if (finished === null) throw new Error(`蓝图录制未落盘：${preset.id}`);
    process.stdout.write(
      `  ${preset.id}-plan hash=${finished.hash} bytes=${String(finished.bytes)} 知识点=${String(blueprint.knowledgePoints.length)}\n`,
    );
    for (const point of blueprint.knowledgePoints) {
      process.stdout.write(`    ${point.id} -> ${point.name}\n`);
    }
  }
}

await main();
