// 自拟参数检查四类构造是否可实现。旧题回放不能代替这项检验，也不代表新模型实测。
import { expect, it } from "vitest";
import { buildMessages } from "@intentform/llm";
import { blueprint, request } from "./live-v18.mjs";

const cue=(v,n)=>buildMessages(request.requirement,"generate.v22",blueprint,v)[0].content
  .split("\n").find(line=>line.startsWith("第"+n+"题："));

it("恒力与滑动摩擦不同关系下，初速、渐近值与首次停下须分开",()=>{
  // 水平导轨 m=0.2，B=1，L=0.5，R=0.5，摩擦力 0.4。只研究初速正到首次停下。
  const m=0.2,k=0.5**2/0.5,friction=0.4;
  // 在同向滑动区，速差由 d0 降至 d1 时，冲量介于 k*d1*t 与 k*d0*t 之间。
  // 程序以精确时间作独立对照。学生只需冲量界和反复减半，不用对数解运动方程。
  const bounds=(d0,d1)=>[m*(d0-d1)/(k*d0),m*(d0-d1)/(k*d1)];
  for(const [i,force,start,goal,word] of [
    [0,1,2,1.2,"初速高于"],[1,1,0.4,0.8,"初速低于"],
    [2,0.4,2,0,"恰抵消"],[3,0.2,2,0,"首次静止"],
  ]) {
    expect(cue(i,7)).toContain(word);
    const equilibrium=(force-friction)/k;
    const d0=Math.abs(start-equilibrium),d1=Math.abs(goal-equilibrium);
    if (i===0 || i===2) {
      expect(d1).toBe(0);
      // 对任意起始速差，缩到一半的时间至少 m/(2k)。累计下界无界。
      for(let n=0;n<40;n++){
        const d=d0/2**n;
        expect(bounds(d,d/2)[0]).toBeCloseTo(0.2,12);
        expect(bounds(d0,d/2)[1]).toBeLessThan(Infinity);
      }
    } else {
      expect((start-equilibrium)*(goal-equilibrium)).toBeGreaterThan(0);
      expect(d1).toBeLessThan(d0);
      const [lower,upper]=bounds(d0,d1),exact=m/k*Math.log(d0/d1);
      expect(exact).toBeGreaterThan(lower);
      expect(exact).toBeLessThan(upper);
      expect(upper).toBeCloseTo(i===1 ? 0.4 : 2);
    }
  }
});

// v=1..5，扣除已知电磁制动功率后，余下功率为 c+k*v^n，n 为 2 或 3。
// 对每个斜率要求所有截距区间相交，逐对消去 c，从而独立复核模型可行性。
function interval(values,n,error,omit=-1) {
  let low=0,high=Infinity;
  const rows=values.map((p,i)=>({x:(i+1)**n,p})).filter((_,i)=>i!==omit);
  for(const a of rows) for(const b of rows) {
    if (a.x>=b.x) continue;
    low=Math.max(low,(b.p-a.p-2*error)/(b.x-a.x));
    high=Math.min(high,(b.p-a.p+2*error)/(b.x-a.x));
  }
  if (low>high+1e-10 || high<=0) return;
  return {
    min:Math.max(...rows.map(r=>r.p-error-r.x*high)),
    max:Math.min(...rows.map(r=>r.p+error-r.x*low)),
  };
}

it("同一控制条件下只用五组读数即可辨模，第二模型的最小误差恰能取到",()=>{
  expect(cue(0,8)).toContain("两端读数");
  expect(cue(1,8)).toContain("最小绝对误差");
  const power=[21,24,29,36,45];
  for(const n of [2,3]) {
    const slope=(45-21)/(5**n-1),loss=21-slope;
    expect(loss).toBeGreaterThan(0);
    expect(loss+slope*5**n).toBeCloseTo(45);
  }
  expect(interval(power,2,1).min).toBeGreaterThan(0);
  expect(interval(power,3,1)).toBeUndefined();
  // 第三点比两端连线高 92/31。整体误差至少是该差值的一半，平移直线即达到。
  const bound=46/31;
  expect(interval(power,3,bound-1e-6)).toBeUndefined();
  expect(interval(power,3,bound).min).toBeCloseTo(691/31);
  for(const [i,p] of power.entries())
    expect(Math.abs((691+6*(i+1)**3)/31-p)).toBeLessThanOrEqual(bound+1e-10);
});

it("抄错一项与公共零点偏差各有独立可核查的参数",()=>{
  expect(cue(2,8)).toContain("均值抄错");
  expect(cue(3,8)).toContain("公共零点偏差");
  const possible=[];
  for(const n of [2,3]) for(let omit=-1;omit<5;omit++) {
    const result=interval([21,25,32,36,44],n,1,omit);
    if (result && result.max>0) possible.push([n,omit+1]);
  }
  expect(possible).toEqual([[2,3]]);
  const readings=[4,7,12,19,28];
  expect(interval(readings,3,1)).toBeUndefined();
  const {min,max}=interval(readings,2,1);
  expect(min).toBeCloseTo(23/12);
  expect(max).toBeCloseTo(49/12);
  for(const [c,k] of [[min,13/12],[max,11/12]])
    for(const [i,p] of readings.entries())
      expect(Math.abs(c+k*(i+1)**2-p)).toBeLessThanOrEqual(1+1e-10);
});
