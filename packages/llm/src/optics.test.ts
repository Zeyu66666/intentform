import { describe, expect, it } from "vitest";
import { plotMismatch } from "@intentform/schema";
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
  ] as const)("保留角度和两侧的折射率 %s", async (stem,incidentAngleDeg,n1,n2,phenomenon) => {
    const result = await draw(stem);
    expect(result).toMatchObject({status:"ready",spec:{templateId:"P06",incidentAngleDeg,n1,n2,phenomenon}});
    if (result.status !== "ready" || result.spec.templateId !== "P06") throw new Error("缺少光路图");
    expect(plotMismatch(stem,result.spec)).toBeUndefined();
    expect(plotMismatch(stem,{...result.spec,incidentAngleDeg:12})).toBeDefined();
  });
  it.each([
    ["光从水中射向空气，入射角 88°，画出光的折射。", ""],
    ["光从空气进入玻璃，入射角 30°，画出光路图。","改为入射角 60°"],
    ["折射率 n1=1.6，n2=1.2，入射角 20°。","折射率 n1=1.5"],
    ["画出光从空气射入玻璃的折射光线。", ""],
    ["从空气射入玻璃，折射率 n2=a，入射角为 40°。", ""],
    ["入射角 60°，从玻璃射向空气，画出光路。","画出光从空气射入玻璃的折射光路。"],
  ])("条件不完整、矛盾或超限时询问，不能改数或从选项猜 %s", async (stem,intent) => {
    expect(await draw(stem,intent)).toMatchObject({status:"clarify"});
  });
  it("题干和补充意图各自给出一部分数据时合并使用", async () => {
    const plan = await draw("光从玻璃射向空气，画出光的折射。", "入射角为 23°");
    expect(plan).toMatchObject({status:"ready",spec:{n1:1.5,n2:1,medium1Label:"玻璃",medium2Label:"空气",incidentAngleDeg:23}});
  });
});
