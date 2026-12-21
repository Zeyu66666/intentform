import { expect, it } from "vitest";
import { formSchema, reviewQuizSchema, rubricPoints, validateForm } from "@intentform/schema";
import { call, createPublishedQuiz, login, seedTeacher, startTestServer } from "../server/src/testing/harness.ts";
import { pairs } from "./variety-finals.mjs";

const numbers=text=>text.match(/\d+(?:\.\d+)?/gu).map(Number);

it("从四道运动题重新取数，以运动方程和能量检验高中方法给出的边界",()=>{
  for(const {group,items:[q]} of pairs) {
    const [apparatus,setup]=q.title.split("\n");
    const [l,b,m,r,mu,g]=numbers(apparatus);
    const [start,force,...other]=numbers(setup);
    // 此处各题都是整毫牛，先精确比较合力是否为零，避免将 0.20×0.20×10 的尾差当作临界偏离。
    const k=(b*l)**2/r,rate=k/m,thrust=Math.round(force*1000),friction=Math.round(mu*m*g*1000);
    const limit=(thrust-friction)/(k*1000);
    expect(friction).toBe(400);
    const speed=t=>limit+(start-limit)*Math.exp(-rate*t);
    const reach=v=>{
      const ratio=(v-limit)/(start-limit);
      return ratio>0 && ratio<1 ? -Math.log(ratio)/rate : Infinity;
    };
    const stop=reach(0);
    expect([k,rate]).toEqual([0.5,2.5]);
    expect(speed(0)).toBeCloseTo(start);
    if(group==="A") {
      expect(other).toEqual([0,1.6,1.6,1.6,0,0.6]);
      const [,center]=other;
      expect(limit).toBe(1.2);
      expect(reach(limit)).toBe(Infinity);
      expect(reach(start)).toBe(Infinity);
      for(let i=0;i<=600;i++) {
        const d=i/1000;
        const first=Number((center-d).toFixed(3)),last=Number((center+d).toFixed(3));
        expect(Number.isFinite(reach(first)+reach(last))).toBe(i<400);
      }
      expect(q.explanation).toContain("d<0.40");
    } else if(group==="B") {
      expect(other).toEqual([0.8,1,1.2]);
      const [time]=numbers(q.title.split("\n").at(-1));
      expect(other.map(v=>reach(v)<=time)).toEqual([true,false,false]);
      expect(other.map(v=>Number.isFinite(reach(v)))).toEqual([true,true,false]);
      expect(speed(time)).toBeCloseTo(0.9056964471);
      expect(q.explanation).toContain("仅第一灯亮");
    } else if(group==="C") {
      expect(limit).toBe(0);
      expect(stop).toBe(Infinity);
      const heat=v=>m*(start*start-v*v)*other[0]/(2*r);
      expect(heat(1)).toBeCloseTo(0.15);
      expect(heat(0)).toBeCloseTo(0.2);
      expect(q.explanation).toContain("0.15\\le H<0.20");
    } else {
      expect(group).toBe("D");
      expect(stop).toBeGreaterThan(8/15);
      expect(stop).toBeLessThan(2);
      const distance=limit*stop+(start-limit)*(1-Math.exp(-rate*stop))/rate;
      const charge=b*l*distance/r;
      expect(charge).toBeCloseTo(0.80-0.40*stop);
      expect(charge).toBeLessThan(other[0]);
      expect(q.explanation).toContain("从未报警");
    }
  }
});

// 对每一组测量约束枚举边界直线的所有交点。各保留点严格递增，斜率下界为正。
function vertices(net,n,error,omit=-1,allowBias=false) {
  const pts=net.flatMap((p,i)=>i===omit?[]:[[(i+1)**n,p]]);
  const edges=pts.flatMap(([x,y])=>[[x,y-error],[x,y+error]]);
  const result=[];
  for(const [x,y] of edges) for(const [u,w] of edges) {
    if (x>=u) continue;
    const k=(w-y)/(u-x),c=y-k*x;
    if (k>0 && (allowBias||c>0) && pts.every(([a,p])=>Math.abs(p-c-k*a)<=error+1e-10))
      result.push({c,k});
  }
  return result;
}

