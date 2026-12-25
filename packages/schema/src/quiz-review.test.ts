import { describe, expect, it } from "vitest";
import { reviewQuizItems, rubricPoints, type FormItem } from "./index.ts";

const short = { id: "aaa", type: "short", title: "列式并解答", required: true, score: 8, maxLength: 400 } as const;
const fill = { id: "bbb", type: "fill", title: "位移 ____，路程 ____", required: true, answer: ["+10 m", "18 m"] } as const;
function issues(item: FormItem): readonly string[] {
  return reviewQuizItems([item]).get(item.id)?.map((issue) => issue.kind) ?? [];
}

describe("教师审题", () => {
  it("复现真实 8 分题列了 9 分的缺陷，去掉重复得分点后消失", () => {
    const explanation = "解得 750 元。评分要点：设式（3分）；配方（2分）；检验（1分）；范围（1分）；作答（1分）。";
    expect(issues({ ...short, explanation: explanation + "书写（1分）。" })).toEqual(["rubricTotal"]);
    expect(issues({ ...short, explanation })).toEqual([]);
    expect(rubricPoints("解题用了 2 分钟。评分：列式 2 分、计算 1 分（共3分），论证 5 分。漏写扣1分。最多给 4 分")).toEqual([2, 1, 5]);
    expect(issues({ ...short, explanation: "解得 750 元。" })).toContain("missingRubric");
  });
  it("检查答案格式示例泄题、逐空对应、精度要求与分段长答案", () => {
    expect(issues({ ...fill, title: "位移（格式如「+10 m」）____" })).toEqual(expect.arrayContaining(["blankCount", "answerExample"]));
    expect(issues({ ...fill, fillModes: ["decimal", "decimal"] })).toEqual([]);
    expect(issues({ ...fill, title: "保留两位小数：____、____" })).toEqual([]);
    expect(issues({ ...fill, answer: ["a<1 时为 1；a≥1 时为 2", "0"] })).toContain("longFill");
  });
  it("识别同值干扰项和多选部分给分承诺，保留大小写不同的物理单位", () => {
    const multi = {
      id: "ccc", type: "multi", title: "少选得 2 分", required: true, answer: ["a", "c"],
      options: [{ id: "a", text: "0.4 V" }, { id: "b", text: "$0.40\\,\\mathrm{V}$" }, { id: "c", text: "2 V" }],
    } as const;
    expect(issues(multi)).toEqual(["duplicateChoice", "multiCredit"]);
    expect(issues({ ...multi, title: "少选不得分", options: [multi.options[0], { id: "b", text: "0.4 v" }, multi.options[2]] })).toEqual([]);
  });
  it("按真实题号检查重复，避免把不同常数或含参数的残缺式识别成同一个函数", () => {
    const first = { ...fill, title: "抛物线 $y=x^2-2x-3$ 与直线的交点" };
    const result = reviewQuizItems([
      { type: "section", title: "基础", id: "sec" }, first,
      { ...first, id: "qq2", title: "2. 抛物线 $y=x^2-2x-3$ 与直线的交点" },
      { ...first, id: "qq3", title: "函数 $y=x^2-2x-3$ 的最小值" },
      { ...first, id: "qq4", title: "函数 $y=x^2-2x-3m$ 的最大值" },
    ]);
    expect(result.get("qq2")?.[0]?.evidence).toContain("第 1 题");
    expect(result.get("qq3")?.[0]?.kind).toBe("repeatedFunction");
    expect(result.get("qq4")?.some((r) => r.kind === "repeatedFunction")).toBeFalsy();
  });
  it("缺图按 null 与 undefined 统一判定，不重复提示已就绪图或未绑定规格", () => {
    const item = { ...fill, title: "如图所示", image: null };
    expect(issues(item)).toContain("missingFigure");
    expect(reviewQuizItems([item], { figures: new Set([item.id]) }).get(item.id)?.some((r) => r.kind === "missingFigure")).toBeFalsy();
    expect(issues({ ...fill, title: "根据下表计算" })).toContain("missingTable");
  });
});

