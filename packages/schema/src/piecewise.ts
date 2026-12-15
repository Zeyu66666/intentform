import { LIMITS } from "./constants.ts";
import { m02FigureSpecSchema, validateFigureSpec, type M02FigureSpec } from "./figure.ts";

export type LinearPiece = M02FigureSpec["segments"][number];
type Domain = Pick<LinearPiece, "xStart" | "xEnd" | "startOpen" | "endOpen" | "extendsLeft" | "extendsRight">;

function clean(text: string): string {
  return text.replace(/[$\s]/gu, "").replace(/[−－]/gu, "-").replace(/[＋]/gu, "+")
    .replace(/（/gu, "(").replace(/）/gu, ")").replace(/，/gu, ",")
    .replace(/\\(?:left|right|quad|qquad|,|;|!)/gu, "")
    .replace(/\\(?:leqslant|leq|le)|<=/gu, "≤").replace(/\\(?:lt)/gu, "<")
    .replace(/\\(?:geqslant|geq|ge)|>=/gu, "≥").replace(/\\(?:gt)/gu, ">")
    .replace(/\\(?:d|t)?frac\{(\d+)\}\{(\d+)\}/gu, (_, a: string, b: string) => String(Number(a)/Number(b)));
}

function domain(raw: string): Domain | undefined {
  const s = raw.replace(/^x\\in/u, "");
  const interval = /^([[(])([+-]?\d*\.?\d+),([+-]?\d*\.?\d+)([\])])$/u.exec(s);
  if (interval) return {
    xStart: Number(interval[2]), xEnd: Number(interval[3]), startOpen: interval[1] === "(", endOpen: interval[4] === ")",
  };
  const ascending = /^([+-]?\d*\.?\d+)([<≤])x([<≤])([+-]?\d*\.?\d+)$/u.exec(s);
  if (ascending) return {
    xStart: Number(ascending[1]), xEnd: Number(ascending[4]), startOpen: ascending[2] === "<", endOpen: ascending[3] === "<",
  };
  const descending = /^([+-]?\d*\.?\d+)([>≥])x([>≥])([+-]?\d*\.?\d+)$/u.exec(s);
  return descending ? {
    xStart: Number(descending[4]), xEnd: Number(descending[1]), startOpen: descending[3] === ">", endOpen: descending[2] === ">",
  } : undefined;
}

function parseRow(row: string): LinearPiece | undefined {
  const columns = row.replace(/[,。.;；]+$/u, "").replace(/,?&/gu, ",");
  const divider = columns.indexOf(",");
  if (divider < 1) return undefined;
  const range = domain(columns.slice(divider+1));
  if (!range) return undefined;
  return linearExpression(columns.slice(0, divider), range);
}

function linearExpression(expr: string, range: Domain): LinearPiece | undefined {
  if (/^[+-]?\d*\.?\d+$/u.test(expr)) return { k:0, b:Number(expr), ...range };
  const linear = /^([+-]?(?:\d*\.?\d+)?)x([+-]\d*\.?\d+)?$/u.exec(expr);
  if (!linear) return undefined;
  const coeff = linear[1] ?? "";
  const k = coeff === "-" ? -1 : coeff === "" || coeff === "+" ? 1 : Number(coeff);
  return { k, b:Number(linear[2] ?? 0), ...range };
}

/** 两条半直线，必须明确写出两段的表达式和同一个分界位置。 */
function rays(text: string): LinearPiece[] | undefined {
  if (!/分段|\\begin\{cases\}/u.test(text)) return undefined;
  const cases = /\\begin\{cases\}([\s\S]*?)\\end\{cases\}/u.exec(text)?.[1];
  const parts = cases ? cases.replace(/\\\\$/u, "").split(/\\\\/u) :
    text.split(/[,;；。]/u).filter(p => /(?:当|在)?x[<>≤≥].*时/u.test(p));
  if (parts.length !== 2) return undefined;
  const segments: LinearPiece[] = [];
  for (const part of parts) {
    const match = cases
      ? /^([^,&]+),?&?x([<>≤≥])([+-]?\d*\.?\d+)[.。;；,]?$/u.exec(part)
      : /(?:当|在|^)x([<>≤≥])([+-]?\d*\.?\d+)时(?:满足|有|则|，)?(?:y|f\(x\))=(.+)$/iu.exec(part);
    if (!match) return undefined;
    const op = (cases ? match[2] : match[1]) ?? "";
    const cut = Number(cases ? match[3] : match[2]);
    const expr = (cases ? match[1] : match[3]) ?? "";
    const piece = linearExpression(expr, op === "<" || op === "≤"
      ? { xStart: -LIMITS.plotXMax, xEnd: cut, endOpen: op === "<", extendsLeft: true }
      : { xStart: cut, xEnd: LIMITS.plotXMax, startOpen: op === ">", extendsRight: true });
    if (!piece) return undefined;
    segments.push(piece);
  }
  const [left,right] = segments.sort((a,b) => a.xStart-b.xStart);
  return left?.extendsLeft && right?.extendsRight && left.xEnd === right.xStart ? segments : undefined;
}

