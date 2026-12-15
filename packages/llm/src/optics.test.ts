import { describe, expect, it } from "vitest";
import { plotMismatch, protectFigureAnswer } from "@intentform/schema";
import { resolveLlmRuntimeConfig } from "./config.ts";
import { generateFigurePlan } from "./figure.ts";

const config = resolveLlmRuntimeConfig("mock", {}, {});
const draw = (stem:string, intent?: string) => generateFigurePlan({
  config, input:{stem, ...(intent && {intent}), options:["入射角 15°，从玻璃射向空气"]},
});

describe("光路图与题干一致", () => {
  it.each([
    ["光从玻璃射向空气，入射角为 41.8°，画出折射光线。",41.8,1.5,1,"refraction"],
    ["光从玻璃射入空气，入射角为 60°，画出光路图。",60,1.5,1,"both"],
    ["入射角为 35 度，由水斜射入玻璃，画出反射与折射。",35,1.33,1.5,"both"],
    ["画出光的折射，光从空气以 45° 入射角斜射入水中。",45,1,1.33,"refraction"],
    ["画出折射光路图，n₁=√2，n₂=4/3，入射角 25°。",25,Math.SQRT2,4/3,"refraction"],
    ["画出折射光路图，$n_1=\\sqrt{2}$，$n_2=\\frac{3}{2}$，入射角 25°。",25,Math.SQRT2,1.5,"refraction"],
    ["画出折射光路图，n₁=1.4，n₂=1.65，入射角为 35.25°。",35.25,1.4,1.65,"refraction"],
    ["光从空气射入玻璃，入射光与界面的夹角为30°，画出光的折射。",60,1,1.5,"refraction"],
    ["光从空气射入水中，已知两侧折射率分别为1和1.333，入射角为 $30^\\circ$。",30,1,1.333,"refraction"],
    ["光从水中射向空气，入射角为 30°，画出光的折射。",30,1.33,1,"refraction"],
    ["光从空气进入玻璃，玻璃的折射率为 √3，入射角 30°。",30,1,Math.sqrt(3),"refraction"],
    ["光从水射向空气，水的折射率为 $\\dfrac{4}{3}$，入射角 42°。",42,4/3,1,"refraction"],
    ["光从空气射入折射率为 1.62 的玻璃，入射角为30度。",30,1,1.62,"refraction"],
    ["光从玻璃射向空气，空气和玻璃的折射率分别为 1 和 1.55，入射角 33°。",33,1.55,1,"refraction"],
    ["光从玻璃（折射率为 1.48）射入水中，两侧折射率分别为 1.48 和 4/3，入射角 25°。",25,1.48,4/3,"refraction"],
    ["光由空气射入水，入射光线与法线成 42° 角，画出折射光线。",42,1,1.33,"refraction"],
    ["光从空气射入玻璃，入射角 i=30°，求折射角。",30,1,1.5,"refraction"],
  ] as const)("保留角度和两侧的折射率 %s", async (stem,incidentAngleDeg,n1,n2,phenomenon) => {
    const result = await draw(stem);
    expect(result).toMatchObject({status:"ready",spec:{templateId:"P06",incidentAngleDeg,n1,n2,phenomenon}});
    if (result.status !== "ready" || result.spec.templateId !== "P06") throw new Error("缺少光路图");
    expect(plotMismatch(stem,result.spec)).toBeUndefined();
    expect(plotMismatch(stem,{...result.spec,incidentAngleDeg:12})).toBeDefined();
  });
  it.each([
    ["光从水中射向空气，入射角 88°，画出光的折射。", ""],
    ["从空气射入玻璃，玻璃折射率为 √x，入射角为 40°。", ""],
    ["从空气射入玻璃，n2=1.6 m，入射角为 40°。", ""],
    ["从空气射入玻璃，n2=1.6×10，入射角为 40°。", ""],
    ["从空气射入玻璃，n2=\\sqrt{3}/2，入射角为 40°。", ""],
    ["光从玻璃（折射率为1.4）射入水中，n1=1.6，入射角 25°。", ""],
    ["光从玻璃射入空气，入射角分别为30°和45°，画出折射光。", ""],
    ["光从玻璃射入空气，入射角为30°和45°，画出折射光。", ""],
    ["光从空气进入玻璃，入射角 30°，画出光路图。","改为入射角 60°"],
    ["折射率 n1=1.6，n2=1.2，入射角 20°。","折射率 n1=1.5"],
    ["画出光从空气射入玻璃的折射光线。", ""],
    ["从空气射入玻璃，折射率 n2=a，入射角为 40°。", ""],
    ["入射角 60°，从玻璃射向空气，画出光路。","画出光从空气射入玻璃的折射光路。"],
  ])("条件不完整、矛盾或超限时询问，不能改数或从选项猜 %s", async (stem,intent) => {
    expect(await draw(stem,intent)).toMatchObject({status:"clarify"});
  });
  it.each([
    ["光从空气射入玻璃，入射角 45°，折射角 30°，求玻璃的折射率。",1,Math.SQRT2],
    ["光从玻璃射入空气，入射角 30°，折射角为 60°，该玻璃的折射率是多少？",Math.sqrt(3),1],
    ["已知 n1=1，入射角 45°，折射角 30°，求第二种介质的折射率。",1,Math.SQRT2],
  ] as const)("按题干给出的两个角绘图，不能用经验值覆盖题目 %s",async (stem,n1,n2) => {
    const result = await draw(stem);
    if (result.status !== "ready" || result.spec.templateId !== "P06") throw new Error("缺少入射和折射光路");
    expect(result.spec.n1).toBeCloseTo(n1,9);
    expect(result.spec.n2).toBeCloseTo(n2,9);
    expect(result.spec.hideIndices).toBe(true);
    expect(plotMismatch(stem,result.spec)).toBeUndefined();
    expect(plotMismatch(stem,{...result.spec,n2:1.55})).toBeDefined();
  });

  it.each([
    "光从空气射入玻璃，入射角 45°，求玻璃的折射率。",
    "光从玻璃射入空气，入射角 60°，折射角 25°，已知 n1=1.5，n2=1。",
    "光从玻璃射入空气，入射角 30°，折射角 0°。",
    "光从玻璃射向空气，入射角 30°，折射角 60° 或折射角 45°。",
  ])("条件不足或不能同时满足时先询问 %s",async stem => {
    expect(await draw(stem)).toMatchObject({status:"clarify"});
  });

  it.each(["请标明折射角的度数","精确绘制完整光路图","按比例画出折射光路"])("精确光路缺少折射率时先问老师 %s",async task => {
    const stem = "光从空气射入玻璃，入射角 45°，"+task;
    expect(await draw(stem)).toMatchObject({status:"clarify",question:expect.stringContaining("折射率")});
    expect(await draw(stem,"玻璃折射率为1.5")).toMatchObject({status:"ready",spec:{n2:1.5}});
  });

  it("折射率未给全时清理完整光路的数值标注和说明",async () => {
    const stem = "光从空气射向玻璃，入射角为 45°，画出反射与折射完整光路。";
    expect(await draw(stem)).toMatchObject({status:"ready",alt:expect.stringContaining("示意"),
      legend:[],spec:{phenomenon:"both",hideIndices:true,schematicRefraction:true}});
    const exact = await draw(stem+"已知玻璃折射率为1.5。");
    if (exact.status !== "ready") throw new Error("应能按题干绘制");
    expect(exact.spec).not.toHaveProperty("schematicRefraction");
  });

  it("明确介质名不能颠倒，新旧图可用中文或英文", () => {
    const stem = "光从玻璃射入空气，入射角 42°。";
    const spec = {templateId:"P06",incidentAngleDeg:42,phenomenon:"both",n1:1.5,n2:1} as const;
    expect(plotMismatch(stem,{...spec,medium1Label:"glass",medium2Label:"air"})).toBeUndefined();
    expect(plotMismatch(stem,{...spec,medium1Label:"空气",medium2Label:"玻璃"})).toBeDefined();
    expect(plotMismatch(stem,{...spec,n1:1,n2:1.5})).toBeDefined();
  });

  it("允许题干中的折射角按给出的小数位四舍五入",async () => {
    const stem = "光从空气射入玻璃，n2=1.5，入射角 45°，折射角 28.13°。";
    const result = await draw(stem);
    if (result.status !== "ready") throw new Error("合理的舍入误差");
    expect(plotMismatch(stem,result.spec)).toBeUndefined();
    expect(plotMismatch(stem.replace("28.13","28.15"),result.spec)).toBeDefined();
  });

  it("题干和补充意图各自给出一部分数据时合并使用", async () => {
    const plan = await draw("光从玻璃射向空气，画出光的折射。", "入射角为 23°");
    expect(plan).toMatchObject({status:"ready",spec:{n1:1.5,n2:1,medium1Label:"玻璃",medium2Label:"空气",incidentAngleDeg:23}});
  });
});