describe("真实题目复查", () => {
  const base = { id: "phy", type: "single", required: true,
    title: "物体初速度为 8 m/s，2 s 末速度为 2 m/s。则在这 2 s 内物体的加速度（ ）",
    options: [{ id: "a", text: "-3" }, { id: "b", text: "+3" }] } as const;
  it("仅给初末速度不能当成恒加速，平均与匀变速两种改法均可", () => {
    expect(issues(base)).toEqual(["accelerationScope"]);
    for (const title of ["物体做匀减速直线运动。" + base.title, base.title.replace("加速度","平均加速度")]) {
      expect(issues({ ...base, title })).toEqual([]);
    }
  });
  it("简化为同一二次函数后只提醒一次，不混淆符号或含参题", () => {
    const flags = reviewQuizItems(["$y=x^2-2x-3$", "$y=(x-1)^2-4$", "$y=-(x-1)^2-4$", "$y=x^2-2x-3m$"]
      .map((title,i) => ({ ...base, title, id: "tmp"+i })));
    expect([...flags.keys()]).toEqual(["tmp1"]);
    expect(flags.get("tmp1")?.[0]?.kind).toBe("repeatedFunction");
  });
  it.each([["$\\frac{1}{2}$","0.5"],["√8","2√2"],["72 km/h","20 m/s"]])("干扰项 %s 与 %s 等值", (x,y) => {
    const item = { ...base, title: "计算下式的值", options: [{ id: "a", text: x }, { id: "b", text: y }] };
    expect(issues(item)).toContain("duplicateChoice");
    expect(issues({ ...item, title: "下列哪项是最简形式" })).toEqual([]);
  });
  it("评分标题允许空白和强调，识别格式、正号和精度与判分冲突", () => {
    expect(rubricPoints("共计8分。**评分要点** ：建模（3 分），论证（5 分），总分：8 分")).toEqual([3,5]);
    expect(issues({ ...fill, title: "位移必须带正负号，路程带单位", fillModes: ["decimal","decimal"] })).toContain("signFormat");
    expect(issues({ ...fill, title: "均保留两位小数", fillModes: ["decimal","decimal"] })).toContain("precisionFormat");
    expect(issues({ ...fill, title: "计算结果只填数值", answer: ["8"] })).toContain("strictNumeric");
  });
});

describe("评分点分组", () => {
  it("长解答末尾的给分明细与标题重合，保留子项错分及独立加分提示",()=>{
    const proof="建立关系（2分）：回路电流。临界条件（3分）：求出电阻。验证可达性与单位（3分）：任意有限时间都到不了。可达性论证2分，单位与结论1分。";
    expect(rubricPoints(proof)).toEqual([2,3,3]);
    expect(issues({...short,explanation:proof.replace("论证2分","论证1分")})).toEqual(["rubricGroup"]);
    expect(rubricPoints(proof+"额外说明1分。")).toEqual([2,3,3,1]);
    expect(rubricPoints(proof.replace("单位与结论","额外理由"))).toEqual([2,3,3,2,1]);
  });
  const circuit = "评分要点：方案与模型（3分）：电路连接正确（1分）；电表接法正确（1分）；公式正确（1分）。量程与测量范围论证（3分）：估算（1分）；量程（1分）；控制条件（1分）。边界处理（2分）：风险（1分）；措施（1分）。";
  it("电路实卷分组只有 8 分，子项错分仍然提醒", () => {
    expect(rubricPoints(circuit)).toEqual([3,3,2]);
    expect(issues({ ...short, explanation:circuit })).toEqual([]);
    const wrong = circuit.replace("量程（1分）","量程（2分）");
    expect(issues({ ...short, explanation:wrong })).toEqual(["rubricGroup"]);
    expect(issues({ ...short, explanation:circuit+"书写规范（1分）。" })).toEqual(["rubricTotal"]);
  });
  it("数学复测标题与正文重复、混排小数、分组只列小计", () => {
    const steps = [3,2,1,1,1].map(n => `步骤说明（${n}分）：论证得${n}分`).join("；");
    expect(rubricPoints("评分要点："+steps)).toEqual([3,2,1,1,1]);
    expect(rubricPoints("建模 3 分。**论证 (2 分)**：条件（0.5分）、结论（1.5分）。验证（3分）：验算取值范围。共计8分")).toEqual([3,2,3]);
    expect(issues({ ...short, explanation:steps.replace("得3分","得1分") })).toEqual(["rubricGroup"]);
  });
});

