import { describe, expect, it } from "vitest";
import { checkSubjectData, publicView, reviewQuizItems, type FormItem } from "./index.ts";

const groups = "A组 $85$ 分，权重 $20\\%$；B组 $92$ 分，权重 $30\\%$；C组 $78$ 分，权重 $50\\%$。";
const item = (answer:string, title = groups + "求加权平均数。加权平均数＝____ 分（可写成小数或最简分数）。"): FormItem =>
  ({id:"weighted", type:"fill", required:true, score:5, title, answer:[answer], explanation:"结果为 85。"});

describe("加权平均数由题干验算", () => {
  it("不参考给出的答案和解析，用乘积核实小数和分数等值写法", () => {
    const good = checkSubjectData(item("83.6"));
    expect(good?.title).toBe("加权平均数验算");
    expect(good?.facts.join(" ")).toContain("85 × 20% + 92 × 30% + 78 × 50% = 83.6");
    expect(checkSubjectData(item("418/5"))?.discrepancy).toBeUndefined();
    const rounded = checkSubjectData(item("84",groups+"结果四舍五入到整数。加权平均数为____。"));
    expect(rounded?.facts.join(" ")).toContain("83.6");
    expect(rounded?.facts.at(-1)).toContain("未舍入");
    expect(rounded?.discrepancy).toBeUndefined();
    const wrong = item("85");
    expect(checkSubjectData(wrong)?.facts).toEqual(good?.facts);
    const issue = reviewQuizItems([wrong]).get(wrong.id)?.[0];
    expect(issue?.kind).toBe("calculationConflict");
    expect(issue?.evidence).toContain("83.6");
    expect(issue?.correction).not.toMatch(/83\.6|顶点|函数/u);
    expect(JSON.stringify(publicView({meta:{version:1,title:"统计",kind:"quiz",objectives:[],totalScore:5},
      items:[wrong]}))).not.toMatch(/83\.6|验算|答案|解析/u);
  });

  it.each([
    "还需扣除2分，","去掉最高分后，","前三组仅占全部成绩的六成。","按原成绩减5分后，",
    "各组得分翻倍后，","只计算前两组的","除去缺考者后，","小组得分需乘以0.8。","假设全部得分加10，",
    "每项得分换算为百分制后，","加权成绩再乘2，","以上数据有误，","总评还含出勤分，",
    "第四组的分数未公布，","另有一项单独加分。","加权平均数还要加上出勤分，",
    "加权分加上奖励后，","权重需要重新分配。","将各成绩先折算成百分制，","另有一组得分未知。"
  ])("有额外条件或只取部分数据时，不能把原成绩当成答案 · %s", condition => {
    const sample = item("99",groups+condition+"加权平均数为____分。");
    expect(checkSubjectData(sample)).toBeUndefined();
    expect(reviewQuizItems([sample]).get(sample.id)?.some(i=>i.kind==="calculationConflict")).not.toBe(true);
  });

  it.each([
    "第一组70分，权重未公布。", "共有两组数据。", "三个小组中只选两个。", "加权结果还要乘以系数。"
  ])("处理题前说明中的附加条件 · %s", preface => {
    expect(checkSubjectData(item("0",preface+groups+"加权平均数为____分。"))).toBeUndefined();
  });

  it.each([
    "某校对三个小组的综合表现评分，结果如下：", "某校开展综合实践活动，三个小组的成果得分及所占权重如下：",
    "共有3组参加比赛，各组得分和权重如下：", "本次比赛满分100分，三组参加。",
  ])("题前叙述不应因“参加”等字眼跳过直接验算 · %s", intro => {
    expect(checkSubjectData(item("0", intro+groups+"请计算加权平均数＝____分。"))?.discrepancy).toContain("83.6");
  });

  it.each([
    "所有原始分数取平方根后，", "取倒数后，", "以各组排名为分数，", "乙组不参加统计，",
    "只算甲和丙的", "舍弃末组再求", "忽略首组，", "使用中位数代替末组，",
    "权重按逆序排列，", "由上表得到的总评还要综合考勤，", "各组成绩上浮一成后，",
    "取其中两组，", "第三组按零分计，", "不含首组的", "取 x 倍的",
  ])("只接受能确认直接计算的题目 · %s", extra => {
    expect(checkSubjectData(item("0", groups+extra+"加权平均数为____。"))).toBeUndefined();
  });

  it("不把两段数值或错误的填空算式拼成题目条件", () => {
    for (const title of [groups.replace("85","8 5")+"加权平均数为____。",
      groups+"加权平均数为____分，请填其相反数。", groups+"加权平均数为____分（填其平方）。"]) {
      expect(checkSubjectData(item("0",title))).toBeUndefined();
    }
  });

  it("两份统计样卷的任务和格式描述仍可验算", () => {
    const cases = [
      "三个小组的综合表现评分如下："+groups+"请按题目给出的权重计算这三个小组得分的加权平均数（分），结果保留到小数点后一位。加权平均数为 ____ 分（注意：只填数值，不要带单位；与小数等值的分数也视为正确）。",
      "三个小组的成果得分及所占权重如下："+groups+"求这三组得分的加权平均数。加权平均数＝____ 分（只填数值，可写成小数或最简分数）。",
    ];
    for (const stem of cases) expect(checkSubjectData(item("83.6",stem))?.facts.join(" ")).toContain("83.6");
  });

  it("小数权重与分数按十进制准确计算，权重合计错误时只提示核对条件", () => {
    const title = "甲组 0.1 分，权重为 12.5%；乙组 0.3 分，权重为 87.5%。加权平均数为 ____ 分。";
    expect(checkSubjectData(item("0.2",title))?.discrepancy).toContain("0.275");
    expect(checkSubjectData(item("11/40",title))?.discrepancy).toBeUndefined();
    expect(checkSubjectData(item("0.2",title.replace("87.5%","87%")))?.discrepancy).toContain("99.5%");
  });

  it.each([
    groups + "求加权平均数与 80 的差为 ____。",
    groups + "四舍五入后加权平均数为 ____。",
    groups + "加权平均数为 ____，总分为 ____。",
    groups.replace("C组","B组") + "加权平均数为 ____。",
    groups.replace("92","2+90") + "加权平均数为 ____。",
    groups.replace("78","-78") + "加权平均数为 ____。",
    groups.replace("30\\%","30\\%+5\\%") + "加权平均数为 ____。",
    groups.replace("50\\%","x\\%") + "加权平均数为 ____。",
    groups.replace("C组","C组____") + "已知加权平均数为 83.6 分。",
    "甲组 78 分，权重 10%。另有乙丙两组。加权平均数为 ____。",
  ])("不给复杂或残缺题目推断数值结论 %s", title => {
    expect(checkSubjectData(item("99",title))?.discrepancy).toBeUndefined();
  });
});
