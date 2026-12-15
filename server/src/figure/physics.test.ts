/**
 * P50 物理新增 7 类确定性 SVG 渲染器单测（P01 / P02 / P04 / P06 / P07 / P08 / P09）。
 *
 * 覆盖：
 * - 7 类模板每类至少 2 种以上不同变体（共 22+ 测例）
 * - `validateGeneratedSvg` 全部通过、白底 `#ffffff`、尺寸 560×340
 * - 零 `NaN` / `Infinity` 检查
 * - 同参数二次渲染逐字节一致（100% 确定性）
 * - `P08` `hideFieldDirection: true` 防泄题红线断言（严禁磁感线方向箭头与小磁针涂黑指向，且输出 warnings）
 * - `P06` 斯涅尔折射与全反射临界边界断言
 */

import { describe, expect, it } from "vitest";

import { protectFigureAnswer, validateFigureSpec } from "@intentform/schema";
import type {
  P01FigureSpec,
  P02FigureSpec,
  P04FigureSpec,
  P06FigureSpec,
  P07FigureSpec,
  P08FigureSpec,
  P09FigureSpec,
} from "@intentform/schema";

import { renderP01 } from "./render-p01.ts";
import { renderP02 } from "./render-p02.ts";
import { renderP04 } from "./render-p04.ts";
import { renderP06 } from "./render-p06.ts";
import { renderP07 } from "./render-p07.ts";
import { renderP08 } from "./render-p08.ts";
import { renderP09 } from "./render-p09.ts";
import { validateGeneratedSvg } from "./sanitize.ts";
import { FIGURE_HEIGHT, FIGURE_WIDTH, type FigureRenderOutput } from "./svg-primitives.ts";

function assertValidPhysicsSvg(output: FigureRenderOutput): void {
  expect(output.width).toBe(FIGURE_WIDTH);
  expect(output.height).toBe(FIGURE_HEIGHT);
  expect(output.svg.startsWith("<svg ")).toBe(true);
  expect(output.svg.endsWith("</svg>")).toBe(true);
  expect(output.svg).toContain(`viewBox="0 0 ${String(FIGURE_WIDTH)} ${String(FIGURE_HEIGHT)}"`);
  expect(output.svg).toContain('<rect width="100%" height="100%" fill="#ffffff"/>');
  expect(output.svg).not.toMatch(/\b(?:NaN|Infinity)\b/u);
  expect(validateGeneratedSvg(output.svg)).toEqual({ ok: true });
}

