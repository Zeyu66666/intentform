import { p06FigureSpecSchema, refractionAngle, type P06FigureSpec } from "./figure.ts";

interface OpticalConditions {
  readonly incidentAngleDeg?: number | undefined;
  readonly n1?: number | undefined;
  readonly n2?: number | undefined;
  readonly medium1Label?: string | undefined;
  readonly medium2Label?: string | undefined;
  readonly conflict: boolean;
}

const indices = new Map([["空气",1],["玻璃",1.5],["水",1.33],["真空",1]]);
const direction = /(空气|玻璃|水|真空)(?:中)?[^，,。;；\n]{0,24}?(?:射入|射向|射到|进入|到|→)(空气|玻璃|水|真空)/gu;

function normalized(input: string): string {
  return input.normalize("NFKC").replace(/\^\{?\\circ\}?/gu,"°")
    .replace(/[\s$]/gu,"").replace(/n_\{?([12])\}?/gu,"n$1");
}

/** 只取明确的入射条件。折射角、临界角、选项里的角度都不能充当入射角。 */
export function opticalConditions(stem: string, intent = ""): OpticalConditions {
  const text = normalized(stem) + "\n" + normalized(intent);
  const angles = new Set<number>();
  const before = new Set<string>();
  const after = new Set<string>();
  const n1 = new Set<number>();
  const n2 = new Set<number>();
  for (const [,a,b] of text.matchAll(direction)) {
    if (a && b) { before.add(a); after.add(b); }
  }
  for (const [,a,b] of text.matchAll(/折射率分别(?:为|是)?(\d+(?:\.\d+)?)(?:和|、|与|,)(\d+(?:\.\d+)?)(?![\d./])/gu)) {
    n1.add(Number(a)); n2.add(Number(b));
  }
  const assigned = [...text.matchAll(/n([12])(?:=|为|是)/gu)];
  let invalidIndex = false;
  for (const match of assigned) {
    const rest = text.slice(match.index + match[0].length);
    const decimal = /^(\d+(?:\.\d+)?)(?![\d./])/u.exec(rest);
    const root = /^(?:√|\\sqrt)\{?(\d+(?:\.\d+)?)\}?(?![\d./])/u.exec(rest);
    const fraction = /^(?:\\frac\{(\d+)\}\{(\d+)\}|(\d+)\/(\d+))(?![\d./])/u.exec(rest);
    const value = decimal ? Number(decimal[1]) : root ? Math.sqrt(Number(root[1])) : fraction
      ? Number(fraction[1] ?? fraction[3]) / Number(fraction[2] ?? fraction[4]) : NaN;
    if (!Number.isFinite(value)) invalidIndex = true;
    else (match[1] === "1" ? n1 : n2).add(value);
  }
  for (const [,value] of text.matchAll(/(?:入射角|入射光线?与法线的?夹角)(?:为|是|=|:)?(-?\d+(?:\.\d+)?)(?:°|度)/gu)) {
    if (value !== undefined) angles.add(Number(value));
  }
  for (const [,value] of text.matchAll(/(-?\d+(?:\.\d+)?)(?:°|度)(?:的)?(?:入射角|角入射|入射)/gu)) {
    angles.add(Number(value));
  }
  for (const [,value] of text.matchAll(/入射光线?与(?:分)?界面的?夹角(?:为|是|=)?(-?\d+(?:\.\d+)?)(?:°|度)/gu)) {
    angles.add(90 - Number(value));
  }
  const [medium1Label] = before;
  const [medium2Label] = after;
  for (const [,name,value] of text.matchAll(/(空气|玻璃|水|真空)的?折射率(?:为|是|=)(\d+(?:\.\d+)?)(?![\d./])/gu)) {
    if (name === medium1Label) n1.add(Number(value));
    if (name === medium2Label) n2.add(Number(value));
  }
  return {
    incidentAngleDeg:[...angles][0], n1:[...n1][0], n2:[...n2][0], medium1Label, medium2Label,
    conflict:invalidIndex || [angles,before,after,n1,n2].some(values => values.size > 1),
  };
}

export function opticalPlot(stem: string, intent?: string): P06FigureSpec | undefined {
  const text = stem + "\n" + (intent ?? "");
  const data = opticalConditions(stem,intent);
  if (data.conflict || data.incidentAngleDeg === undefined) return undefined;
  const { medium1Label, medium2Label, incidentAngleDeg } = data;
  const onlyReflection = /反射/u.test(text) && !/全反射|折射(?!率)/u.test(text);
  const n1 = data.n1 ?? indices.get(medium1Label ?? "") ?? (onlyReflection ? 1 : undefined);
  const n2 = data.n2 ?? indices.get(medium2Label ?? "") ?? (onlyReflection ? 1 : undefined);
  if (n1 === undefined || n2 === undefined) return undefined;
  const total = refractionAngle({incidentAngleDeg,n1,n2}) === undefined;
  const phenomenon = onlyReflection ? "reflection" : total || /反射/u.test(text) ? "both" : "refraction";
  const parsed = p06FigureSpecSchema.safeParse({
    templateId:"P06",incidentAngleDeg,n1,n2,phenomenon,
    ...(medium1Label && {medium1Label}), ...(medium2Label && {medium2Label}),
    showNormal:true,showAngles:true,
  });
  return parsed.success ? parsed.data : undefined;
}
