import { expect, it } from "vitest";
import { fixtures } from "./challenge-v17.mjs";
import { compareVariants, measureRequests } from "./variety-requests.mjs";

it("已存蓝图从 v19 切换到 v21，不改变分批、思考模式与上限",async()=>{
  const [before,after]=await measureRequests();
  expect(before.calls).toEqual([
    {ids:[1,2,3,4,5,6],limit:8192,mode:"disabled"},
    {ids:[7],limit:12288,mode:"low"},
    {ids:[8],limit:12288,mode:"low"},
  ]);
  expect(after.calls).toEqual(before.calls);
  expect([before.planBytes,before.bytes]).toEqual([7385,38498]);
  expect([after.planBytes,after.bytes]).toEqual([7933,38055]);
});

it.each(fixtures)("$subject 四个轮次的 8 个题位逐个轮换，分批不串题",async fixture=>{
  const rows=await compareVariants(fixture);
  expect(rows).toHaveLength(8);
  expect(rows.map(r=>r.distinct)).toEqual(Array(8).fill(4));
});
