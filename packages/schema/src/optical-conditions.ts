export interface OpticalConditions {
  readonly incidentAngleDeg?: number | undefined;
  readonly refractedAngleDeg?: number | undefined;
  readonly toleranceDeg: number;
  readonly n1?: number | undefined;
  readonly n2?: number | undefined;
  readonly medium1Label?: string | undefined;
  readonly medium2Label?: string | undefined;
  readonly conflict: boolean;
}

const direction = /(空气|玻璃|水|真空)(?:中)?[^，,。;；\n]{0,24}?(?:射入|射向|射到|进入|到|→)(?:折射率(?:为|是|=)[^,。;；\n]{1,24}?的)?(空气|玻璃|水|真空)/gu;

function normalized(input: string): string {
  return input.normalize("NFKC").replace(/\^\{?\\circ\}?/gu,"°")
    .replace(/\\(?:d|t)frac/gu,"\\frac").replace(/\\(?:,|;|!|quad)/gu,"")
    .replace(/[\s$]/gu,"").replace(/n_\{?([12])\}?/gu,"n$1");
}

const indexPattern = /^(?:\\frac\{(\d+)\}\{(\d+)\}|(\d+)\/(\d+)|\\sqrt\{(\d+(?:\.\d+)?)\}|√(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?))(?=$|[，,。;；:、)）\n]|[\u4e00-\u9fa5])/u;

function readIndex(rest: string): { readonly value: number; readonly rest: string } | undefined {
  const match = indexPattern.exec(rest);
  if (!match || /^(?:千米|厘米|毫米|纳米|米|秒|度|千克|克|伏|安培|牛顿|欧姆|焦耳|瓦特)/u.test(rest.slice(match[0].length))) return undefined;
  const [,top,bottom,numerator,denominator,latex,root,decimal] = match;
  const value = decimal ? Number(decimal) : latex || root ? Math.sqrt(Number(latex ?? root))
    : Number(top ?? numerator) / Number(bottom ?? denominator);
  if (!Number.isFinite(value) || value < 1 || value > 2.5) return undefined;
  return {value,rest:rest.slice(match[0].length)};
}

