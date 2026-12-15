/** 题面与教师意图中的明确作图条件都应核对，绝不从选择题的干扰项补值。 */
import {
  asksRefractiveIndex, explicitMotionType, opticalConditions, parseQuadratic, parseMotion, piecewisePlot, plotMismatch, samePieces, samePoints,
  type FigureSpec, type PlotMismatch,
} from "@intentform/schema";

export { motionPlot, MOTION_GRAPH_PATTERN, quadraticPlot } from "@intentform/schema";

export function conflictingPlots(stem: string, intent?: string): boolean {
  if (!intent) return false;
  if (/入射角|折射率|反射|折射/u.test(stem + intent) && opticalConditions(stem,intent).conflict) return true;
  const pieces = piecewisePlot(stem);
  const provided = piecewisePlot(intent);
  if (pieces && provided && !samePieces(pieces.segments, provided.segments)) return true;
  const a = parseQuadratic(stem);
  const b = parseQuadratic(intent);
  if (a && b && (["a", "b", "c"] as const).some(k => Math.abs(a[k]-b[k]) > 1e-8)) return true;
  const t1 = explicitMotionType(stem);
  const t2 = explicitMotionType(intent);
  if (t1 && t2 && t1 !== t2) return true;
  const type = t1 ?? t2;
  if (!type) return false;
  const s = parseMotion(stem, type);
  const t = parseMotion(intent, type);
  return !!s && !!t && (
    Boolean(s.valueUnit && t.valueUnit && s.valueUnit !== t.valueUnit) ||
    Boolean(s.timeUnit && t.timeUnit && s.timeUnit !== t.timeUnit) ||
    (s.points.length > 0 && t.points.length > 0 && !samePoints(s.points, t.points))
  );
}

export function checkRequestedPlot(
  input: { readonly stem: string; readonly intent?: string | undefined },
  spec: Readonly<FigureSpec>,
): PlotMismatch | undefined {
  if (spec.templateId === "P06" && asksRefractiveIndex(input.stem)) {
    const data = opticalConditions(input.stem,input.intent);
    const known = (n?: number, name?: string) => n !== undefined || name === "空气" || name === "真空";
    if (data.refractedAngleDeg === undefined && (!known(data.n1,data.medium1Label) || !known(data.n2,data.medium2Label))) {
      return {code:"E_FIG_DATA_MISMATCH", path:"spec.refraction",
        message:"无法根据题干确定折射光路", repair:"请提供已知的入射角和折射角，或两侧的折射率。不要代入常用值补出未知量。"};
    }
  }
  if (spec.templateId === "P06" && input.intent) {
    // 题干给出传播方向，补充要求可单独指定某种介质的折射率。
    return plotMismatch(input.stem + "。" + input.intent, spec);
  }
  return plotMismatch(input.stem, spec) ??
    (input.intent ? plotMismatch(input.intent, spec) : undefined);
}
