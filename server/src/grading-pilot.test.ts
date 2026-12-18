import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { formItemSchema, onlineReviewRowSchema, type FormItem } from "@intentform/schema";
import { judgeItem } from "./grading.ts";

// 自拟试卷的离线试判。用展示字母转回选项 ID，与提交时的判分器对照。
const data=readFileSync(new URL("../../docs/evidence/eval/quality-20261218.jsonl",import.meta.url),"utf8");
const questions=data.trim().split(/\r?\n/u).flatMap(line=>{
  const entry:{n:number;item?:unknown;review?:unknown}=JSON.parse(line);
  if (!entry.item || !entry.review) return [];
  return [{n:entry.n,item:formItemSchema.parse(entry.item),review:onlineReviewRowSchema.parse(entry.review)}];
});

it("四份试验共 24 道客观题的独立结果能通过实际判分",()=>{
  let checked=0;
  for(const {item,review} of questions) {
    expect(review.itemId).toBe(item.id);
    if(item.type==="short") continue;
    if(item.type!=="single" && item.type!=="fill") throw Error("试验题型发生变化");
    const answers=review.answers;
    if (!answers?.length) throw Error("没有独立作答");
    const response = item.type==="single" ? item.options[answers[0]!.charCodeAt(0)-65]?.id : answers;
    if(response===undefined) throw Error("选项不存在");
    expect(judgeItem(item,response)).toBe(true);
    checked++;
  }
  expect(checked).toBe(24);
  expect(questions).toHaveLength(31);
});

function fill(n:number,number:number):Extract<FormItem,{type:"fill"}>{
  const q=questions.find(q=>q.n===n && q.review.number===number)?.item;
  if(q?.type!=="fill") throw Error("缺少原始填空题");
  return q;
}

it("第 2 份第 6 题题面未写最简比，确实拒绝等值的 2:8",()=>{
  const q=fill(2,6);
  expect(q.title).not.toContain("最简");
  expect(judgeItem(q,["1:4"])).toBe(true);
  expect(judgeItem(q,["2:8"])).toBe(false);
  expect(judgeItem({...q,fillModes:["ratio"]},["2:8"])).toBe(true);
  expect(judgeItem({...q,fillModes:["ratio"]},["2:7"])).toBe(false);
  expect(fill(4,6).title).toContain("最简正整数比");
  expect(judgeItem(fill(4,6),["2:6"])).toBe(false);
});
it("第 2 份第 5 题保留逐空顺序，区分等值和相邻错误数值",()=>{
  const q=fill(2,5);
  expect(judgeItem(q,["30.00","60.0"])).toBe(true);
  expect(judgeItem(q,["60","30"])).toBe(false);
  expect(judgeItem(q,["30","60.1"])).toBe(false);
});
