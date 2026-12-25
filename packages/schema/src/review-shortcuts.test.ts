import { reviewLocally } from "./review-local.ts";
import { expect, it } from "vitest";
import type { DifficultyLevel } from "./constants.ts";
import type { ReviewTask } from "./independent-review.ts";
import { shortcutFindings } from "./review-shortcuts.ts";

const q06 = "已知二次函数 $y=x^2+bx+c$ 的图像与 $x$ 轴有两个交点，这两点间的距离为 $4$，且图像经过点 $(1,-4)$，则 $b+c$ 的值为 ____。";
const q07 = "某店销售一种商品，记录显示：售价为10元/件时，日销量40件；售价为12元/件时，日销量28件。已知日销量与售价满足一次函数关系。该商品每件进价8元，另每天固定支出40元；每日进货量等于当日销量，且不超过40件；为保持客流，日销量不低于25件；售价只能取整数元。请先求日销量 $y$（件）与售价 $x$（元/件）的函数关系式，再求使日利润最大的整数售价及对应日进货量，并证明你的方案最优。";

function task(title: string, difficulty: DifficultyLevel | null = "comprehensive", number = 1): ReviewTask {
  return {
    number,
    item: { id: "shortcut_q", type: "short", required: true, title, maxLength: 2000 },
    ...(difficulty ? { target: { difficulty, action: "求解" } } : {}),
  };
}

it("综合与压轴题中，二次函数过横坐标为 1 的点并问 b+c 时复算代入值", () => {
  for (const level of ["comprehensive", "advanced"] as const) {
    const [row] = reviewLocally([task(q06, level, 17)]);
    expect(row?.level).toBe("basic");
    expect(row?.solution).toContain("b+c = -5");
    expect(row?.findings.filter(f=>f.kind==="bypass")).toHaveLength(1);
    expect(row?.findings.map(f=>f.kind)).toContain("difficulty");
  }
  const changed = "已知二次函数 $y=2x²+bx+c$ 的图像与 $x$ 轴有两个交点，两点间距离为 $3$，且图像经过点 $(1,7)$，则 $b+c$ 的值为 ____。";
  expect(reviewLocally([task(changed, "advanced", 91)])[0]?.solution).toContain("2+b+c = 7，所以 b+c = 5");
});

it("二次函数改问 c、横坐标改变或未给点时不作相同判定", () => {
  for (const title of [q06.replace("b+c$ 的值为","c$ 的值为"),q06.replace("(1,-4)","(0,0)"),q06.replace("经过点","不经过点")]) {
    expect(reviewLocally([task(title)])[0]?.findings.some(f=>f.kind==="bypass")).toBe(false);
  }
});

it("压轴线性销量题复算需求函数、整数候选和各自利润", () => {
  const [finding] = shortcutFindings(task(q07, "advanced", 7));
  expect(finding).toMatchObject({ kind: "bypass" });
  expect(finding?.evidence).toContain("y=-6x+100；整数约束下可行售价仅 3 个：10元（销量40件、利润40元）、11元（销量34件、利润62元）、12元（销量28件、利润72元）");
  expect(finding?.correction).toMatch(/放宽|降为提升/);
});

it("改动销量数据、进价、固定支出与销量下界后按新数值重算", () => {
  const changed = "某店销售一种商品。已知日销量 $y$（件）与售价 $x$（元）满足一次函数关系：售价为4元时，日销量30件；售价为6元时，日销量20件。每件进价3元，每天固定支出15元；每日进货量等于当日销量，且不超过30件；日销量不低于20件；售价只能取整数元。求使日利润最大的整数售价及对应日进货量。";
  const [finding] = shortcutFindings(task(changed, "comprehensive", 48));
  expect(finding).toMatchObject({ kind: "bypass" });
  expect(finding?.evidence).toContain("y=-5x+50；整数约束下可行售价仅 3 个：4元（销量30件、利润15元）、5元（销量25件、利润35元）、6元（销量20件、利润45元）");
  const bounded = q07.replace("该商品每件进价8元", "该商品成本为8元/件")
    .replace("每日进货量等于当日销量，且不超过40件；为保持客流，日销量不低于25件", "售价不低于10元且不高于12元");
  expect(shortcutFindings(task(bounded, "advanced"))[0]?.evidence).toContain("可行售价仅 3 个：10元（销量40件、利润40元）");
});

it("线性销量题放宽候选、非整数、目标不足或条件不可解析时不报捷径", () => {
  expect(shortcutFindings(task(q07.replace("日销量不低于25件", "日销量不低于10件"), "advanced"))).toEqual([]);
  expect(shortcutFindings(task(q07.replace("售价只能取整数元", "").replace("最大的整数售价", "最大的售价"), "advanced"))).toEqual([]);
  expect(shortcutFindings({...task(q07),material:"本节共 2 题，共 16 分。另有运费"})).toEqual([]);
  expect(shortcutFindings(task(q07+"不得枚举。", "advanced"))).toEqual([]);
  expect(shortcutFindings(task(q07, "standard"))).toEqual([]);
  expect(shortcutFindings(task(q07.replace("售价为12元/件时，日销量28件", "售价为12元/件时，日销量为 $t$ 件"), "advanced"))).toEqual([]);
  expect(shortcutFindings(task(q07.replace("每件进价8元", "每件进价 $m$ 元"), "advanced"))).toEqual([]);
});
