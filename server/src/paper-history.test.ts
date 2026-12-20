import { it, expect } from "vitest";
import { signSession, SESSION_COOKIE } from "./auth.ts";
import { createPaperHistory } from "./paper-history.ts";

const secret = "local-test-only";
const cookie = (name:string, exp=100000) => SESSION_COOKIE+"="+signSession(name,exp,secret);
const first = "某店每本进价为 10 元，售价为整数，请求最大日利润。";
const other = "单匝线圈面积为 20 平方厘米，磁场垂直线圈平面，求磁通量。";

it("无效或过期签名无历史，同教师跨主题隔离，超过一小时不再提供上卷信息",()=>{
  let now=20000;
  const history=createPaperHistory(secret,()=>now);
  expect(history(undefined,"测验")).toBeUndefined();
  expect(history("malformed=%zz","测验")).toBeUndefined();
  expect(history(cookie("one")+"bad","测验")).toBeUndefined();
  expect(history(cookie("one",10),"测验")).toBeUndefined();
  const a=history(cookie("one"),"测验")!;
  expect(a.variant).toBe(0);
  expect(a.finish([first])).toEqual([]);
  expect(history(cookie("two"),"测验")?.profile).toEqual([]);
  expect(history(cookie("one"),"另一套")?.profile).toEqual([]);
  const b=history(cookie("one"),"测验")!;
  expect(b.profile).toEqual(["经营整数最优"]);
  expect(b.finish([other,first.replace("10","99")])).toEqual([2]);
  now+=3600001;
  expect(history(cookie("one"),"测验")?.profile).toEqual([]);
});

it("并发请求轮换提示，后发先完成的卷不被旧请求覆盖，未完成请求不存题面",()=>{
  const history=createPaperHistory(secret,()=>20000);
  const next=()=>history(cookie("one"),"测验")!;
  const old=next(), latest=next();
  expect(latest.variant).toBe(old.variant+1);
  latest.finish([other]);
  old.finish([first]);
  expect(next().profile).toEqual(["单匝垂直磁通"]);
  expect(next().finish([other])).toEqual([1]);
  for(let i=0;i<128;i++) history(cookie("one"),String(i));
  expect(next().profile).toEqual([]);
});

it("设问按上卷的实际题号匹配，不保存或回传题面，隔离不同教师、过期和晚到旧卷",()=>{
  let now=20000;
  const history=createPaperHistory(secret,()=>now);
  const next=(name="one")=>history(cookie(name),"测验")!;
  const axis="抛物线 y=2(x-3)^2+1 的对称轴是（　）";
  const titles=["无关题","抛物线 y=−3(x+8)²−4 的对称轴为？"];
  const old=next(),newer=next();
  newer.finish(["原题保密ABC","其他考点",axis]);
  old.finish([axis]);
  const b=next();
  b.finish(titles);
  expect(b.similar?.(titles)).toEqual([{number:2,previous:3,method:"从顶点式直接读出对称轴"}]);
  expect(next("two").similar?.(titles)).toEqual([]);
  expect(next().similar?.([axis])).toMatchObject([{number:1,previous:2}]);
  now+=3600001;
  expect(next().similar?.(titles)).toEqual([]);
});