describe("物理新增 7 类确定性 SVG 渲染器（P01 / P02 / P04 / P06 / P07 / P08 / P09）", () => {
  describe("P01 基础串并联电路", () => {
    it("P01-1 串联电路（电阻 + 灯泡 + 闭合开关 + 电流方向箭头）", () => {
      const spec: P01FigureSpec = {
        templateId: "P01",
        topology: "series",
        components: [
          { kind: "resistor", label: "R1" },
          { kind: "bulb", label: "L1" },
          { kind: "switch", label: "S1", closed: true },
        ],
        sourceLabel: "U = 6V",
        showSwitch: true,
        switchClosed: true,
        showCurrentArrow: true,
      };
      const out = renderP01(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">R1<");
      expect(out.svg).toContain(">L1<");
      expect(out.svg).toContain(">S1<");
      expect(out.svg).toContain(">U = 6V<");
      expect(out.svg).toContain(">I<");
      expect(out.svg).toContain("<polygon");
    });

    it("P01-2 并联电路（3 支路电阻/灯泡/断开开关 + 汇流节点）", () => {
      const spec: P01FigureSpec = {
        templateId: "P01",
        topology: "parallel",
        components: [
          { kind: "resistor", label: "R1" },
          { kind: "bulb", label: "L2" },
          { kind: "switch", label: "S2", closed: false },
        ],
        showSwitch: true,
        switchClosed: false,
      };
      const out = renderP01(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">R1<");
      expect(out.svg).toContain(">L2<");
      expect(out.svg).toContain(">S2<");
      expect(out.svg).toContain(">S<");
      // 汇流节点圆点
      expect(out.svg).toContain('r="3.5"');
    });
  });

  describe("P02 混联与测量电路", () => {
    it("P02-1 伏安法内接（volt_amp_internal）含 A/V 表与滑变器", () => {
      const spec: P02FigureSpec = {
        templateId: "P02",
        variant: "volt_amp_internal",
        resistorLabels: ["Rx"],
        showAmmeter: true,
        showVoltmeter: true,
        showRheostat: true,
        sourceLabel: "E",
      };
      const out = renderP02(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">Rx<");
      expect(out.svg).toContain(">A<");
      expect(out.svg).toContain(">V<");
      expect(out.svg).toContain(">P<");
    });

    it("P02-2 伏安法外接（volt_amp_external）自定义表头标签", () => {
      const spec: P02FigureSpec = {
        templateId: "P02",
        variant: "volt_amp_external",
        resistorLabels: ["R0"],
        meterLabels: { ammeter: "mA", voltmeter: "V1" },
        switchClosed: false,
      };
      const out = renderP02(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">R0<");
      expect(out.svg).toContain(">mA<");
      expect(out.svg).toContain(">V1<");
    });

    it("P02-3 滑动变阻器分压电路（sliding_rheostat）带滑片 P", () => {
      const spec: P02FigureSpec = {
        templateId: "P02",
        variant: "sliding_rheostat",
        resistorLabels: ["Rx", "Rp"],
        showAmmeter: true,
        showVoltmeter: true,
      };
      const out = renderP02(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">Rx<");
      expect(out.svg).toContain(">Rp<");
      expect(out.svg).toContain(">P<");
      expect(out.svg).toContain(">A<");
      expect(out.svg).toContain(">V<");
    });

    it("P02-4 串并联混联（series_parallel，3 电阻）", () => {
      const spec: P02FigureSpec = {
        templateId: "P02",
        variant: "series_parallel",
        resistorLabels: ["R1", "R2", "R3"],
        showAmmeter: true,
        showVoltmeter: true,
        showRheostat: false,
      };
      const out = renderP02(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">R1<");
      expect(out.svg).toContain(">R2<");
      expect(out.svg).toContain(">R3<");
      expect(out.svg).toContain(">A<");
      expect(out.svg).toContain(">V<");
    });
  });

  describe("P04 杠杆与定/动滑轮", () => {
    it("P04-1 倾斜杠杆（含支点 O、力臂虚线与直角记号）", () => {
      const spec: P04FigureSpec = {
        templateId: "P04",
        mechanism: "lever",
        leftArm: 4,
        rightArm: 2,
        leftForceLabel: "F1",
        rightForceLabel: "F2",
        fulcrumLabel: "O",
        tiltDeg: 18,
        showArms: true,
      };
      const out = renderP04(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">O<");
      expect(out.svg).toContain(">F1<");
      expect(out.svg).toContain(">F2<");
      expect(out.svg).toContain("L1 (4)");
      expect(out.svg).toContain("L2 (2)");
      expect(out.svg).toContain('stroke-dasharray="5 4"');
    });

    it("P04-2 定滑轮（含 30° 斜向拉力与重物标签）", () => {
      const spec: P04FigureSpec = {
        templateId: "P04",
        mechanism: "fixed_pulley",
        loadLabel: "G",
        rightForceLabel: "F",
        pullAngleDeg: 30,
      };
      const out = renderP04(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">G<");
      expect(out.svg).toContain(">F<");
      expect(out.svg).toContain("30°");
    });

    it("P04-3 动滑轮（天花板定端 + 挂钩重物 + 上拉绳）", () => {
      const spec: P04FigureSpec = {
        templateId: "P04",
        mechanism: "movable_pulley",
        loadLabel: "mg",
        rightForceLabel: "T",
        pullAngleDeg: 15,
      };
      const out = renderP04(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">mg<");
      expect(out.svg).toContain(">T<");
      expect(out.svg).toContain("15°");
    });
  });

  describe("P06 光的反射与折射", () => {
    it.each([41.8, Math.asin(1/1.5)*180/Math.PI, 41.82])("校验和绘图对临界角两侧作相同判断 %s", angle => {
      const crit = Math.asin(1/1.5)*180/Math.PI;
      const spec = {templateId:"P06",phenomenon:"refraction",incidentAngleDeg:angle,n1:1.5,n2:1} as const;
      expect(validateFigureSpec(spec).ok).toBe(angle <= crit);
      // 仅绘制入射条件时，跨过临界角也不要求教师手动改变已禁用的光学现象选项。
      expect(validateFigureSpec({...spec,incidentOnly:true}).ok).toBe(true);
      expect(renderP06({...spec,incidentOnly:true}).svg).not.toMatch(/θ2=|全反射/u);
      const result = renderP06({...spec,phenomenon:"both"});
      assertValidPhysicsSvg(result);
      if (angle > crit) {
        expect(result.svg).toContain("全反射");
        expect(result.svg).not.toContain("θ2=");
      } else {
        const expected = Math.asin(1.5*Math.sin(angle*Math.PI/180))*180/Math.PI;
        expect(result.svg).toContain(angle === crit ? "θ2=90°" : "θ2="+expected.toFixed(2)+"°");
        expect(result.svg).not.toContain("全反射");
      }
    });
    it("从小角度到掠射，三种角度标注的文字框都避开光线箭头", () => {
      for (const angle of [5,10,20,30,41.8,45,55,60,65,75,85]) {
        const {svg} = renderP06({templateId:"P06",phenomenon:"both",incidentAngleDeg:angle,n1:1,n2:1});
        const labels = [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>(θ[^<]+)<\/text>/gu)];
        const arrows = [...svg.matchAll(/<polygon points="([^"]+)"/gu)];
        expect(labels).toHaveLength(3);
        expect(arrows).toHaveLength(3);
        for (const [,x,y,label] of labels) {
          const textWidth = (label ?? "").replace("&#39;","'").length * 7;
          const left = Number(x) - (label?.startsWith("θ1=") ? textWidth : 0);
          for (const [,points] of arrows) {
            const numbers = (points ?? "").split(/[\s,]+/u).map(Number);
            for (let i=0; i<numbers.length; i+=2) {
              const px = numbers[i]!, py = numbers[i+1]!;
              expect(px < left-3 || px > left+textWidth+3 || Math.abs(py-Number(y)) > 9,
                String(angle)+"° "+String(label)).toBe(true);
            }
          }
        }
      }
    });

    it("折射率保留常用精确值，临界角附近不把不同角度都写成 41.81°", () => {
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:41.8104,n1:1.5,n2:1} as const;
      const result = renderP06(spec);
      expect(result.svg).toContain("θ1=41.8104°");
      expect(result.warnings.join("")).not.toContain("41.81° > 临界角 41.81°");
      const precise = renderP06({...spec,n1:4/3,n2:Math.SQRT2});
      expect(precise.svg).toContain("n1=4/3");
      expect(precise.svg).toContain("n2=√2");
      expect(renderP06({...spec,n1:1.333}).svg).toContain("n1=1.333");
    });

    it("隐藏折射率时不能通过介质标签或临界角给出答案", () => {
      const result = renderP06({templateId:"P06",phenomenon:"both",incidentAngleDeg:60,n1:1.5,n2:1,
        medium1Label:"玻璃 (n=1.5)",medium2Label:"光疏介质",hideIndices:true});
      const labels = [...result.svg.matchAll(/<text [^>]*>([^<]+)<\/text>/gu)].map(m=>m[1]).join("");
      expect(labels).not.toMatch(/1\.5|光疏|光密|θc|41\.81/u);
      expect(labels).toContain("玻璃");
    });

    it("介质名称用中文显示，保留未知介质的自定义符号", () => {
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:45,n1:1,n2:1.5} as const;
      const svg = renderP06({...spec,medium1Label:"air",medium2Label:"glass"}).svg;
      expect(svg).toContain("空气 (n1=1)");
      expect(svg).toContain("玻璃 (n2=1.5)");
      expect(renderP06({...spec,medium1Label:"A",medium2Label:"B"}).svg).toContain("B (n2=1.5)");
    });
    it.each(["判断是否发生全反射。", "求折射角。", "请画出反射光线和折射光线。",
      "求临界角。", "折射角是多少？", "光会不会射入空气？"])("学生需要推断出射情况时图上只给入射条件 %s", task => {
      const stem = "从玻璃射向空气，入射角 60°。" + task;
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:60,n1:1.5,n2:1,
        medium1Label:"玻璃",medium2Label:"空气",showAngles:true} as const;
      const protectedFigure = protectFigureAnswer(stem,spec);
      expect(protectedFigure).toMatchObject({legend:[],annotations:[],spec:{incidentOnly:true}});
      if (protectedFigure?.spec.templateId !== "P06") throw new Error("缺少受保护的入射图");
      const safe = renderP06(protectedFigure.spec);
      expect(safe.svg).toContain("θ1=60°");
      expect(safe.svg + protectedFigure.alt).not.toMatch(/全反射|临界角|θ2=|θ1&#39;/u);
      expect(safe.warnings).toHaveLength(0);
      expect(protectFigureAnswer(stem,protectedFigure.spec)).toEqual(protectedFigure);
    });
    it.each([
      "求折射角。","能发生全反射吗？","折射角为 （　）。","能否发生全反射？","写出折射角的大小。",
      "此时会发生什么光学现象？","若有折射光线，请画出它的方向。","请补全光路图。",
    ])("未给介质折射率时不把参考值或暗示结果的阴影带到图上 %s", task => {
      const stem = "光从玻璃射入空气，入射角为 41.8°。" + task;
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:41.8,n1:1.5,n2:1,
        medium1Label:"玻璃",medium2Label:"空气",showAngles:true} as const;
      const figure = protectFigureAnswer(stem,spec);
      if (figure?.spec.templateId !== "P06") throw new Error("缺少入射图");
      const {svg} = renderP06(figure.spec);
      expect(svg).toContain("θ1=41.8°");
      expect(svg).toContain("玻璃");
      expect(svg).not.toMatch(/n[12]=|1\.5<|fill="url\(#p06-dense|全反射|临界角|θ2=|θ1&#39;/u);
      expect((svg.match(/<polygon/gu) ?? [])).toHaveLength(1);
    });

    it.each(["光从玻璃射向空气，玻璃的折射率为 1.5", "光从玻璃射向空气，n₁=1.5，n₂=1"])(
      "题干已经给出的折射率在入射图中照常展示 %s", stem => {
        const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:41.8,n1:1.5,n2:1} as const;
        const figure = protectFigureAnswer(stem+"，入射角为 41.8°。求折射角。",spec);
        if (figure?.spec.templateId !== "P06") throw new Error("缺少入射图");
        expect(renderP06(figure.spec).svg).toContain("n1=1.5");
      },
    );

    it.each(["从空气射向玻璃","由空气进入水中"])("只给介质时标出方向示意，保留入射角和法线 · %s", direction => {
      const stem = "光"+direction+"，入射角 45°，画出反射与折射光路。";
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:45,n1:1,n2:1.5,
        medium1Label:"空气",medium2Label:direction.includes("水")?"水":"玻璃"} as const;
      const safe = protectFigureAnswer(stem,spec);
      if (safe?.spec.templateId !== "P06") throw new Error("应区分示意光路和按给定数值计算的光路");
      expect(safe).toMatchObject({legend:[],annotations:[],spec:{hideIndices:true,schematicRefraction:true}});
      const out = renderP06(safe.spec);
      expect(out.svg).toContain("θ1=45°");
      expect(out.svg).toContain("折射方向示意");
      expect((out.svg.match(/<polygon/gu) ?? [])).toHaveLength(3);
      expect(out.svg + safe.alt).not.toMatch(/θ2=|n[12]=|全反射|临界角|1\.5<|fill="url\(#p06-dense/u);
      expect(protectFigureAnswer(stem,safe.spec)).toEqual(safe);
    });

    it("玻璃折射率未知时不能凭经验在图上断言全反射", () => {
      const stem = "光从玻璃射向空气，入射角为 42°，画出光路图。";
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:42,n1:1.5,n2:1} as const;
      const safe = protectFigureAnswer(stem,spec);
      if (safe?.spec.templateId !== "P06") throw new Error("不能推断全反射");
      const out = renderP06(safe.spec);
      expect((out.svg.match(/<polygon/gu) ?? [])).toHaveLength(1);
      expect(out.svg+out.warnings.join("")).not.toMatch(/全反射|临界角|θ2=|n[12]=/u);
    });

    it("给出两个角可以标折射角，不能额外写出由此得到的折射率", () => {
      const stem = "光从空气进入玻璃，入射角 45°，折射角 30°，画出光路。";
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:45,n1:1,n2:Math.SQRT2} as const;
      const figure = protectFigureAnswer(stem,spec);
      if (figure?.spec.templateId !== "P06") throw new Error("应隐藏未给出的折射率");
      const out = renderP06(figure.spec);
      expect(out.svg).toContain("θ2=30°");
      expect(out.svg).not.toMatch(/n[12]=|折射方向示意/u);
    });

    it("求折射率时保留给定光路，隐藏结果数字和暗示光密介质的阴影", () => {
      const spec = {templateId:"P06",phenomenon:"both",incidentAngleDeg:30,n1:1.5,n2:1} as const;
      const safe = protectFigureAnswer("如图，光从介质 A 射入空气，请计算介质 A 的折射率。",spec);
      if (safe?.spec.templateId !== "P06") throw new Error("没有保护折射率");
      const output = renderP06(safe.spec);
      expect(output.svg).not.toMatch(/n1=|n2=|fill="url\(#p06-dense/u);
      expect(output.svg).toContain("θ2=");
      expect(protectFigureAnswer("画出光线从玻璃进入空气的完整反射与折射光路图。",spec)).toBeUndefined();
    });

    it.each(["凸透镜成什么像？","判断是实像还是虚像。","像距是多少？"])("透镜题不直接画出待求的像 %s", stem => {
      const spec = {templateId:"P05",lensType:"convex",focalLength:3,objectDistance:9,objectHeight:1} as const;
      expect(protectFigureAnswer(stem,spec)).toMatchObject({spec:{showImage:false,showRays:false},annotations:[]});
    });

    it("P06-1 空气入玻璃反射+折射（both，验证斯涅尔折射角）", () => {
      const spec: P06FigureSpec = {
        templateId: "P06",
        phenomenon: "both",
        incidentAngleDeg: 45,
        n1: 1,
        n2: 1.5,
        medium1Label: "空气",
        medium2Label: "玻璃",
        showNormal: true,
        showAngles: true,
      };
      const out = renderP06(spec);
      assertValidPhysicsSvg(out);
      expect(out.warnings).toHaveLength(0);
      expect(out.svg).toContain("空气 (n1=1)");
      expect(out.svg).toContain("玻璃 (n2=1.5)");
      expect(out.svg).toContain("θ1=45°");
      expect(out.svg).toContain("θ1&#39;=45°");
      // arcsin(sin(45°)/1.5) ≈ 28.13°
      expect(out.svg).toContain("θ2=28.13°");
    });

    it("P06-2 光密入光疏发生全反射边界（输出临界角警告并用虚线提示无折射出射）", () => {
      const spec: P06FigureSpec = {
        templateId: "P06",
        phenomenon: "both",
        incidentAngleDeg: 60,
        n1: 1.5,
        n2: 1,
        medium1Label: "玻璃",
        medium2Label: "空气",
      };
      const out = renderP06(spec);
      assertValidPhysicsSvg(out);
      expect(out.warnings.length).toBeGreaterThan(0);
      expect(out.warnings.some((w) => w.includes("全反射"))).toBe(true);
      expect(out.svg).toContain("全反射（无折射出射");
      expect(out.svg).not.toContain("θ2=");
    });

    it("P06-3 纯反射模式（reflection）", () => {
      const spec: P06FigureSpec = {
        templateId: "P06",
        phenomenon: "reflection",
        incidentAngleDeg: 35,
        n1: 1,
        n2: 1.33,
      };
      const out = renderP06(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain("θ1=35°");
      expect(out.svg).toContain("θ1&#39;=35°");
      expect(out.svg).not.toContain("θ2=");
    });
  });

  describe("P07 运动图像（x-t / v-t）", () => {
    it("P07-1 v-t 图像含位移面积填充、正负穿越与分段标注", () => {
      const spec: P07FigureSpec = {
        templateId: "P07",
        graphType: "v-t",
        timeUnit: "s",
        valueUnit: "m/s",
        points: [
          [0, 0],
          [2, 6],
          [5, 6],
          [8, -3],
        ],
        seriesLabel: "甲车",
        showArea: true,
        annotateSegments: true,
      };
      const out = renderP07(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain("t/s");
      expect(out.svg).toContain("v/(m/s)");
      expect(out.svg).toContain("url(#p07-area-hatch)");
      expect(out.svg).toContain(">匀加速<");
      expect(out.svg).toContain(">匀速<");
      expect(out.svg).toContain(">甲车<");
    });

    it("按折点优先标出非整刻度时间和速度，并投影到两轴", () => {
      const out = renderP07({ templateId: "P07", graphType: "v-t", points: [[0, 3.25], [3.5, 6.75], [8, -1]] });
      expect(out.svg).toContain(">3.5<");
      expect(out.svg).toContain(">6.75<");
      expect(out.svg).toContain(">3.25<");
      expect(out.svg.match(/stroke-dasharray="4 4"/gu)).toHaveLength(4);
    });

    it("P07-2 x-t 分段折线图像", () => {
      const spec: P07FigureSpec = {
        templateId: "P07",
        graphType: "x-t",
        timeUnit: "min",
        valueUnit: "km",
        points: [
          [0, 0],
          [10, 4],
          [20, 4],
          [30, 1],
        ],
        annotateSegments: true,
      };
      const out = renderP07(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain("t/min");
      expect(out.svg).toContain("x/(km)");
      expect(out.svg).toContain(">正向匀速<");
      expect(out.svg).toContain(">静止<");
      expect(out.svg).toContain(">反向匀速<");
    });
  });

  describe("P08 磁场方向（含防泄题红线校验）", () => {
    it("P08-1 条形磁铁正常模式（含磁感线方向箭头与涂黑小磁针）", () => {
      const spec: P08FigureSpec = {
        templateId: "P08",
        source: "bar_magnet",
        orientation: "horizontal",
        polarity: "NS",
        showCompass: true,
        showFieldLines: true,
        hideFieldDirection: false,
      };
      const out = renderP08(spec);
      assertValidPhysicsSvg(out);
      expect(out.warnings).toHaveLength(0);
      expect(out.svg).toContain(">N<");
      expect(out.svg).toContain(">S<");
      expect(out.svg).toContain("<polygon");
    });

    it("P08-2 防泄题红线：条形磁铁 hideFieldDirection=true 严禁出现方向箭头与小磁针涂黑", () => {
      const spec: P08FigureSpec = {
        templateId: "P08",
        source: "bar_magnet",
        orientation: "vertical",
        polarity: "SN",
        showCompass: true,
        showFieldLines: true,
        hideFieldDirection: true,
      };
      const out = renderP08(spec);
      assertValidPhysicsSvg(out);
      // 严禁出现任何磁感线方向箭头或涂黑小磁针多边形
      expect(out.svg).not.toContain("<polygon");
      expect(out.warnings.some((w) => w.includes("防泄题") || w.includes("hideFieldDirection"))).toBe(true);
    });

    it("P08-3 通电直导线（入纸 ⊗ 与上行电流），校验 hideFieldDirection=true 无方向箭头", () => {
      const intoVisible = renderP08({
        templateId: "P08",
        source: "straight_wire",
        currentDir: "into",
        showCompass: true,
        hideFieldDirection: false,
      });
      assertValidPhysicsSvg(intoVisible);
      expect(intoVisible.svg).toContain("I ⊗");
      expect(intoVisible.svg).toContain("<polygon");

      const upHidden = renderP08({
        templateId: "P08",
        source: "straight_wire",
        currentDir: "up",
        showCompass: true,
        hideFieldDirection: true,
      });
      assertValidPhysicsSvg(upHidden);
      expect(upHidden.svg).not.toContain("<polygon");
      expect(upHidden.warnings.some((w) => w.includes("hideFieldDirection"))).toBe(true);
    });

    it("P08-4 螺线管（正常模式显示 N/S 与方向箭头；防泄题模式隐藏方向与极性）", () => {
      const visible = renderP08({
        templateId: "P08",
        source: "solenoid",
        polarity: "NS",
        showCompass: true,
        hideFieldDirection: false,
      });
      assertValidPhysicsSvg(visible);
      expect(visible.svg).toContain(">N<");
      expect(visible.svg).toContain(">S<");
      expect(visible.svg).toContain("<polygon");

      const hidden = renderP08({
        templateId: "P08",
        source: "solenoid",
        polarity: "NS",
        showCompass: true,
        hideFieldDirection: true,
      });
      assertValidPhysicsSvg(hidden);
      expect(hidden.svg).not.toContain("<polygon");
      expect(hidden.svg).not.toContain(">N<");
      expect(hidden.svg).not.toContain(">S<");
      expect(hidden.warnings.some((w) => w.includes("hideFieldDirection"))).toBe(true);
    });
  });

  describe("P09 液体压强与浮力", () => {
    it("P09-1 漂浮物块 + 重力/浮力箭头 + 深度刻度 h1/h2", () => {
      const spec: P09FigureSpec = {
        templateId: "P09",
        liquidLabel: "水",
        liquidLevel: 0.72,
        objectState: "floating",
        objectLabel: "A",
        forces: ["G", "F_buoy"],
        depthMarkers: [
          { label: "h1", depthRatio: 0.35 },
          { label: "h2", depthRatio: 0.8 },
        ],
      };
      const out = renderP09(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">水<");
      expect(out.svg).toContain(">A<");
      expect(out.svg).toContain(">G<");
      expect(out.svg).toContain(">F浮<");
      expect(out.svg).toContain(">h1<");
      expect(out.svg).toContain(">h2<");
    });

    it("P09-2 沉底物块（sinking，含 G / F_buoy / N 三力）", () => {
      const spec: P09FigureSpec = {
        templateId: "P09",
        liquidLabel: "盐水",
        liquidLevel: 0.65,
        objectState: "sinking",
        objectLabel: "B",
        forces: ["G", "F_buoy", "N"],
      };
      const out = renderP09(spec);
      assertValidPhysicsSvg(out);
      expect(out.svg).toContain(">盐水<");
      expect(out.svg).toContain(">B<");
      expect(out.svg).toContain(">G<");
      expect(out.svg).toContain(">F浮<");
      expect(out.svg).toContain(">N<");
    });

    it("P09-3 悬浮与底部细线系住（suspended & submerged_tethered，含拉力 T）", () => {
      const suspended = renderP09({
        templateId: "P09",
        liquidLevel: 0.7,
        objectState: "suspended",
        objectLabel: "C",
        forces: ["G", "F_buoy"],
      });
      assertValidPhysicsSvg(suspended);
      expect(suspended.svg).toContain(">C<");

      const tethered = renderP09({
        templateId: "P09",
        liquidLabel: "酒精",
        liquidLevel: 0.8,
        objectState: "submerged_tethered",
        objectLabel: "D",
        forces: ["G", "F_buoy", "T"],
      });
      assertValidPhysicsSvg(tethered);
      expect(tethered.svg).toContain(">酒精<");
      expect(tethered.svg).toContain(">D<");
      expect(tethered.svg).toContain(">T<");
    });
  });

  describe("跨模板 100% 字节级确定性校验", () => {
    it("全部 7 类物理模板同参数二次渲染逐字节一致", () => {
      const renders: readonly (() => FigureRenderOutput)[] = [
        () =>
          renderP01({
            templateId: "P01",
            topology: "series",
            components: [
              { kind: "resistor", label: "R1" },
              { kind: "bulb", label: "L1" },
            ],
            showCurrentArrow: true,
          }),
        () =>
          renderP02({
            templateId: "P02",
            variant: "volt_amp_internal",
            resistorLabels: ["Rx"],
          }),
        () =>
          renderP04({
            templateId: "P04",
            mechanism: "lever",
            leftArm: 3,
            rightArm: 2,
            tiltDeg: 10,
          }),
        () =>
          renderP06({
            templateId: "P06",
            phenomenon: "both",
            incidentAngleDeg: 40,
            n1: 1,
            n2: 1.4,
          }),
        () =>
          renderP07({
            templateId: "P07",
            graphType: "v-t",
            points: [
              [0, 0],
              [4, 8],
              [8, 0],
            ],
            showArea: true,
          }),
        () =>
          renderP08({
            templateId: "P08",
            source: "bar_magnet",
            polarity: "NS",
            showCompass: true,
          }),
        () =>
          renderP09({
            templateId: "P09",
            liquidLevel: 0.7,
            objectState: "floating",
            forces: ["G", "F_buoy"],
          }),
      ];

      for (const invoke of renders) {
        const first = invoke();
        const second = invoke();
        expect(second.svg).toBe(first.svg);
        expect(second.warnings).toEqual(first.warnings);
      }
    });
  });
});
