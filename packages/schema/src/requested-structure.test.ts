import { describe, expect, it } from "vitest";
import { requestedStructure, planDifferences } from "./requested-structure.ts";

describe("从教师明确写出的题型和分值核对计划", () => {
  it("区分开头的题型数量、并列题型各自的数量和整卷分值", () => {
    expect(requestedStructure("2 道单选，填空、数值和简答各 1 道，共 25 分")).toEqual({
      counts: { single: 2, fill: 1, number: 1, short: 1 }, totalScore: 25,
    });
  });
  it("题型在前、全角数字、中文数字、每题分值和补答", () => {
    expect(requestedStructure("单项选择题：３ 道，多选和填空各两道。每题五分\n- 题量：７ 题")).toEqual({
      counts: { single: 3, multi: 2, fill: 2 }, totalCount: 7, perItem: 5,
    });
    expect(requestedStructure("请出二十道题，满分一百分，前两题考函数")).toMatchObject({
      totalCount: 20, totalScore: 100,
    });
  });
  it("数量冲突时不替教师猜，题号、用时与不等式也不算数量", () => {
    expect(requestedStructure("第 12 题用图。至少3道单选，简答不超过２道，共20分钟")).toEqual({counts:{}});
    expect(requestedStructure("3道多选，改成4道多选")).toEqual({ counts: {} });
    expect(requestedStructure("共8题，其中3道考函数，第2题难一些")).toEqual({ counts: {}, totalCount: 8 });
  });
  it.each([
    "预计3到5道单选，填空2至4题，满分60到80分", "3—5道选择题，2～3道单选",
    "第3道单选，第2题用图，选择题至少4道，填空题2道左右",
    "单选3道以上，简答2题以内，每题2到4分，30分钟",
    "共 6 道题左右，总分 40 分以上", "单选题约三道，最多两道简答题",
  ])("不把范围、上限和题号当作精确数量 %#", text => {
    expect(requestedStructure(text)).toEqual({counts:{}});
  });
  it("识别中文整卷满分、补答数字与解答题", () => {
    expect(requestedStructure("一共二十二道题：单选题八道，多选题四道，填空题四道，解答题六道，满分一百五十分")).toEqual({
      counts: {single:8, multi:4, fill:4, short:6}, totalCount:22, totalScore:150,
    });
    expect(requestedStructure("英语测验\n- 题量：10\n- 总分：50")).toEqual({counts:{}, totalCount:10, totalScore:50});
    expect(requestedStructure("共8题，改成共10题")).toEqual({counts:{}});
  });
  it("按题型分配的分数不能当成全卷每题的分数", () => {
    const scoped = requestedStructure("单选题4道，每题3分；2道填空题（每题4分）");
    expect(scoped).toMatchObject({counts:{single:4,fill:2}, typeScores:{single:3,fill:4}, totalScore:20});
    expect(scoped.perItem).toBeUndefined();
    const partial = requestedStructure("单选题3道每题4分，简答题一道");
    expect(partial.perItem).toBeUndefined();
    expect(partial.totalScore).toBeUndefined();
    expect(requestedStructure("单选3题共12分，填空2题共8分，简答2题共20分").totalScore).toBe(40);
    expect(requestedStructure("满分50分，单选题5道共20分，另有简答")).toMatchObject({totalScore:50});
    expect(requestedStructure("单选4题、填空2题，每题3分")).toMatchObject({perItem:3});
  });
  it("选择题只确定总数，单选和多选可由教师自由分配", () => {
    const request = requestedStructure("选择题共8道，每题5分，解答题2道各15分");
    expect(request).toMatchObject({choices:{count:8, perItem:5}, counts:{short:2}, totalScore:70});
    expect(request.counts.single).toBeUndefined();
    const plan = {title:"小测", kind:"quiz", sections:[{title:"练习",count:10}], typeMix:{single:6,multi:2,short:2},
      totalCount:10, totalScore:70, knowledgePoints:[]} as const;
    expect(planDifferences(request, plan)).toEqual([]);
    expect(planDifferences(request, {...plan, typeMix:{single:4,multi:2,short:2,fill:2}}))
      .toEqual(["选择题原要求 8 题，计划 6 题"]);
    expect(requestedStructure("共4道题，2道单选各3分，2道填空各4分").totalScore).toBe(14);
    expect(requestedStructure("单选共5题，填空共3题，简答共1题").counts).toEqual({single:5,fill:3,short:1});
  });
  it.each([
    ["共10题，选择题共8道，每题5分（其中6道单选、2道多选），解答题2道各15分", 70],
    ["选择题共8题共40分，其中单选6题各5分、多选2题各5分", 40],
    ["选择题8道，其中单选6题各3分，多选2题各4分，简答2题各15分", 56],
    ["单选4题，共12分；填空2题，共8分", 20],
    ["单选4题，共12分；填空2题", undefined],
    ["共8题，单选4题共12分，另有填空", undefined],
    ["选择题共8题共40分，其中单选6题各3分、多选2题各4分", undefined],
    ["单选题5道共20分，另有简答题", undefined],
    ["选择题8道，其中单选6题各3分，多选2题", undefined],
    ["单选4题，每题3分，填空题2道（共8分）", 20],
    ["单选4题，每题3分，填空题2道，共20分", 20],
  ] as const)("题型小计没有遗漏、重叠或冲突时才合计 %s", (text, score) => {
    expect(requestedStructure(text).totalScore).toBe(score);
  });
  it.each([
    "单选三题，共12分，另有简答题",
    "单选三题，共计12分，其余题为填空题，共5道题",
    "共五题，单选三题，共12分",
    "共5题，单选3道，每题2分；简答题共4分",
    "共8题，单选题共12分，填空题和计算题分值待定",
  ])("未列全题数时不把小计当满分 %s", text => {
    const request = requestedStructure(text);
    expect(request.totalScore).toBeUndefined();
    expect(request.perItem).toBeUndefined();
  });
  it.each([
    ["单选三题，每题4分，另有简答题", 4],
    ["共10题，单选6道，每题5分，剩余为填空题", 5],
    ["共5题，单选3道，每题2分", 2],
    ["共5题，单选3道，每题2分；简答题共4分", 2],
  ] as const)("单列一种题型的每题分值不能沿用到全卷 %s", (text, score) => {
    const request = requestedStructure(text);
    expect(request.typeScores?.single).toBe(score);
    expect(request.perItem).toBeUndefined();
    expect(request.totalScore).toBeUndefined();
  });
  it("每道只出现一次的题型可以写括号内分值，多题时保留小计", () => {
    const request = requestedStructure("单选1题（5分），填空2题（每题5分），简答1题（10分）");
    expect(request).toMatchObject({typeScores:{single:5,fill:5,short:10}, totalScore:25});
    expect(requestedStructure("单选4道（12分）；填空题2道（8分）；解答题1道10分").totalScore).toBe(30);
    expect(requestedStructure("单选1题（5分钟），填空2题（每题5分）").totalScore).toBeUndefined();
    expect(requestedStructure("单选3道，填空2道。单选共9分，填空共8分").totalScore).toBe(17);
  });
  it("题型后直接跟每题分值时，不套用到其他题型", () => {
    expect(requestedStructure("共8题，单选题每题3分，填空题每题4分")).toEqual({
      counts:{}, totalCount:8, typeScores:{single:3,fill:4},
    });
    expect(requestedStructure("共6题，单选4题，共12分，填空2题，每题4分").totalScore).toBe(20);
    expect(requestedStructure("选择题8道（其中单选6道、多选2道），每题5分，解答题2道各15分"))
      .toEqual({counts:{single:6,multi:2,short:2}, choices:{count:8,perItem:5}, typeScores:{short:15}, totalScore:70});
    expect(requestedStructure("每题3分，单选4道，填空2道").perItem).toBe(3);
    expect(requestedStructure("单选4题每题4分，填空2题，另有简答题").totalScore).toBeUndefined();
  });
  it("总分相同仍按题号指出每题分值的差别", () => {
    const item = {section:1, knowledgePoint:"abc", action:"算出答案", difficulty:"basic"} as const;
    const plan = {title:"小测", kind:"quiz", sections:[{title:"练习",count:2}], typeMix:{single:1,fill:1},
      totalCount:2, totalScore:10, knowledgePoints:[{id:"abc",name:"加法"}], items:[
        {...item,type:"single",number:1,score:4},{...item,type:"fill",number:2,score:6},
      ] } as const;
    expect(planDifferences(requestedStructure("1道单选每题3分，1道填空每题7分"), plan)).toEqual([
      "单选每题原要求 3 分，第 1 题分值不同", "填空每题原要求 7 分，第 2 题分值不同",
    ]);
  });
  it("需求中总题数和每题分值都明确时，不能按计划中错误的题数推算总分", () => {
    const plan = { title:"随堂练习", kind:"quiz", sections:[{title:"练习", count:5}], typeMix:{single:5},
      totalScore:25, totalCount:5, knowledgePoints:[] } as const;
    expect(planDifferences(requestedStructure("共6题，每题5分"), plan)).toContain("总分原要求 30 分，计划 25 分");
  });
  it("按原要求逐项提示，问卷略过分值，不改教师已调整的结构", () => {
    const request = requestedStructure("共6题，4道单选、2道填空，总分30分");
    const plan = { title: "随堂练习", kind: "quiz", sections: [{ title: "练习", count: 5 }],
      typeMix: {single: 5}, totalScore: 20, totalCount: 5, knowledgePoints: [] } as const;
    expect(planDifferences(request, plan)).toEqual([
      "整卷原要求 6 题，计划 5 题", "单选原要求 4 题，计划 5 题",
      "填空原要求 2 题，计划 0 题", "总分原要求 30 分，计划 20 分",
    ]);
    expect(planDifferences(requestedStructure("每题5分"), plan)).toEqual(["总分原要求 25 分，计划 20 分"]);
    expect(planDifferences(requestedStructure("满分30分"), {...plan, kind:"survey",totalScore:0})).toEqual([]);
    expect(planDifferences(request, { ...plan, totalCount:6,typeMix:{single:4,fill:2},totalScore:30 })).toEqual([]);
    expect(plan.totalCount).toBe(5);
  });
});
