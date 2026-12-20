import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { measureTransfer } from "./variety-transfer.mjs";

it("旧版另四卷的 15 对题保留首次漏报，复测按原题号配对，不把缺题补成命中",()=>{
  const initial=readFileSync(new URL("../docs/evidence/eval/variety-transfer-dd28a1b.jsonl",import.meta.url),"utf8")
    .trim().split(/\r?\n/u).map(JSON.parse);
  const {pairs,other}=measureTransfer();
  const keys=rows=>rows.map(r=>[r.subject,r.number,r.marked]);
  expect(keys(pairs)).toEqual(keys(initial));
  expect(pairs).toHaveLength(15);
  expect(pairs.filter(r=>r.marked)).toHaveLength(9);
  expect(initial.filter(r=>r.detected).map(r=>[r.subject,r.number])).toEqual([["math",2],["math",3],["math",5]]);
  expect(pairs.filter(r=>r.detected!==r.marked)).toEqual([]);
  expect(other).toEqual([]);
  expect(pairs.some(r=>r.subject==="physics" && r.number===7)).toBe(false);
});
