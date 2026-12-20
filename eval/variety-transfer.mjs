// 逐题对齐已有历史题目。物理 v12 第 7 题缺失，绝不把原第 8 题挪到该位置。
import { visibleTaskPattern } from "@intentform/schema";
import { records } from "./review-pilot-records.mjs";

const marked={math:[1,2,3,5,8],physics:[1,2,3,5]};
function methods(paper) {
  return new Map(paper.items.filter(q=>q.type!=="section")
    .map(q=>[paper.numbers.get(q.id),visibleTaskPattern(q.title)]));
}
export function measureTransfer() {
  const papers=records(),pairs=[],other=[];
  for(const [i,subject] of ["math","physics"].entries()) {
    const a=methods(papers[i]), b=methods(papers[i+2]);
    for(const [number,left] of a) {
      if(!b.has(number)) continue;
      const right=b.get(number);
      pairs.push({subject,number,marked:marked[subject].includes(number),detected:!!left&&left===right,
        left:left??null,right:right??null});
      for(const [j,tag] of b) if(j!==number && left && left===tag) other.push({subject,number,j,tag});
    }
  }
  return {pairs,other};
}
if(import.meta.main) console.log(JSON.stringify(measureTransfer(),null,2));
