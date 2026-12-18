import { parseQuadratic } from "./plot-data.ts";
import type { DerivedPath } from "./review-geometry.ts";

/** 仅处理能辨认出完整设问、量纲和精确结果的直接计算。输入已经过题面字符归一化。 */
export function directCalculation(s:string):DerivedPath|undefined {
  const basic=(answer:number,method:string,solution:string,basis:string):DerivedPath=>
    ({answer,level:"basic",method,solution,basis});
  const text=s.replace(/\\times/gu,"×").replace(/\\div/gu,"÷")
    .replace(/\\(?:underline|boxed)\{(?:\\q?quad)?\}/gu,"____")
    .replace(/[。?]$/u,"");
  const arithmetic=/^(?:求|计算|示例单选题:)?(\d{1,5})([+\-×÷])(\d{1,5})(?:,?(?:计算)?结果(?:是|为)多少|等于几|等于多少|=|的值为)?(?:_{2,}|\(\))?$/u.exec(text);
  if(arithmetic) {
    const a=Number(arithmetic[1]),b=Number(arithmetic[3]),op=arithmetic[2];
    const answer=op==="+"?a+b:op==="-"?a-b:op==="×"?a*b:a/b;
    if(!Number.isSafeInteger(answer)) return;
    return basic(answer,"单步"+op+"运算",a+" "+op+" "+b+" = "+answer+"。","只需完成一次给定运算。");
  }
  const missing=/^(?:在(?:横线|空格)(?:上|内)填入(?:合适|适当|正确)的数[,：:]?)?(\d{1,5})([+\-×÷])_{2,}=(-?\d{1,5})$/u.exec(text);
  if(missing) {
    const a=Number(missing[1]),b=Number(missing[3]),op=missing[2];
    const answer=op==="+"?b-a:op==="-"?a-b:op==="×"?b/a:a/b;
    if(!Number.isSafeInteger(answer) || (op==="÷" && !answer)) return;
    return basic(answer,"通过逆运算求"+op+"式中的未知数","代回原式得到 "+a+" "+op+" ("+answer+") = "+b+"。",
      "只需对一个等式做一次逆运算。");
  }
  const root=/^(?:求|计算)?(?:\\sqrt\{(\d{1,8})\}|√(\d{1,8}))(?:的值|等于多少|=)?(?:为|是)?(?:_{2,}|\(\))?$/u.exec(text);
  if(root){
    const n=Number(root[1]??root[2]),answer=Math.sqrt(n);
    if(!Number.isInteger(answer)) return;
    return basic(answer,"取算术平方根",answer+"² = "+n+"，取非负根 "+answer+"。","直接用算术平方根的定义。");
  }
  const square=/^(?:已知|一个)?正方形的?边长(?:为|是)(\d{1,5})(毫米|厘米|分米|米|千米),?(?:求|则)?(?:它|这个正方形|该正方形)?的?面积(?:是|为|等于)?(?:多少|几|_{2,})平方\2$/u.exec(text);
  if(square){
    const a=Number(square[1]);
    return basic(a*a,"用边长计算正方形面积",a+" × "+a+" = "+(a*a)+" 平方"+square[2]+"。","直接应用正方形的面积公式，长度单位一致。");
  }
  const value=/^(?:已知|设|若|给定)?(?:二次函数|函数)?(f\(x\)=[^,。]+),(?:则|求)?f\((-?\d{1,4})\)(?:的值)?(?:为|是|等于|=)?(?:多少|_{2,}|\(\))?$/u.exec(text);
  if(value){
    const x=Number(value[2]),q=parseQuadratic(value[1]??"");
    if(!q || ![q.a,q.b,q.c].every(v=>Number.isSafeInteger(v) && Math.abs(v)<100000)) return;
    const result=(q.a*x+q.b)*x+q.c;
    if(!Number.isSafeInteger(result)) return;
    return basic(result,"代入自变量求二次函数值","代入 x = "+x+"，得 f("+x+") = "+result+"。","只需将给定的自变量代入解析式。");
  }
}
