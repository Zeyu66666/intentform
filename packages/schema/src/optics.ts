import { asksRefractiveIndex, p06FigureSpecSchema, refractionAngle, type P06FigureSpec } from "./figure.ts";
import { opticalConditions, type OpticalConditions } from "./optical-conditions.ts";

const indices = new Map([["空气",1],["玻璃",1.5],["水",1.33],["真空",1]]);
const mediumNames = new Map([["air","空气"],["water","水"],["glass","玻璃"],["vacuum","真空"]]);

export function opticalDifference(
  data: OpticalConditions, spec: Readonly<P06FigureSpec>,
): "conditions" | "media" | "refraction" | undefined {
  if (data.conflict) return "conditions";
  for (const key of ["incidentAngleDeg","n1","n2"] as const) {
    const value = data[key];
    if (value !== undefined && Math.abs(value - spec[key]) > 1e-8) return "conditions";
  }
  for (const key of ["medium1Label","medium2Label"] as const) {
    const raw = spec[key]?.trim();
    if (!raw || !data[key]) continue;
    const name = mediumNames.get(raw.toLowerCase()) ?? raw;
    if (indices.has(name) && name !== data[key]) return "media";
  }
  if (data.medium1Label && data.medium2Label && spec.phenomenon !== "reflection") {
    // 不对未指定的玻璃或水强制某个小数值，仅核对它与空气、真空的相对关系。
    const fromAir = indices.get(data.medium1Label) === 1;
    const toAir = indices.get(data.medium2Label) === 1;
    if (fromAir !== toAir && (fromAir ? spec.n1 >= spec.n2 : spec.n1 <= spec.n2)) return "media";
  }
  if (data.refractedAngleDeg !== undefined) {
    const actual = refractionAngle(spec);
    if (actual === undefined || Math.abs(actual - data.refractedAngleDeg) > data.toleranceDeg + 1e-8) {
      return "refraction";
    }
  }
  return undefined;
}

export function opticalPlot(stem: string, intent?: string): P06FigureSpec | undefined {
  const text = stem + "\n" + (intent ?? "");
  const data = opticalConditions(stem,intent);
  if (data.conflict || data.incidentAngleDeg === undefined) return undefined;
  const { medium1Label, medium2Label, incidentAngleDeg } = data;
  const onlyReflection = /反射/u.test(text) && !/全反射|折射(?!率)/u.test(text);
  const first = indices.get(medium1Label ?? "");
  const second = indices.get(medium2Label ?? "");
  let n1 = data.n1 ?? (first === 1 ? 1 : undefined);
  let n2 = data.n2 ?? (second === 1 ? 1 : undefined);
  if (data.refractedAngleDeg !== undefined) {
    const ratio = Math.sin(incidentAngleDeg * Math.PI / 180) / Math.sin(data.refractedAngleDeg * Math.PI / 180);
    if (n1 === undefined && n2 !== undefined) n1 = n2 / ratio;
    if (n2 === undefined && n1 !== undefined) n2 = n1 * ratio;
  }
  if (!asksRefractiveIndex(stem)) {
    n1 ??= first ?? (onlyReflection ? 1 : undefined);
    n2 ??= second ?? (onlyReflection ? 1 : undefined);
  }
  if (n1 === undefined || n2 === undefined) return undefined;
  const total = refractionAngle({incidentAngleDeg,n1,n2}) === undefined;
  const phenomenon = onlyReflection ? "reflection" : total || /反射/u.test(text) ? "both" : "refraction";
  const parsed = p06FigureSpecSchema.safeParse({
    templateId:"P06",incidentAngleDeg,n1,n2,phenomenon,
    ...(medium1Label && {medium1Label}), ...(medium2Label && {medium2Label}),
    showNormal:true,showAngles:true,
  });
  return parsed.success && !opticalDifference(data,parsed.data) ? parsed.data : undefined;
}
