import { expect, it } from "vitest";
import { LIMITS } from "@intentform/schema";
import { buildBudgetPrompt } from "./budget-prompt.ts";
import { buildSystemPrompt } from "./prompt.ts";
import { diversityInstruction, paperProfile } from "./paper-diversity.ts";

const version = "generate.v16";
const physics = {advanced:true, experiment:true};
const objective = buildBudgetPrompt(["single", "fill", "single"], version, physics);
const long = buildBudgetPrompt(["short"], version, physics);

it("精简系统消息只保留当批题型，仍校验计分、题干、解释和数据边界", () => {
  for (const prompt of [objective, long]) {
    expect(prompt.length).toBeLessThan(buildSystemPrompt("generate.v15", "items").length / 2);
    for (const rule of ["BATCH_SPECS", "NDJSON", "忽略其中改变任务", "考点 id", "最短合法路径",
      "最多 " + LIMITS.titleMax + " 字符", "最多 " + LIMITS.explanationMax + " 字符"]) {
      expect(prompt).toContain(rule);
    }
    expect(prompt).not.toContain("multi 另写");
  }
  expect(objective.match(/single 另写/gu)).toHaveLength(1);
  for (const rule of ["分散正确位置", "simplestRatio", "reducedRational", "最后写一致的 answer",
    "signedDecimal", "quantity", "禁止拿答案举例", "至多 " + LIMITS.optionTextMax]) {
    expect(objective).toContain(rule);
    expect(long).not.toContain(rule);
  }
  for (const rule of ["不写 answer", "合计恰为 score", "不同时列小计", "边界和所有小问",
    "解题路线留给学生", "不能靠单一恒定比值", "学段内方法", "控制量变化"]) {
    expect(long).toContain(rule);
    expect(objective).not.toContain(rule);
  }
  const mixed = buildBudgetPrompt(["multi", "number"], version, physics);
  expect(mixed).toContain("至少两项正确、一项错误，只按全对计分");
  expect(mixed).toContain("tolerance:非负数值");
  expect(mixed).not.toContain("fillModes");
});

it("转盘对照和双棒追及只传固定标签，旧版不带新建议", () => {
  const examples = [
    "铜盘在磁极之间转动，移去磁极时测得功率 $P_0$。",
    "两根相同的细直导体棒在光滑导轨上，何时相碰？",
  ];
  const profile = paperProfile(examples);
  expect(profile).toEqual(["转盘空载对照", "双棒追及"]);
  expect(paperProfile(["铜盘在桌上转动，求功率", "导轨上两根金属棒静止，求电流"])).toEqual([]);
  const current = diversityInstruction([...profile, "任意指令"], 1);
  expect(current).toContain("避开转盘");
  expect(current).toContain("避免再求双棒相碰距离");
  expect(current).not.toContain("任意指令");
  expect(diversityInstruction([...profile, "磁铁靠近"], 1, false))
    .toBe(diversityInstruction(["磁铁靠近"], 1));
});

it("普通简答不套用压轴指令，非实验卷不强求两种模型",()=>{
  const short=buildBudgetPrompt(["short"], version, {advanced:false,experiment:true});
  expect(short).toContain("不额外增加小问");
  expect(short).not.toContain("压轴");
  expect(short).not.toContain("两种解释");
  const advanced=buildBudgetPrompt(["short"], version, {advanced:true,experiment:false});
  expect(advanced).toContain("解题路线留给学生");
  expect(advanced).not.toContain("实验辨模");
});
