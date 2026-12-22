import { knownOpticalIndices, opticalConditions } from "./optical-conditions.ts";
import { refractionAngle } from "./figure-validate-physics.ts";
import type { M01FigureSpec, FigureSpec } from "./figure.ts";

/** 覆盖求顶点及其坐标题的默认展示，避免渲染器标记或模型文案给出答案。 */
export function protectQuadraticVertex(stem: string, spec: Readonly<FigureSpec>):
  | { readonly spec: M01FigureSpec; readonly alt: string; readonly legend: readonly []; readonly annotations: readonly [] }
  | undefined {
  if (spec.templateId !== "M01") return undefined;
  const asksForVertex =
    /(?:求|写出|确定|找出)(?:该|这个|此|其|二次函数|抛物线|函数|图像|图象|的|\s){0,12}顶点/u.test(stem) ||
    /顶点(?:的?[横纵]?坐标)?\s*(?:是|为)?\s*(?:[？?（(_＿]|$)/u.test(stem.trim());
  const asksForFeature =
    /(?:求|判断|写出|确定|计算|找出|回答|试问|给出|选择|填出)[^。；！？]{0,48}(?:对称轴|顶点|最[大小]值|最值|零点|[实方]根|交点|截距|开口方向|公共点)/u.test(stem) ||
    /(?:对称轴|顶点|最[大小]值|最值|零点|实根|交点|截距|开口方向|公共点)(?:的?(?:坐标|个数|方程|横坐标|纵坐标))?\s*(?:是|为|有|等于|在|经过|是多少|是什么)?\s*(?:[？?（(_＿]|$)/u.test(stem.trim());
  if (!asksForVertex && !asksForFeature) return undefined;
  return {
    spec: { ...spec, showCoordinates: false, showVertex: false, showAxisOfSymmetry: false, showRoots: false, showYIntercept: false, highlightPoints: [] },
    alt: "二次函数在坐标系中的图像",
    legend: [],
    annotations: [],
  };
}

interface ProtectedFigure {
  readonly spec: FigureSpec;
  readonly alt: string;
  readonly legend: readonly [];
  readonly annotations: readonly [];
}

export function asksRefractiveIndex(stem: string): boolean {
  const text = stem.normalize("NFKC").replace(/[\s$]/gu,"");
  return /(?:计算|求|判断|确定|比较|推断|写出|估算)[^，。；]{0,20}(?:折射率|光密|光疏)|折射率(?:之?比)?(?:是|为|等于)?(?:多少|几|哪|[?？_(])|(?:求|计算)(?:出)?n_?\{?[12]\}?($|[。？?,，])/u.test(text);
}

/** 提取、重绘、读取配方和采用共用。图例与替代文字也仅描述已知条件。 */
export function protectFigureAnswer(stem: string, spec: Readonly<FigureSpec>, intent?: string): ProtectedFigure | undefined {
  const quadratic = protectQuadraticVertex(stem, spec);
  if (quadratic) return quadratic;
  const question = /下列|正确的是|错误的是|判断|求出|求其|求(?:值域|定义域|零点|交点|函数值|最[大小]值|斜率|截距|参数|[a-zA-Z])|计算|说明|分析|多少|哪[个项]|[?？_＿]|填空|[（(]\s*[）)]/u.test(stem);
  const hide = (safe: FigureSpec, alt: string): ProtectedFigure => ({
    spec: safe, alt, legend: [], annotations: [],
  });
  if (spec.templateId === "M02" && question) {
    return hide({ ...spec, highlightPoints: [] }, spec.segments.length === 1 ? "一次函数图像" : "分段函数图像");
  }
  if (spec.templateId === "M01" && question) {
    return hide({ ...spec, showCoordinates: false, highlightPoints: [],
      showVertex: spec.showVertex && /标[出记示明].{0,10}顶点|顶点.{0,6}标记/u.test(stem),
      showAxisOfSymmetry: spec.showAxisOfSymmetry && /虚线.{0,12}对称轴|标[出示明].{0,10}对称轴/u.test(stem),
      showRoots: spec.showRoots && /标[出示明][^，。；]{0,26}(?:零点|实根|[xX]\s*\$?\s*轴的?交点)/u.test(stem),
      showYIntercept: Boolean(spec.showYIntercept) &&
        /标[出示明][^，。；]{0,30}(?:纵截距|[yY]\s*\$?\s*轴的?交点)/u.test(stem),
    }, "二次函数在坐标系中的图像");
  }
  if (spec.templateId === "P07" && (question || /求|加速度|路程|运动性质/u.test(stem))) {
    return hide({ ...spec, showArea: false, annotateSegments: false,
      seriesLabel: spec.graphType === "v-t" ? "v(t)" : "x(t)" },
      spec.graphType === "v-t" ? "直线运动的速度时间图像" : "直线运动的位置时间图像");
  }
  if (spec.templateId === "P01" && /电流.{0,8}方向|判断电流|标出电流/u.test(stem) && question) {
    return hide({ ...spec, showCurrentArrow: false }, "电路连接示意图");
  }
  if (spec.templateId === "P06") {
    const asksIndex = asksRefractiveIndex(stem);
    const task = stem.normalize("NFKC").replace(/[\s$]/gu,"");
    const predicts = /(?:求|计算|确定|判断|写出|画出|作出|补画|比较|说明)[^,。;]{0,20}(?:反射角|折射角|临界角|全反射|反射光线|折射光线|出射光线)|(?:是否|会不会|能否|有没有)[^,。;]{0,12}(?:射入|射出|全反射|发生折射|折射光)|(?:反射角|折射角|临界角|全反射)(?:是|为|等于|有)?(?:多少|几|哪|[?？_＿（(])|全反射(?:吗|么|与否)|发生(?:什么|哪种|何种)(?:光学)?现象|(?:补全|补画|完成)(?:下图中的?|图中的?)?光路|若有(?:反射|折射)光线.{0,6}画出/u.test(task);
    const asksIncident = /(?:求|计算|确定)[^,。;]{0,10}入射角|入射角(?:是|为)?(?:多少|几|[?_(])/u.test(task);
    const data = opticalConditions(stem);
    const unknown = !knownOpticalIndices(data);
    // 题面只给出介质名称时，不把用于示意方向的参考值当作学生已知条件。
    const supplied = intent ? opticalConditions(stem,intent) : undefined;
    const { suppliedRay: previous, ...base } = spec;
    const incomplete = unknown && (data.incidentAngleDeg !== undefined || supplied?.incidentAngleDeg !== undefined ||
      previous !== undefined || spec.schematicRefraction === true);
    // 第一次生成时仅从已核对的绘图要求确认条件。重绘时对照上次的数值，不能只信一个开关。
    const exact = intent !== undefined
      ? supplied && !supplied.conflict && supplied.incidentAngleDeg !== undefined &&
        (knownOpticalIndices(supplied) || supplied.refractedAngleDeg !== undefined)
      : previous && previous.incidentAngleDeg === spec.incidentAngleDeg && previous.n1 === spec.n1 && previous.n2 === spec.n2;
    const illustrative = incomplete && !exact && data.refractedAngleDeg === undefined &&
      spec.phenomenon !== "reflection" && !asksIndex && !asksIncident;
    // 从玻璃或水射向空气，未说明是否有折射光时，不用参考值判断临界角的哪一侧。
    const uncertain = /^(?:玻璃|水)$/u.test(data.medium1Label ?? "") &&
      /^(?:空气|真空)$/u.test(data.medium2Label ?? "") && !/折射(?!率)/u.test(task);
    const incidentOnly = predicts || spec.incidentOnly ||
      (illustrative && (uncertain || (refractionAngle(spec) ?? 90) >= 90));
    const schematic = illustrative && !incidentOnly;
    const hideIndices = asksIndex || incomplete || ((incidentOnly || asksIncident) && unknown);
    if (incidentOnly || hideIndices || asksIncident) return hide({
      ...base,
      ...(exact && incomplete && !incidentOnly && !asksIncident && !asksIndex && {
        suppliedRay:{incidentAngleDeg:spec.incidentAngleDeg,n1:spec.n1,n2:spec.n2},
      }),
      ...(incidentOnly && {incidentOnly:true}),
      ...(hideIndices && {hideIndices:true}),
      ...(schematic && {schematicRefraction:true}),
      ...(asksIncident && {showAngles:false}),
    }, incidentOnly ? "光线射向两种介质的分界面" :
      schematic ? "光线在两种介质分界面处的折射方向示意图" : "光线在两种介质分界面处的光路图");
  }
  if (spec.templateId === "P05" && /求.{0,12}像距|像距.{0,6}(?:多少|[?？_＿])|判断.{0,8}(?:成像|像的性质|实像|虚像)|成(?:什么|怎样的|何种)像|成(?:的)?是实像还是虚像/u.test(stem)) {
    return hide({ ...spec, showImage: false, showRays: false }, "物体与透镜位置示意图");
  }
  if (spec.templateId === "P08" && question && /磁[场感].{0,8}方向|判断磁极/u.test(stem)) {
    return hide({ ...spec, hideFieldDirection: true, showCompass: false }, "磁场示意图");
  }
  return undefined;
}
