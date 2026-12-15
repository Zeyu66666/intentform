import { describe, expect, it } from "vitest";
import { checkSubjectData, publicView, reviewQuizItems, type FormItem } from "./index.ts";

const base = "一物体沿东西方向的直线运动，规定向东为正方向，速度单位 m/s。";
const stages = "它在 $0\\sim 2$ s 内以 $+4$ m/s 的速度匀速运动，在 $2\\sim 3$ s 内以 $-2$ m/s 的速度匀速运动，在 $3\\sim 4$ s 内以 $+1$ m/s 的速度匀速运动。";
const ask = "则前 4 s 内物体的位移为 ____ ，通过的路程为 ____ 。（两空均须写出单位 m，位移必须带正负号，只填数值与单位，不写文字说明）";
const fill = (title:string,answer=["+7 m","11 m"]):FormItem=>({type:"fill",required:true,id:"car",title,answer,score:5});

describe("匀速运动按各段实际方向验算",()=>{
  it("符号决定方向，每段单独计算，不能把速度突变连成斜线",()=>{
    const result = checkSubjectData(fill(base+stages+ask));
    expect(result?.facts.at(-1)).toContain("位移 +7 m，路程 11 m");
    expect(result?.discrepancy).toBeUndefined();
    const wrong = fill(base+stages+ask,["11 m","11 m"]);
    expect(checkSubjectData(wrong)?.facts).toEqual(result?.facts);
    expect(reviewQuizItems([wrong]).get("car")?.[0]).toMatchObject({kind:"calculationConflict",evidence:expect.stringContaining("第 1 空")});
    expect(JSON.stringify(publicView({meta:{version:1,title:"物理",kind:"quiz",totalScore:5,objectives:[]},items:[wrong]}))).not.toContain("+7 m");
  });
  it("题面给出东西方向和停止时刻，反转正方向仅影响位移",()=>{
    const title = base+"物体的运动分三段进行：0～1 s 内以 6 m/s 的速度向东匀速运动；1～3 s 内以 4 m/s 的速度向西匀速运动；3 s 末停止运动。则物体在前 3 s 内的位移为 ____，通过的路程为 ____。";
    expect(checkSubjectData(fill(title))?.facts.at(-1)).toContain("位移 -2 m，路程 14 m");
    const changed = checkSubjectData(fill(title.replace("规定向东","规定向西"),["+200 cm","0.014 km"]));
    expect(changed?.facts.at(-1)).toContain("位移 +2 m，路程 14 m");
    expect(changed?.discrepancy).toBeUndefined();
  });
  it("解析写在公式里的单位和方向，保留分段依据",()=>{
    const title = base+"已知：0~2 s 内物体以 $6\\,\\mathrm{m/s}$ 匀速向东运动；2~3 s 内以 $4\\,\\mathrm{m/s}$ 匀速向西运动；3~4 s 内以 $2\\,\\mathrm{m/s}$ 匀速向东运动。求前 4 s 内物体的位移和路程。第 1 空填位移：____；第 2 空填路程：____。";
    const result = checkSubjectData(fill(title));
    expect(result?.facts.at(-1)).toContain("位移 +10 m，路程 18 m");
    expect(result?.discrepancy).toBeUndefined();
  });
  it.each([
    stages.replace("+4","4"),stages.replace("+4","6/4"),stages.replace("2\\sim 3","1\\sim 3"),
    stages.replace("2\\sim 3","2.5\\sim 3"),stages.replace("m/s","km/h"),stages.replace("匀速","匀加速"),
    stages.replace("m/s 的速度","m/s 的速度向西"),stages.replace("s 内","min 内"),stages+"另一个物体以2m/s匀速运动。",
    stages.replace("3\\sim 4","3\\sim 5"),stages.replace("以 $+4","以 $+4+4"),
  ])("单位、正方向、时间或运动类型不明不验算 · %s",text=>{
    expect(checkSubjectData(fill(base+text+ask))).toBeUndefined();
  });
  it("没有规定正方向或有多个正方向时跳过",()=>{
    for (const prefix of ["一物体沿直线运动。",base+"另规定向西为正方向。"]) {
      expect(checkSubjectData(fill(prefix+stages+ask))).toBeUndefined();
    }
  });
});

describe("只在给出的速度折线段内插值",()=>{
  const graph = "速度—时间图像由两段直线组成，连接 (0 s,4 m/s)、(2 s,12 m/s)、(6 s,-4 m/s)。";
  it.each([[0,4],[1,8],[2,12],[4,4],[5,0],[6,-4]])("t=%s 秒时读取带方向的速度", (t,v)=>{
    const result = checkSubjectData(fill(graph+"则 t = "+t+" s 时物体的速度为 ____。",[String(v)]));
    expect(result?.facts).toContain(t+" s 时速度为 "+v+" m/s");
  });
  it.each(["t=7 s 时的速度","t=4 min 时的速度","t=2+2 s 时物体的速度","4 s 内平均速度","4 s 末物体的速率"])(
    "不在图示时段或所求量不同 · %s",ask=>{
      expect(checkSubjectData(fill(graph+ask))?.facts).toHaveLength(3);
    });
});

it("小数时长、反向与回到起点不引入微小舍入误差",()=>{
  const title = base+"0~0.1s内以+0.2m/s匀速运动；0.1~0.3s内以-0.1m/s匀速运动。则前0.3s内的位移为____，路程为____。";
  const result = checkSubjectData(fill(title,["0 m","4 cm"]));
  expect(result?.facts.at(-1)).toContain("位移 0 m，路程 0.04 m");
  expect(result?.discrepancy).toBeUndefined();
  expect(checkSubjectData(fill(title+"请先取整。"))?.discrepancy).toBeUndefined();
});
