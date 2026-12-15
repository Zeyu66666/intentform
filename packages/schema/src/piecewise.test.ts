import { expect, it } from "vitest";
import { piecewisePlot, plotMismatch, protectFigureAnswer, samePieces, splitLinearPiece, validateFigureSpec } from "./index.ts";

const stem = "函数 $f(x)=\\begin{cases} 2x+1, & -1\\le x<2 \\\\ -x+3, & 2\\le x\\le 4 \\end{cases}$，值域是（ ）";
const byPoints = "分段函数图象由两条线段组成：当 $0\\le x<2$ 时，图象是连接点 $(0,1)$ 与点 $(2,3)$ 的线段，其中点 $(2,3)$ 处画空心圈；当 $2\\le x\\le 4$ 时，图象是连接点 $(2,1)$ 与点 $(4,3)$ 的线段，其中点 $(2,1)$ 处画实心点。则下列说法正确的是";
it("两份实卷的解析式、区间开闭、连接坐标和重复标点", () => {
  const spec = piecewisePlot(stem);
  expect(spec?.segments).toEqual([
    { k:2,b:1,xStart:-1,xEnd:2,startOpen:false,endOpen:true },
    { k:-1,b:3,xStart:2,xEnd:4,startOpen:false,endOpen:false },
  ]);
  expect(piecewisePlot(byPoints)?.segments).toMatchObject([
    {k:1,b:1,xStart:0,xEnd:2,endOpen:true}, {k:1,b:-1,xStart:2,xEnd:4,startOpen:false},
  ]);
  expect(piecewisePlot("分段函数的图象由两条线段组成：左段为连接 $(-2,0)$ 与 $(0,2)$ 的线段，其中 $(0,2)$ 处为空心圈；右段为连接 $(0,1)$ 与 $(3,4)$ 的线段，其中 $(0,1)$ 处为实心点。")?.segments)
    .toMatchObject([{ k:1,b:2,endOpen:true },{ k:1,b:1,startOpen:false }]);
  expect(piecewisePlot(stem.replace("-1\\le x<2","2>x≥-1").replace("2\\le x\\le 4","x\\in [2,4]"))).toEqual(spec);
});

it.each([
  stem.replace("x<2","x≤2"), stem.replace("2x+1","ax+1"), stem.replace("2x+1","x^2+1"),
  stem.replace("-1\\le x<2","x<2"), byPoints.replace("空心","实心"), byPoints.replace("0\\le x","1\\le x"),
  byPoints.replace("点 $(2,1)$ 处画","点 $(2,9)$ 处画"), "整数范围"+stem,
])("拒绝矛盾、含参、非线性、条件不全或离散情况 %s", text => {
  expect(piecewisePlot(text)).toBeUndefined();
});

it("核对端点、视口和答案保护，允许交换段序", () => {
  const plot = piecewisePlot(stem)!;
  expect(samePieces(plot.segments,[...plot.segments].reverse())).toBe(true);
  expect(plotMismatch(stem,plot)).toBeUndefined();
  expect(plotMismatch(stem,{...plot,xMin:0})).toBeDefined();
  expect(plotMismatch(stem,{...plot,yMax:3})).toBeDefined();
  expect(plotMismatch(stem,{...plot,segments:plot.segments.map(s=>({...s,startOpen:true}))})).toBeDefined();
  expect(protectFigureAnswer(stem,{...plot,highlightPoints:[{x:0,y:1,label:"答案"}]}))
    .toMatchObject({spec:{highlightPoints:[]},legend:[],annotations:[]});
});

it("拆分区间不重复定义中点，原数据不变，保留两端开闭", () => {
  const plot = piecewisePlot(stem)!;
  const split = splitLinearPiece(plot,0)!;
  expect(split.segments).toHaveLength(3);
  expect(plot.segments).toHaveLength(2);
  expect(split.segments[0]).toMatchObject({xEnd:0.5,startOpen:false,endOpen:true});
  expect(split.segments[1]).toMatchObject({xStart:0.5,startOpen:false,endOpen:true});
  expect(validateFigureSpec(split).ok).toBe(true);
  expect(splitLinearPiece(splitLinearPiece(split,0)!,0)).toBeUndefined();
});

it("文字与 cases 的两条半直线同义，视口不是定义域", () => {
  const text = "已知分段函数在 x <= 1 时满足 y = x + 1，在 x > 1 时满足 y = -0.5x + 3，求函数值。";
  const plot = piecewisePlot(text)!;
  expect(plot.segments).toMatchObject([
    { k:1, b:1, extendsLeft:true, xEnd:1, endOpen:false },
    { k:-0.5, b:3, xStart:1, startOpen:true, extendsRight:true },
  ]);
  expect(piecewisePlot("f(x)=\\begin{cases}x+1,&x\\le1\\\\-0.5x+3,&x>1\\end{cases}")).toEqual(plot);
  expect(plotMismatch(text,plot)).toBeUndefined();
  expect(plotMismatch(text,{...plot,xMin:2})).toBeDefined();
  expect(plotMismatch(text.replace("-0.5x","-2x"),plot)).toBeDefined();
  expect(piecewisePlot(text.replace("x > 1","x ≥ 1"))).toBeUndefined();
  expect(piecewisePlot(text.replace("x > 1","x > 2"))).toBeUndefined();
  expect(piecewisePlot(text.replace("x + 1","x + a"))).toBeUndefined();
  expect(validateFigureSpec({...plot,segments:plot.segments.map(s=>({...s,xStart:-6}))}).ok).toBe(false);
});
it("按原直线拆分不改变图文匹配，挖掉中点则应报错", () => {
  const plot = piecewisePlot(stem)!;
  const split = splitLinearPiece(plot,0)!;
  expect(plotMismatch(stem,split)).toBeUndefined();
  expect(plotMismatch(stem,{ ...split, segments:split.segments.map((s,i)=>i===1 ? {...s,startOpen:true} : s) })).toBeDefined();
});

it("没有问号的直接设问也移除标注，独立绘图指令保留手工信息", () => {
  const spec = piecewisePlot(stem)!;
  for (const title of ["求值域。","求零点。","求定义域。","求最小值。"]) {
    expect(protectFigureAnswer(title,spec)).toMatchObject({annotations:[],legend:[]});
  }
  expect(protectFigureAnswer("请画出分段图像并标注区间",spec)).toBeUndefined();
});
