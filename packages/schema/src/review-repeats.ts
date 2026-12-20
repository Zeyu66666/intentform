import { stemReferencesFigure } from "./blueprint.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";
import { CHALLENGE_ACTIONS } from "./review-challenge-actions.ts";
import { hasSharedConditions } from "./review-shortcuts.ts";

// 只比学生题面。题号、排版和常数可以变化，保留正负号、指数、下标和设问。
function plain(title: string): string {
  return title.replace(/²/gu,"^2").replace(/³/gu,"^3").normalize("NFKC")
    .replace(/[$\s]/gu,"").replace(/−/gu,"-")
    .replace(/^第\d+题[、.:]?|^\d+[、.](?!\d)/u,"")
    .replace(/\\(?:mathrm|text)\{([^{}]+)\}/gu,"$1")
    .replace(/\\[,;!]/gu,"").replace(/([_^])\{(\d+)\}/gu,"$1$2");
}

function shape(s: string): string | undefined {
  const chunks=s.split(/(?<![\d^_])\d+(?:\.\d+)?/u);
  if (chunks.length<3 || chunks.join("").replace(/[^\p{L}]/gu,"").length<12) return;
  return JSON.stringify(chunks);
}

function netCharge(s: string): boolean {
  return /线圈|线框/u.test(s) && /电阻/u.test(s) && /磁场|磁感应强度/u.test(s) &&
    /净电荷量/u.test(s) && /增(?:大|强|至|加)/u.test(s) && /减(?:小|弱|至|少)/u.test(s) &&
    !/开关|换成|换为|换接|变阻|断开|接通|并联|电容|自感系数|电阻.{0,6}(?:变化|改变|增大|减小)|部分|一半|有效面积|仅有|绝对值之和|不求|不必|无需|不要求|辨析|判断正误/u.test(s);
}

/** 每个题目至多一条重复提示。先按实际题号排序，以免分批到达顺序反转引用。 */
export function reviewRepeats(tasks: readonly ReviewTask[]): ReadonlyMap<number, ReviewFinding> {
  const results=new Map<number,ReviewFinding>();
  const patterns=new Map<string,{readonly number:number; readonly text:string}>();
  let charge: {readonly number:number; readonly text:string} | undefined;
  for(const task of [...tasks].sort((a,b)=>a.number-b.number)) {
    const {number,item}=task;
    if (task.hasFigure || item.image || hasSharedConditions(task) || stemReferencesFigure(item.title)) continue;
    const text=plain(item.title);
    const current={number,text};
    if (netCharge(text)) {
      if (charge && charge.text!==text) results.set(number,{
        kind:"repeat",evidence:"与第 "+charge.number+" 题都要在磁场增减的线圈中求净电荷量。若回路电阻恒定，两题都可从首末磁通量之差入手",
        correction:CHALLENGE_ACTIONS.charge,
      });
      charge ??= current;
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