it("四组独立实验的读数逐组还原，分别检验可辨性、最小误差、错项和公共偏差",()=>{
  for(const {group,items:[,q]} of pairs) {
    const [intro,,data]=q.title.split("\n");
    const [b,l,r]=numbers(intro);
    const [speed,power]=data.split("，").map(numbers);
    expect(speed).toEqual([1,2,3,4,5]);
    expect(power).toHaveLength(5);
    const net=power.map((p,i)=>p-(b*l*speed[i])**2/r);
    const feasible=[];
    for(const n of [2,3]) for(let omit=-1;omit<(group==="C"?5:0);omit++) {
      const points=vertices(net,n,1,omit,group==="D");
      if (points.length) feasible.push({n,omit,points});
    }
    expect(feasible).toHaveLength(1);
    const [{n,omit,points}]=feasible;
    expect(n).toBe(group==="A"||group==="C"?3:2);
    expect(omit).toBe(group==="C"?2:-1);
    if(group==="A") {
      for(const exponent of [2,3]) expect(net[0]-(net[4]-net[0])/(5**exponent-1)).toBeGreaterThan(0);
      expect(q.explanation).toContain("相差 2.30 W");
    } else if(group==="B") {
      expect(vertices(net,3,46/31-1e-6)).toHaveLength(0);
      expect(vertices(net,3,46/31).length).toBeGreaterThan(0);
      expect(net.map((p,i)=>691+6*speed[i]**3-31*p)).toEqual([46,-5,-46,-41,46]);
    } else if(group==="C") {
      const possible=points.map(({k,c})=>c+k*3**3+9);
      expect([Math.min(...possible),Math.max(...possible)]).toEqual([45,47]);
      expect(q.explanation).toContain("[45,47]");
    } else {
      expect(Math.min(...points.map(p=>p.c))).toBeCloseTo(23/12);
      expect(Math.max(...points.map(p=>p.c))).toBeCloseTo(49/12);
      expect(q.explanation).toContain("[23/12,49/12]");
    }
  }
});

it.each(pairs)("$group 组可独立发布、交卷、分题评分，不给学生解析或评分点",async({form,items})=>{
  expect(validateForm(form).ok).toBe(true);
  expect(reviewQuizSchema(form).size).toBe(0);
  for(const q of items) expect(rubricPoints(q.explanation)).toEqual([2,2,2,2]);
  const server=await startTestServer();
  try {
    seedTeacher(server.db);
    const cookie=await login(server);
    const {slug,formId,versionId}=await createPublishedQuiz(server,cookie,"quiz",formSchema.parse(form));
    const view=await call(server,"GET","/f/"+slug);
    expect(view.status).toBe(200);
    const student=await call(server,"POST","/api/submissions",{body:{
      slug,formVersionId:versionId,submitToken:view.json.submitToken,answers:{q07:"作答甲",q08:"作答乙"},
    }});
    expect(student.status).toBe(201);
    expect(view.text+student.text).not.toMatch(/"answer"|"explanation"|"reviewPlan"|（2分）|内插|动量定理/u);
    expect(student.json).toMatchObject({score:0,maxScore:16,pendingScore:16});
    const path="/api/forms/"+formId+"/submissions/"+student.json.submissionId+"/grades";
    for(const [itemId,score,pendingScore] of [["q07",8,8],["q08",6,0]]) {
      const graded=await call(server,"POST",path,{cookie,body:{itemId,score}});
      expect(graded.status).toBe(200);
      expect(graded.json.submission).toMatchObject({score:pendingScore ? 8 : 14,pendingScore});
    }
  } finally {
    await server.close();
  }
});
