/** 分组小计与其子项分开核算，避免将同一评分点的标题、正文重复相加。 */
interface RubricAudit {
  readonly points: readonly number[];
  readonly conflicts: readonly { readonly subtotal: number; readonly children: number }[];
}
interface ScoreMark {
  readonly value: number;
  readonly index: number;
  readonly heading: boolean;
}

function scoreMarks(text: string): ScoreMark[] {
  const marks: ScoreMark[] = [];
  for (const match of text.matchAll(/(\d+(?:\.\d+)?)\s*分(?!钟|之|米|贝|段|类|析|别|子|母|解|布)/gu)) {
    const start = match.index;
    const prefix = text.slice(Math.max(0, start - 16), start).replace(/[\s*]+/gu, "");
    if (/(?:共计?|总分|合计|小计|满分|本题|总计|最多|最高|至多|至少|扣|每[个项步问点]|各|其余|累计|上限)(?:为|给|得|可得|[：:(（]){0,2}$/u.test(prefix)) continue;
    const heading = /[（(]$/u.test(prefix) && /^\s*[）)]\s*\**\s*[:：]/u.test(text.slice(start + match[0].length));
    marks.push({ value: Number(match[1]), index:start, heading });
  }
  return marks;
}

export function auditRubric(explanation: string): RubricAudit {
  const marker = /(?:评分(?:要点|细则|标准|建议|依据)?|给分点|赋分)[】\s*]*[：:]/u.exec(explanation);
  const text = marker ? explanation.slice(marker.index + marker[0].length) : explanation;
  const marks = scoreMarks(text);
  const points: number[] = [];
  const conflicts: RubricAudit["conflicts"][number][] = [];
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i];
    if (!mark) continue;
    points.push(mark.value);
    if (!mark.heading) continue;
    let children = 0;
    let last = mark.index;
    let count = 0;
    for (let j = i + 1; j < marks.length; j++) {
      const child = marks[j];
      if (!child || child.heading || /[。！？]/u.test(text.slice(last,child.index))) break;
      last = child.index;
      children += child.value;
      count++;
    }
    if (count && Math.abs(mark.value - children) > 1e-8) {
      conflicts.push({ subtotal:mark.value, children:Number(children.toFixed(2)) });
    }
    i += count;
  }
  return { points, conflicts };
}

export function rubricPoints(explanation: string): readonly number[] {
  return auditRubric(explanation).points;
}
