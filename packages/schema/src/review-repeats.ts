import { stemReferencesFigure } from "./blueprint.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";
import { CHALLENGE_ACTIONS } from "./review-challenge-actions.ts";
import { hasSharedConditions } from "./review-shortcuts.ts";
import { parseQuadratic } from "./plot-data.ts";
import { structuredRevision, structuredTask } from "./review-structured.ts";

// 只比学生题面。题号、排版和常数可以变化，保留正负号、指数、下标和设问。
function plain(title: string): string {
  // NFKC 会把上、下标都压成正文数字，先保留它们与字母的关系。
  return title.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/gu,s=>"^"+s)
    .replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]+/gu,s=>"_"+s).normalize("NFKC")
    .replace(/[$\s]/gu,"").replace(/−/gu,"-")
    .replace(/^第\d+题[、.:]?|^\d+[、.](?!\d)/u,"")
    .replace(/\\(?:mathrm|text)\{([^{}]+)\}/gu,"$1")
    .replace(/\\[,;!]/gu,"").replace(/([_^])\{([+-]?\d+)\}/gu,"$1$2");
}

// 分段保留数字的位置，避免把字面占位符与被替换的常数混为一谈。
// 上下标内的数字参与数学结构。分组未闭合时保守地保留余下部分。
function numericChunks(s:string): string[] {
  const chunks:string[]=[];
  const number=/\d+(?:\.\d+)?/uy;
  let start=0;
  for(let i=0;i<s.length;) {
    const script=s[i]==="^" || s[i]==="_";
    if (script) {
      const open=s[++i];
      if (open==="{" || open==="(") {
        const close=open==="{" ? "}" : ")";
        let depth=1;
        for(i++;i<s.length && depth>0;i++) {
          if (s[i]===open) depth++;
          if (s[i]===close) depth--;
        }
        continue;
      }
      if (open==="+" || open==="-") i++;
    }
    number.lastIndex=i;
    if (!number.test(s)) {
      if (!script) i++;
      continue;
    }
    if (!script) {
      chunks.push(s.slice(start,i));
      start=number.lastIndex;
    }
    i=number.lastIndex;
  }
  return [...chunks,s.slice(start)];
}

/** 仅供服务端即时做带密钥摘要。返回值可能包含题面，不能存入历史或日志。 */
export function comparableStem(title:string): string | undefined {
  if (stemReferencesFigure(title)) return;
  const chunks=numericChunks(plain(title));
  return chunks.join("#").length>=8 ? JSON.stringify(chunks) : undefined;
}

function shape(s: string): string | undefined {
  const chunks=numericChunks(s);
  if (chunks.length<3 || chunks.join("").replace(/[^\p{L}]/gu,"").length<12) return;
  return JSON.stringify(chunks);
}

function netCharge(s: string): boolean {
  return /线圈|线框/u.test(s) && /电阻/u.test(s) && /磁场|磁感应强度/u.test(s) &&
    /净电荷量/u.test(s) && /增(?:大|强|至|加)/u.test(s) && /减(?:小|弱|至|少)/u.test(s) &&
    !/开关|换成|换为|换接|变阻|断开|接通|并联|电容|自感系数|电阻.{0,6}(?:变化|改变|增大|减小)|部分|一半|有效面积|仅有|绝对值之和|不求|不必|无需|不要求|辨析|判断正误/u.test(s);
}