describe("教师补充的绘图条件", () => {
  const stem = "光从空气射入玻璃，入射角 45°，请精确绘制折射光路并标明折射角。";
  it.each(["玻璃折射率为1.6","折射角为30°"])("明确的补充数据用于定量光路，重绘保持一致 · %s", async intent=>{
    const result = await draw(stem,intent);
    if (result.status !== "ready" || result.spec.templateId !== "P06") throw Error("缺少定量光路");
    expect(result.spec.schematicRefraction).not.toBe(true);
    expect(result.spec.hideIndices).toBe(true);
    expect(protectFigureAnswer(stem,result.spec)?.spec).toEqual(result.spec);
    expect(protectFigureAnswer(stem,{...result.spec,n2:1.8})?.spec).toMatchObject({schematicRefraction:true});
  });
  it("补充的参数不能覆盖题干中待求的角度或光线", async ()=>{
    const result = await draw("光从空气射入玻璃，入射角45°，求折射角。","玻璃折射率为1.6，标出折射角");
    expect(result).toMatchObject({status:"ready",spec:{incidentOnly:true,hideIndices:true}});
  });
  it("只补充入射角不能把示意图的玻璃折射率当成已知数", async ()=>{
    expect(await draw("光从空气射入玻璃，画出折射光路。","入射角为30°"))
      .toMatchObject({status:"ready",spec:{schematicRefraction:true,hideIndices:true}});
  });
  it.each(["折射角为25°或30°","入射角为45°或60°","玻璃折射率为1.4或1.5","玻璃折射率为1.5厘米"])(
    "多值和不合法单位不能作为精确条件 · %s",async intent=>{
      expect(await draw(stem,intent)).toMatchObject({status:"clarify"});
    });
});
