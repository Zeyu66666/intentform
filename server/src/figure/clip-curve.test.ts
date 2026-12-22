import { expect, it } from "vitest";
import { buildClippedPolylines } from "./clip-curve.ts";

it("跨越两侧边界时裁剪，连续线段共用端点", () => {
  const line = [{ x: -1, y: -1 }, { x: 1, y: 1 }, { x: 3, y: 3 }];
  expect(buildClippedPolylines(line, 0, 2, 0, 2)).toEqual([
    [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }],
  ]);
});

it("间断点两边不能跨段连线，视口外的水平线不绘制", () => {
  const left = [{x: 0, y: 0}, {x: 1, y: 1}];
  const right = [{x: 2, y: 0}, {x: 3, y: 1}];
  for (const invalid of [{x: NaN, y: 1}, {x: 2, y: Infinity}]) {
    expect(buildClippedPolylines([...left, invalid, ...right], 0, 3, 0, 1)).toEqual([left, right]);
  }
  expect(buildClippedPolylines(left, -1, 2, 2, 3)).toEqual([]);
});