it("对既有样卷只报告格式冲突，不追溯改变判分", () => {
  for (const [title,value,mode] of [
    ["计算 AC = ____，结果化为最简根式","2\\sqrt{3}","radical"],
    ["求均值 ____，写成小数或最简分数","83.6","rational"],
    ["速度单位为 m/s，速度为 ____，须带单位","4 m/s","quantity"],
  ] as const) {
    const item = { ...fill, title, answer:[value], fillModes:[mode] };
    expect(issues(item)).toEqual(["formatConflict"]);
    expect(item.fillModes).toEqual([mode]);
  }
});

describe("连续同位的单选答案只作本地提醒", () => {
  const questions = Array.from({length: 6}, (_,i) => ({
    type:"single" as const, id:"qq"+i, required:true, title:"独立问题 "+i, answer:"x"+i,
    options:[{id:"a",text:"甲"},{id:"x"+i,text:"乙"},{id:"c",text:"丙"}],
  }));
  const flags = (items: readonly FormItem[], numbers?:ReadonlyMap<string, number>) =>
    [...reviewQuizItems(items, numbers ? {numbers} : {})]
      .filter(([,issues])=>issues.some(issue=>issue.kind==="choiceRun"));
  it("按正确选项实际位置判断，不依赖相同 id，长串只提醒一次",()=>{
    const before=JSON.stringify(questions);
    const hits=flags(questions);
    expect(hits.map(([id])=>id)).toEqual(["qq3"]);
    expect(hits[0]?.[1][0]?.evidence).toContain("第 1 至 4 题");
    expect(JSON.stringify(questions)).toBe(before);
    expect(flags(questions.slice(0,3))).toHaveLength(0);
  });
  it("遇到分节、实际题号间断、换位或未配置答案，不把两侧串起来",()=>{
    const early=questions.slice(0,3), late=questions.slice(3);
    expect(flags([...early,{type:"section",id:"sec",title:"第二节"},...late])).toHaveLength(0);
    expect(flags(questions,new Map(questions.map((q,i)=>[q.id,i<3?i+1:i+2])))).toHaveLength(0);
    for(const answer of ["a","unknown"]) {
      expect(flags([...early,{...late[0]!,answer},...late.slice(1)])).toHaveLength(0);
    }
  });
});

it("只提示导轨题解析中的微积分，不修改答案或阻止明示可用的解法", () => {
  const item = { ...short, title: "导体棒沿导轨进入磁场，判断能否到达右端。",
    explanation: "由 $q=\\int I dt$ 得结果（8分）。" };
  expect(issues(item)).toEqual(["physicsCalculus"]);
  expect(issues({ ...item, title: "禁止使用微积分。" + item.title })).toContain("physicsCalculus");
  expect(issues({ ...item, explanation: "由 $m\\frac{\\mathrm dv}{\\mathrm dt}=-F$ 积分（8分）。" }))
    .toContain("physicsCalculus");
  expect(issues({ ...item, explanation: "用平均电流求电荷量，再用冲量定理，不用微积分（8分）。" })).toEqual([]);
  for (const title of ["允许用微积分。" + item.title, "不用配图，求函数定积分。", "求直线导轨的长度。"]) {
    expect(issues({ ...item, title })).not.toContain("physicsCalculus");
  }
});