/** 按介质名或 n 的下标落位，避免把“玻璃和空气分别为…”误当成传播顺序。 */
function readIndices(text: string, from?: string, to?: string) {
  const n1 = new Set<number>();
  const n2 = new Set<number>();
  let invalidIndex = false;
  const assign = (side: string | undefined, value: number, fallback: Set<number>): void => {
    if (!side) fallback.add(value);
    else if (side === "1" || side === from) n1.add(value);
    else if (side === "2" || side === to) n2.add(value);
    else invalidIndex = true;
  };
  const pairs = /(?:(空气|玻璃|水|真空)(?:和|、|与|,)(空气|玻璃|水|真空)的?)?折射率分别(?:为|是)?/gu;
  for (const match of text.matchAll(pairs)) {
    const first = readIndex(text.slice(match.index + match[0].length));
    const second = first && /^(?:和|、|与|,)/u.test(first.rest) ? readIndex(first.rest.slice(1)) : undefined;
    if (!first || !second) { invalidIndex = true; continue; }
    assign(match[1],first.value,n1);
    assign(match[2],second.value,n2);
  }
  // 先取完整的值再判断“的玻璃”等后置介质名，不能截取分数或带单位的数字前缀。
  const assignments = /(?:n([12])|(?:(空气|玻璃|水|真空)(?:的|\()?)?折射率)(?:=|为|是|取)/gu;
  for (const match of text.matchAll(assignments)) {
    const rest = text.slice(match.index + match[0].length);
    if (/^(?:多少|几|[?？_＿(]|n[12](?:=|为|是))/u.test(rest) && !match[1]) continue;
    const parsed = readIndex(rest);
    if (!parsed) { invalidIndex = true; continue; }
    const medium = match[1] ?? match[2] ?? /^的(空气|玻璃|水|真空)/u.exec(parsed.rest)?.[1];
    if (medium) assign(medium,parsed.value,n1);
    else invalidIndex = true;
  }
  return {n1,n2,invalidIndex};
}

/** 只取明确的入射条件。折射角、临界角、选项里的角度都不能充当入射角。 */
export function opticalConditions(stem: string, intent = ""): OpticalConditions {
  const text = normalized(stem) + "\n" + normalized(intent);
  const angles = new Set<number>();
  const before = new Set<string>();
  const after = new Set<string>();
  for (const [,a,b] of text.matchAll(direction)) {
    if (a && b) { before.add(a); after.add(b); }
  }
  for (const [,value] of text.matchAll(/(?:入射角(?:i|θ1)?|入射光线?与法线(?:的?夹角|成))(?:为|是|=|:)?(-?\d+(?:\.\d+)?)(?:°|度)/gu)) {
    if (value !== undefined) angles.add(Number(value));
  }
  for (const [,value] of text.matchAll(/(-?\d+(?:\.\d+)?)(?:°|度)(?:的)?(?:入射角|角入射|入射)/gu)) {
    angles.add(Number(value));
  }
  for (const [,value] of text.matchAll(/入射光线?与(?:分)?界面(?:的?夹角|成)(?:为|是|=)?(-?\d+(?:\.\d+)?)(?:°|度)/gu)) {
    angles.add(90 - Number(value));
  }
  const refracted = new Set<number>();
  let toleranceDeg = 0.5;
  for (const [,value] of text.matchAll(/折射角(?:r|θ2)?(?:为|是|=|:|约为)?(-?\d+(?:\.\d+)?)(?:°|度)/gu)) {
    if (value === undefined) continue;
    refracted.add(Number(value));
    // 按题面最精细的小数位取半个末位单位。28.13° 和 28° 的精度不同。
    toleranceDeg = Math.min(toleranceDeg, 0.5 * 10 ** -(value.split(".")[1]?.length ?? 0));
  }
  const [refractedAngleDeg] = refracted;
  const [medium1Label] = before;
  const [medium2Label] = after;
  const {n1,n2,invalidIndex} = readIndices(text,medium1Label,medium2Label);
  const multipleIndex = /(?:折射率|n[12])(?:为|是|取|=)\d+(?:\.\d+)?(?:或|和|与|、|至|~|到)\d/u.test(text);
  const multiple = /(?:入射角|折射角)[^。；,\n]{0,10}?\d+(?:°|度)(?:和|或|与|、|,|至|~|到)\d+(?:\.\d+)?(?:°|度)/u.test(text);
  return {
    incidentAngleDeg:[...angles][0], n1:[...n1][0], n2:[...n2][0], medium1Label, medium2Label,
    refractedAngleDeg, toleranceDeg,
    conflict:invalidIndex || multipleIndex || multiple || [angles,refracted,before,after,n1,n2].some(values => values.size > 1)
      || (refractedAngleDeg !== undefined && (refractedAngleDeg <= 0 || refractedAngleDeg > 90)),
  };
}

/** 学生图只标题目给出的数据。空气和真空按常用近似 1 处理。 */
export function knownOpticalIndices(data: OpticalConditions): boolean {
  const known = (value?: number, medium?: string) => value !== undefined || medium === "空气" || medium === "真空";
  return !data.conflict && known(data.n1,data.medium1Label) && known(data.n2,data.medium2Label);
}

/** 定性光路可以示意方向。精确作图必须有折射角，或足够按折射定律计算的数据。 */
export function missingExactRefraction(stem: string, intent = ""): boolean {
  const text = normalized(stem) + "。" + normalized(intent);
  if (!/(?:折射|光路|透射)/u.test(text) ||
      !/(?:精确|按比例)(?:绘制|作|画|绘)|(?:标注|标明|标出|显示|给出)(?:实际|准确|具体)?折射角(?:的)?(?:度数|大小|数值)?/u.test(text)) return false;
  const given = opticalConditions(stem,intent);
  return given.refractedAngleDeg === undefined && !knownOpticalIndices(given);
}
