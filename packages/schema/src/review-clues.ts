import { LIMITS } from "./constants.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";

interface Surface {
  readonly text: string;
  readonly options: readonly string[];
  readonly pole?: string | undefined;
  readonly motion?: string | undefined;
}

function plain(text:string):string {
  return text.normalize("NFKC").replace(/[$\s，,。；;：:、]/gu,"").replace(/磁体/gu,"磁铁");
}

function surface({item}:ReviewTask):Surface {
  const text=plain(item.title);
  return {text, options:item.type==="single" ? item.options.map(o=>plain(o.text)) : [],
    pole:/[NS]极(?:朝|向)[上下左右]/iu.exec(text)?.[0]?.toUpperCase().replace("向","朝"),
    motion:/靠近|接近/u.test(text) ? "靠近" : /远离|离开/u.test(text) ? "远离" : undefined};
}

// 在分批前只看学生也能看到的内容。不根据选项对错、教师答案或题目难度分批。
function hintedOptions(a: Surface, b: Surface): readonly number[] {
  if (!a.options.length || a.text===b.text) return [];
  if (a.pole && b.pole && a.pole!==b.pole) return [];
  if (a.motion && b.motion && a.motion!==b.motion) return [];
  const directed = a.pole && a.pole===b.pole && a.motion && a.motion===b.motion &&
    [a,b].every(s=>/线圈/u.test(s.text) && /感应(?:电流(?:产生)?的?)?磁场/u.test(s.text));
  // 长结论须有相同题设片段。相同装置、题型或一个短词不足以判定泄题。
  return a.options.flatMap((option,i)=>{
    if (option.length<4 || !b.text.includes(option)) return [];
    if (directed && b.text.replace(/感应电流(?:产生)?的?磁场/gu,"感应磁场")
      .replace(/感应磁场(?:的)?方向(?:是|为)?/gu,"感应磁场").includes("感应磁场"+option)) return [i];
    if (option.length<8) return [];
    const end=b.text.indexOf(option);
    for(let pos=0;pos+10<=a.text.length;pos+=2) {
      const part=a.text.slice(pos,pos+10);
      if (part.includes("下列") || part.includes("正确") || /[?？]/u.test(part)) continue;
      if (b.text.slice(0,end).includes(part)) return [i];
    }
    return [];
  });
}

interface Link {
  readonly question:ReviewTask;
  readonly clue:ReviewTask;
  readonly option:number;
}

function links(tasks:readonly ReviewTask[]):Link[] {
  const surfaces=tasks.map(surface);
  const found:Link[]=[];
  for(const [i,a] of surfaces.entries()) {
    if (!a.options.length) continue;
    for(const [j,b] of surfaces.entries()) {
      if(i===j) continue;
      const [option,...others]=hintedOptions(a,b);
      if (option!==undefined && !others.length) found.push({question:tasks[i]!,clue:tasks[j]!,option});
    }
  }
  return found;
}

export function reviewPeerNumbers(tasks:readonly ReviewTask[]): ReadonlyMap<number,ReadonlySet<number>> {
  const excluded=new Map<number, Set<number>>();
  for(const {question,clue} of links(tasks)) {
    for (const [a,b] of [[question,clue],[clue,question]] as const) {
      const peers=excluded.get(a.number)??new Set<number>();
      peers.add(b.number);
      excluded.set(a.number,peers);
    }
  }
  return excluded;
}

export function blindReviewBatches(tasks:readonly ReviewTask[]): readonly (readonly ReviewTask[])[] {
  const excluded=reviewPeerNumbers(tasks);
  const batches:ReviewTask[][]=[];
  for(const task of tasks){
    const peers=excluded.get(task.number);
    const batch=batches.find(group=>group.length<LIMITS.reviewBatchSize && !group.some(t=>peers?.has(t.number)));
    if(batch) batch.push(task);
    else batches.push([task]);
  }
  return batches;
}

export function reviewClues(tasks:readonly ReviewTask[]): ReadonlyMap<number,ReviewFinding> {
  const findings=new Map<number,ReviewFinding>();
  for(const {question,clue,option} of links(tasks)) {
    const item=question.item;
    if (item.type!=="single" || !item.answer || item.options[option]?.id!==item.answer) continue;
    const correction="更换其中一题的条件或设问，避免从另一道题直接读出结论";
    if (!findings.has(question.number)) findings.set(question.number,{kind:"bypass",
      evidence:"第 "+clue.number+" 题在相似条件下写出了本题正确选项的内容，可能提示答案",correction});
    if (!findings.has(clue.number)) findings.set(clue.number,{kind:"bypass",
      evidence:"本题题干可能提示第 "+question.number+" 题的答案，请核对是否泄露关键结论",correction});
  }
  return findings;
}
