import { expect, it } from "vitest";
import { analyzeMotion, dragMotionPoint, insertMotionPoint, motionViewport, switchMotionType, type P07FigureSpec } from "./index.ts";

const original: P07FigureSpec = {
  templateId: "P07", graphType: "v-t", timeUnit: "s", valueUnit: "m/s",
  points: [[0, 4],[4,12],[10,-6]], showArea: true, seriesLabel: "速度",
};

it("末段反向时，位移与路程应分别累计", () => {
  const result = analyzeMotion(original);
  expect(result).toMatchObject({ displacement: 50, distance: 62, unit: "m", slopeUnit: "m/s²" });
  expect(result?.segments[1]).toMatchObject({ slope: -3, reversal: 8 });
  expect(analyzeMotion({ ...original, timeUnit: "min" })).toBeUndefined();
  expect(analyzeMotion({ ...original, points: [[1,1],[1,2]] })).toBeUndefined();
});

it("切换图像后清理旧单位和标注，用位置变化求位移", () => {
  const x = switchMotionType(original,"x-t");
  expect(x).toMatchObject({ showArea: false, seriesLabel: "x(t)", valueUnit: "m" });
  expect(analyzeMotion(x)).toMatchObject({ displacement: -10, distance: 26, slopeUnit: "m/s" });
  expect(switchMotionType(x,"v-t").valueUnit).toBe("m/s");
  expect(original.showArea).toBe(true);
});

it("插入折点保持斜率，拖拽时不允许时间跨越相邻点", () => {
  const points = insertMotionPoint(original.points, 1);
  expect(points?.[2]).toEqual([7,3]);
  expect(dragMotionPoint(original.points, 1, 15, -10)[1]).toEqual([9.99,-10]);
  expect(dragMotionPoint(original.points, 1, -3, 42)[1]).toEqual([0.01,42]);
  expect(insertMotionPoint([[0,0],[1000,20]],1)).toBeNull();
  expect(original.points).toHaveLength(3);
  const view = motionViewport([[0,0],[1,0]]);
  expect(view.yMin).toBeLessThan(0);
  expect(view.yMax).toBeGreaterThan(0);
});