// 只返回封闭词表中的任务名称，不提取原题、数据或答案。同一主题不足以判定考法相近。
export function visibleTaskPattern(title: string) {
  if (stemReferencesFigure(title)) return;
  const s=plain(title);
  const structured=structuredTask(s);
  if (structured) return structured;
  if (/证明|求证|反例|是否充分|参数|解集|反求|另求|分别求|最优|取值范围|借助图|以下材料|依据上|上述材料/u.test(s)) return;
  if (netCharge(s)) return "分段变磁场求净电荷量";
  if (/抛物线|二次函数|顶点式/u.test(s)) {
    if (/顶点式|配方法?/u.test(s) && /首(?:先|次|个)|最先/u.test(s) && /错/u.test(s) &&
        /x\^2/u.test(s) && /[①②③]|(?:[123]\)?[.、:]?)y?=/u.test(s)) return "定位配方的首处错误";
    if (/^(?:已知)?(?:抛物线|二次函数)y=[+-]?(?:\d+(?:\.\d+)?)?\(x[+-]\d+(?:\.\d+)?\)\^2(?:[+-]\d+(?:\.\d+)?)?(?:的图[像象])?的对称轴(?:是|为)?(?:\(\)|_{2,})?[。?]?$/u.test(s))
      return "从顶点式直接读出对称轴";
    if (/(?:下列|以下).{0,4}点中,?在抛物线|图[像象]经过下列哪(?:一|个)点/u.test(s) &&
        !/不在|不经过|错误|同时|平移|顶点|对称轴|交点/u.test(s) && parseQuadratic(title))
      return "代入坐标判断点在抛物线上";
    if (/区间|≤|\\le|\\in/u.test(s) && /(?:水平直线|水平线|与x轴平行)/u.test(s) &&
        /不同交点(?:的)?个数/u.test(s) && !/斜率|平移|旋转|动点|至少|最多/u.test(s))
      return "按区间筛选水平线与抛物线的交点";
    const q=parseQuadratic(title);
    const goal=/最([大小])值(?:为|是)?(?:_{2,})?[。?]?$/u.exec(s);
    if (q && goal && /闭区间|≤x≤|\\leq?x\\leq?/u.test(s) && !/整数|分段|绝对值|之和|之差|平移|比较|若|已知.{0,10}最/u.test(s))
      return (q.a>0)===(goal[1]==="大") ? "比较二次函数两端的值" : "检查顶点能否给出区间最值";
  }
  if (/线圈|圆环|线框/u.test(s) && !/旋转|反转|正误|变阻|开关|两次/u.test(s)) {
    if (/磁铁|磁体/u.test(s) && /靠近|移近/u.test(s) && !/远离|移远|穿过线圈后|先靠近|转动|同时/u.test(s)) {
      if (/推理|分析分.{1,2}步|[一二三四五六\d]步分析/u.test(s) && /错误|首错/u.test(s) &&
          /感应磁场|磁通量/u.test(s)) return "辨析磁体靠近线圈时的推理错误";
      if (/感应电流产生的磁场|感应磁场的?方向/u.test(s) && /[NS]极|南极|北极/u.test(s) &&
          !/错误|电动势|电流的?方向|受力|磁场强弱|磁场大小|大小和方向|磁场的变化|磁通量/u.test(s))
        return "判断磁极靠近时线圈的感应磁场";
    }
    if (/单匝|一匝/u.test(s) && /匀强磁场/u.test(s) && /平面与磁(?:感线|场)方向成/u.test(s) &&
        /面积|正方形线圈边长/u.test(s) && /磁通量(?:大小)?(?:为|是)/u.test(s) &&
        !/变化|部分|覆盖|法线|转动|平移|电动势|感应电流|夹角为多少|求角度/u.test(s))
      return "由线圈平面与磁场的夹角求单匝磁通量";
    if (/增强|增大|减弱|减小/u.test(s) && /感应(?:电流产生的)?磁场(?:的)?方向/u.test(s) &&
        !/错误|电动势|受力|电流方向|磁通量的大小|同时|反向/u.test(s)) return "由外磁场增减判断感应磁场方向";
    if (/单匝|一匝/u.test(s) && /磁通量/u.test(s) && /垂直/u.test(s) && /面积/u.test(s) &&
        !/变化|部分|覆盖|夹角|转动|平移|电动势|感应电流|线圈轴|法线/u.test(s)) return "由垂直磁场和面积求单匝磁通量";
  }
  return;
}

/** 每个题目至多一条重复提示。先按实际题号排序，以免分批到达顺序反转引用。 */
export function reviewRepeats(tasks: readonly ReviewTask[]): ReadonlyMap<number, ReviewFinding> {
  const results=new Map<number,ReviewFinding>();
  const patterns=new Map<string,{readonly number:number; readonly text:string}>();
  const routes=new Map<string,{readonly number:number; readonly text:string}>();
  for(const task of [...tasks].sort((a,b)=>a.number-b.number)) {
    const {number,item}=task;
    if (task.hasFigure || item.image || hasSharedConditions(task) || stemReferencesFigure(item.title)) continue;
    const text=plain(item.title);
    const current={number,text};
    const route=visibleTaskPattern(item.title);
    if (route) {
      const before=routes.get(route);
      if (!before) routes.set(route,current);
      else if (before.text!==text && route==="分段变磁场求净电荷量") results.set(number,{
        kind:"repeat",evidence:"与第 "+before.number+" 题都要在磁场增减的线圈中求净电荷量。若回路电阻恒定，两题都可从首末磁通量之差入手",
        correction:CHALLENGE_ACTIONS.charge,
      });
      else if (before.text!==text) results.set(number,{
        kind:"repeat",evidence:"与第 "+before.number+" 题的设问相近，都要"+route,
        correction:structuredRevision(route) ?? "若要形成递进，可让一题保留直接判断，另一题改做逆向推断或检验适用条件",
      });
    }
    const key=shape(text);
    if (!key) continue;
    const earlier=patterns.get(key);
    if (!earlier) patterns.set(key,current);
    else if (earlier.text!==text && !results.has(number)) results.set(number,{
      kind:"repeat",evidence:"与第 "+earlier.number+" 题去掉数值后题干相同，请核对是否有意安排同类练习",
      correction:"保留考点，可改变已知量和所求量的关系，或改为辨别错误依据",
    });
  }
  return results;
}
