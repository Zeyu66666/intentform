import { expect, it } from "vitest";
import { visibleTaskPattern } from "./review-repeats.ts";
import { reviewLocally } from "./review-local.ts";
import { fixedChallengeRevision } from "./review-challenge-actions.ts";

const roots="抛物线 y=2x²-8x+c 与 x 轴在区间 [1,5) 内恰有一个不同交点，求参数 c 的所有取值。";
const flux="单匝磁通量在 t=0、0.2、0.6、1.0 s 时依次为 0、1、3、5 Wb。线圈共 20 匝，求 0.20 s 到 1 s 内平均感应电动势大小。";
const frame="匀强磁场中矩形线框匀速运动，仅有一条边切割磁感线。回路总电阻不变，给出多组速度与功率记录。甲认为阻力大小与速度无关，乙认为来自电磁阻尼。判断哪种解释成立。";

it("固定轴竖移、端点已记录的磁通、单边入场时的功率辨模分别匹配，换题只传固定动作",()=>{
  for(const [a,b,word] of [
    [roots,roots.replace("2x²-8x+c","x^2-2x+p").replace("参数 c","参数 p").replace("[1,5)","(-1,2]"),"固定对称轴"],
    [flux,flux.replace("0.20 s 到 1 s","0.2～0.6 s"),"两个已记录时刻"],
    [frame,frame.replace("一条边","一侧边").replace("电磁阻尼","感应电流发热"),"单边切割"],
  ] as const) {
    const method=visibleTaskPattern(a);
    expect(method).toContain(word);
    expect(visibleTaskPattern(b)).toBe(method);
    const rows=reviewLocally([a,b].map((title,i)=>({number:i+1,
      item:{id:"q0"+(i+1),type:"short",title,maxLength:500,required:true}})));
    const hit=rows[1]!.findings.find(f=>f.kind==="repeat");
    expect(hit?.evidence).toContain(word);
    expect(fixedChallengeRevision(hit!)).toBeTruthy();
    expect(fixedChallengeRevision({...hit!,correction:hit!.correction+"XYZ"})).toBeUndefined();
  }
});

it("改变决定性条件后不笼统合并，排除动轴、插值、仪表误差和多组对照",()=>{
  for(const title of [
    roots.replace("8x","8cx"),roots.replace("[1,5)","[2,6]"),roots.replace("[1,5)","[0,4]"),
    roots.replace("x 轴","线段 AB"),roots.replace("求参数 c","求整数 c"),roots+"再求最大面积。",
    flux.replace("0.20 s","0.1 s"),flux.replace("1 s 内","0.95 s 内"),flux.replace("1 s 内","1 ms 内"),
    flux.replace("0.2、0.6","0.2、0.2"),flux+"求感应电流方向。",flux.replace("平均感应电动势","感应电动势的平均绝对值"),
    frame.replace("一条边","两条边"),frame+"换电阻后又做一组对照。",frame+"考虑总表误差。",
    frame+"电机有未知固定损耗。",frame+"设计补测实验。","如图，"+frame,
  ]) expect(visibleTaskPattern(title),title).toBeUndefined();
});

it("不等式和区间写法等价，题目中列出多个时段时每段都须由记录直接读出",()=>{
  for (const window of ["1<x≤5","1\\leq x\\leq 5","1\\le x<5","1<=x<=5"]) {
    expect(visibleTaskPattern(roots.replace("[1,5)",window))).toBe(visibleTaskPattern(roots));
  }
  const multi=flux+"另从 t=0 s 到 t=0.6 s 内平均感应电动势大小为多少？";
  expect(visibleTaskPattern(multi)).toBe(visibleTaskPattern(flux));
  expect(visibleTaskPattern(multi.replace("t=0.6 s","t=0.5 s"))).toBeUndefined();
  expect(visibleTaskPattern(multi.replace("t=0 s","t=0.1 s"))).toBeUndefined();
  expect(visibleTaskPattern(multi.replace("t=0 s","t=0 ms"))).toBeUndefined();
});

it("区分平面与法线的夹角、磁极靠近和移远，以及磁场和电流的不同设问",()=>{
  const angle="单匝线圈面积为 S，匀强磁场中线圈平面与磁场方向成 60 度角。磁通量为多少？";
  const pole="磁体的 S 极靠近闭合线圈，感应电流产生的磁场方向是？";
  expect(visibleTaskPattern(angle)).toContain("夹角");
  expect(visibleTaskPattern(pole)).toContain("磁极靠近");
  for(const other of [angle.replace("平面","法线"),"仅部分在磁场内。"+angle,
    pole.replace("靠近","先靠近再远离"),pole.replace("产生的磁场","的"),pole+"并求受力。",
    pole.replace("磁场方向","磁场的变化规律"),"如图，"+pole]) {
    expect(visibleTaskPattern(other),other).toBeUndefined();
  }
});