/** 只接受明确写出每条线段两端坐标的题面。若坐标与区间开闭冲突则拒绝。 */
function pointPieces(text: string): LinearPiece[] | undefined {
  if (!/线段/u.test(text) || !/分段|图[像象]/u.test(text)) return undefined;
  const pieces: LinearPiece[] = [];
  for (const part of text.split(/[；;。]/u)) {
    const marked = [...part.matchAll(/\(([+-]?\d*\.?\d+),([+-]?\d*\.?\d+)\)(?:处|为|画|是|点|用|标|记|作|表示|的|以){0,5}(空心|实心)/gu)];
    const points = [...part.matchAll(/\(([+-]?\d*\.?\d+),([+-]?\d*\.?\d+)\)/gu)];
    if (!points.length) continue;
    const [a,b] = points;
    if (!a || !b || !/连接|经过|连结|线段/u.test(part)) return undefined;
    const xStart = Number(a[1]), xEnd = Number(b[1]);
    const k = (Number(b[2])-Number(a[2]))/(xEnd-xStart);
    const rangeText = /当([^时，,]+)时/u.exec(part)?.[1];
    const range = rangeText ? domain(rangeText) : undefined;
    if (!(xStart < xEnd) || (rangeText && (!range || range.xStart !== xStart || range.xEnd !== xEnd))) return undefined;
    const piece = { k, b:Number(a[2])-k*xStart, xStart, xEnd, startOpen: !!range?.startOpen, endOpen: !!range?.endOpen };
    if (points.some(p => ![a,b].some(q => q[1] === p[1] && q[2] === p[2]))) return undefined;
    const seen = new Set<string>();
    for (const point of marked) {
      const key = Number(point[1]) === xStart ? "startOpen" : "endOpen";
      const open = point[3] === "空心";
      if ((range || seen.has(key)) && piece[key] !== open) return undefined;
      piece[key] = open;
      seen.add(key);
    }
    if ((part.match(/空心|实心/gu)?.length ?? 0) !== marked.length) return undefined;
    pieces.push(piece);
  }
  return pieces.length >= 2 ? pieces : undefined;
}

export function piecewisePlot(stem: string): M02FigureSpec | undefined {
  const text = clean(stem);
  if (/整数|自然数|正数集|离散|除外|\\neq?|≠/u.test(text)) return undefined;
  const cases = [...text.matchAll(/\\begin\{cases\}([\s\S]*?)\\end\{cases\}/gu)];
  if (cases.length > 1) return undefined;
  const body = cases[0]?.[1];
  const parts = rays(text) ?? (body ? body.replace(/\\\\$/u, "").split(/\\\\/u).map(parseRow) : pointPieces(text));
  if (!parts?.length || parts.some(s => !s)) return undefined;
  const segments = parts.filter((p): p is LinearPiece => p !== undefined).sort((a,b) => a.xStart-b.xStart);
  const low = Math.min(...segments.map(s => s.extendsLeft ? s.xEnd - 4 : s.xStart));
  const high = Math.max(...segments.map(s => s.extendsRight ? s.xStart + 4 : s.xEnd));
  const pad = Math.max(1, (high-low)*0.12);
  const parsed = m02FigureSpecSchema.safeParse({
    templateId:"M02", segments, xMin:Math.max(-LIMITS.plotXMax, Math.floor(low-pad)),
    xMax:Math.min(LIMITS.plotXMax, Math.ceil(high+pad)),
  });
  return parsed.success && validateFigureSpec(parsed.data).ok ? parsed.data : undefined;
}

export function samePieces(a: readonly LinearPiece[], b: readonly LinearPiece[]): boolean {
  const merged = (pieces: readonly LinearPiece[]): LinearPiece[] => {
    const out: LinearPiece[] = [];
    for (const p of [...pieces].sort((x,y) => x.xStart-y.xStart)) {
      const prev = out.at(-1);
      if (prev && prev.xEnd === p.xStart && (!prev.endOpen || !p.startOpen) &&
          p.k === prev.k && p.b === prev.b) {
        out[out.length-1] = { ...prev, xEnd:p.xEnd, endOpen:p.endOpen, extendsRight:p.extendsRight };
      } else out.push(p);
    }
    return out;
  };
  const first = merged(a), sorted = merged(b);
  return first.length === sorted.length && first.every((p,i) => {
    const q = sorted[i];
    return !!q && Math.abs(p.k-q.k)<1e-9 && Math.abs(p.b-q.b)<1e-9 &&
      !!p.extendsLeft === !!q.extendsLeft && !!p.extendsRight === !!q.extendsRight &&
      p.xStart === q.xStart && p.xEnd === q.xEnd && !!p.startOpen === !!q.startOpen && !!p.endOpen === !!q.endOpen;
  });
}

/** 在段内拆分时，两条线段的并集与原段完全一致。 */
export function splitLinearPiece(spec: M02FigureSpec, index: number): M02FigureSpec | undefined {
  const piece = spec.segments[index];
  if (!piece || piece.extendsLeft || piece.extendsRight || spec.segments.length >= LIMITS.linearSegmentsMax) return undefined;
  const mid = (piece.xStart + piece.xEnd) / 2;
  if (!(mid > piece.xStart && mid < piece.xEnd)) return undefined;
  const segments = spec.segments.slice();
  segments.splice(index,1,{ ...piece, xEnd:mid, endOpen:true }, { ...piece, xStart:mid, startOpen:false });
  return { ...spec, segments };
}
