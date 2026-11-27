/**
 * P50 全量 24 类学科配图轻量参数微调表单组（M01–M08、P01–P09、C01–C07）。
 *
 * 硬约束：
 * - 使用穷举 `switch (spec.templateId)` + `assertNever`，编译期保证 24 类零遗漏。
 * - 所有数值输入具备空值 / `NaN` / 越界回弹保护，禁止向状态机写入非有限数。
 * - 严禁使用 `dangerouslySetInnerHTML`、`dark:` Tailwind 类或 `as any`。
 */

import { useEffect, useRef, useState } from "react";

import {
  assertNever,
  figureTemplateMetaOf,
  type C02FigureSpec,
  type C03FigureSpec,
  type C04FigureSpec,
  type C05FigureSpec,
  type C06FigureSpec,
  type C07FigureSpec,
  type CustomFigureSpec,
  type CustomPrimitive,
  type FigureSpec,
  type FigureSubject,
  type M04FigureSpec,
  type M05FigureSpec,
  type M06FigureSpec,
  type M08FigureSpec,
  type P01FigureSpec,
  type P02FigureSpec,
  type P04FigureSpec,
  type P05FigureSpec,
  type P06FigureSpec,
  type P07FigureSpec,
  type P08FigureSpec,
  type P09FigureSpec,
} from "@intentform/schema";

const INPUT =
  "min-h-[36px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink transition-colors focus:border-accent disabled:opacity-50";

const CHECKBOX_LABEL =
  "inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-sm border border-line bg-surface px-2 text-xs text-ink transition-colors hover:border-accent";

export interface FigureTweakFieldsProps {
  readonly spec: FigureSpec;
  readonly disabled: boolean;
  readonly onChange: (next: FigureSpec) => void;
}

interface SelectOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

const M04_WAVE_KINDS: readonly SelectOption<M04FigureSpec["waves"][number]["kind"]>[] = [
  { value: "sin", label: "正弦 sin" },
  { value: "cos", label: "余弦 cos" },
];

const M05_CONIC_TYPES: readonly SelectOption<M05FigureSpec["conicType"]>[] = [
  { value: "ellipse", label: "椭圆" },
  { value: "hyperbola", label: "双曲线" },
  { value: "parabola", label: "抛物线" },
];

const M05_ORIENTATIONS: readonly SelectOption<M05FigureSpec["orientation"]>[] = [
  { value: "horizontal", label: "水平主轴" },
  { value: "vertical", label: "竖直主轴" },
];

type M06AuxKind = NonNullable<M06FigureSpec["auxiliaryLines"]>[number]["kind"];
const M06_AUX_KINDS: readonly SelectOption<M06AuxKind>[] = [
  { value: "altitude", label: "高线" },
  { value: "median", label: "中线" },
  { value: "angle_bisector", label: "角平分线" },
  { value: "perpendicular_bisector", label: "垂直平分线" },
  { value: "segment", label: "线段" },
];

type M06RightAngleChoice = NonNullable<M06FigureSpec["rightAngleAt"]> | "none";
const M06_RIGHT_ANGLES: readonly SelectOption<M06RightAngleChoice>[] = [
  { value: "none", label: "无直角标记" },
  { value: "A", label: "顶点 A" },
  { value: "B", label: "顶点 B" },
  { value: "C", label: "顶点 C" },
  { value: "foot", label: "垂足" },
];

const M08_SOLID_TYPES: readonly SelectOption<M08FigureSpec["solidType"]>[] = [
  { value: "cuboid", label: "长方体" },
  { value: "triangular_pyramid", label: "三棱锥" },
  { value: "square_pyramid", label: "四棱锥" },
  { value: "prism", label: "三棱柱" },
];

const P01_TOPOLOGIES: readonly SelectOption<P01FigureSpec["topology"]>[] = [
  { value: "series", label: "串联" },
  { value: "parallel", label: "并联" },
];

const P02_VARIANTS: readonly SelectOption<P02FigureSpec["variant"]>[] = [
  { value: "series_parallel", label: "混联电路" },
  { value: "volt_amp_internal", label: "伏安法内接" },
  { value: "volt_amp_external", label: "伏安法外接" },
  { value: "sliding_rheostat", label: "滑动变阻器" },
];

const P04_MECHANISMS: readonly SelectOption<P04FigureSpec["mechanism"]>[] = [
  { value: "lever", label: "杠杆" },
  { value: "fixed_pulley", label: "定滑轮" },
  { value: "movable_pulley", label: "动滑轮" },
];

const P05_LENS_TYPES: readonly SelectOption<P05FigureSpec["lensType"]>[] = [
  { value: "convex", label: "凸透镜" },
  { value: "concave", label: "凹透镜" },
];

const P06_PHENOMENA: readonly SelectOption<P06FigureSpec["phenomenon"]>[] = [
  { value: "reflection", label: "反射" },
  { value: "refraction", label: "折射" },
  { value: "both", label: "反射与折射" },
];

const P07_GRAPH_TYPES: readonly SelectOption<P07FigureSpec["graphType"]>[] = [
  { value: "x-t", label: "位移-时间 (x-t)" },
  { value: "v-t", label: "速度-时间 (v-t)" },
];

const P08_SOURCES: readonly SelectOption<P08FigureSpec["source"]>[] = [
  { value: "bar_magnet", label: "条形磁铁" },
  { value: "straight_wire", label: "通电直导线" },
  { value: "solenoid", label: "通电螺线管" },
];

const P08_ORIENTATIONS: readonly SelectOption<NonNullable<P08FigureSpec["orientation"]>>[] = [
  { value: "horizontal", label: "水平放置" },
  { value: "vertical", label: "竖直放置" },
];

const P09_OBJECT_STATES: readonly SelectOption<P09FigureSpec["objectState"]>[] = [
  { value: "floating", label: "漂浮" },
  { value: "suspended", label: "悬浮" },
  { value: "sinking", label: "沉底" },
  { value: "submerged_tethered", label: "浸没系绳" },
];

const C02_CONDENSER_FLOWS: readonly SelectOption<C02FigureSpec["condenserFlow"]>[] = [
  { value: "bottom_in_top_out", label: "下进上出（规范）" },
  { value: "top_in_bottom_out", label: "上进下出（纠错）" },
];

const C02_THERMOMETER_POSITIONS: readonly SelectOption<C02FigureSpec["thermometerPosition"]>[] = [
  { value: "branch", label: "支管口（规范）" },
  { value: "liquid", label: "液面下（纠错）" },
];

const C02_HEAT_SOURCES: readonly SelectOption<NonNullable<C02FigureSpec["heatSource"]>>[] = [
  { value: "alcohol_lamp", label: "酒精灯" },
  { value: "burner", label: "煤气灯/喷灯" },
  { value: "water_bath", label: "水浴加热" },
];

const C03_BURETTE_TYPES: readonly SelectOption<C03FigureSpec["buretteType"]>[] = [
  { value: "acid", label: "酸式滴定管" },
  { value: "alkali", label: "碱式滴定管" },
];

const C04_METHODS: readonly SelectOption<C04FigureSpec["method"]>[] = [
  { value: "water_displacement", label: "排水法" },
  { value: "upward_air", label: "向上排空气法" },
  { value: "downward_air", label: "向下排空气法" },
];

const C04_TUBE_DEPTHS: readonly SelectOption<NonNullable<C04FigureSpec["tubeDepth"]>>[] = [
  { value: "deep", label: "伸至瓶底 (deep)" },
  { value: "shallow", label: "瓶口浅插 (shallow)" },
];

const C05_OPERATIONS: readonly SelectOption<C05FigureSpec["operation"]>[] = [
  { value: "separatory_funnel", label: "分液漏斗萃取分液" },
  { value: "evaporation", label: "蒸发皿蒸发浓缩" },
];

const C06_MOLECULES: readonly SelectOption<C06FigureSpec["molecule"]>[] = [
  { value: "methane", label: "甲烷" },
  { value: "ethane", label: "乙烷" },
  { value: "ethene", label: "乙烯" },
  { value: "ethyne", label: "乙炔" },
  { value: "ethanol", label: "乙醇" },
  { value: "acetic_acid", label: "乙酸" },
  { value: "benzene", label: "苯" },
  { value: "acetaldehyde", label: "乙醛" },
  { value: "ethyl_acetate", label: "乙酸乙酯" },
  { value: "custom_chain", label: "自定义碳链" },
];

const C07_MODES: readonly SelectOption<C07FigureSpec["mode"]>[] = [
  { value: "solution", label: "单一溶液示意" },
  { value: "reaction", label: "反应前后对比" },
];

const CUSTOM_SUBJECTS: readonly SelectOption<FigureSubject>[] = [
  { value: "math", label: "数学" },
  { value: "physics", label: "物理" },
  { value: "chemistry", label: "化学" },
];

const CUSTOM_PRIMITIVE_LABELS: Readonly<Record<CustomPrimitive["kind"], string>> = {
  point: "点",
  segment: "线段",
  polyline: "折线",
  circle: "圆",
  arc: "圆弧",
  curve: "曲线",
  rect: "矩形",
  angle_mark: "角标",
  component: "元件",
  note: "注释",
};

function summarizeCustomPrimitives(primitives: readonly CustomPrimitive[]): string {
  const counts = new Map<CustomPrimitive["kind"], number>();
  for (const prim of primitives) {
    counts.set(prim.kind, (counts.get(prim.kind) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([kind, count]) => `${CUSTOM_PRIMITIVE_LABELS[kind]} ${String(count)}`)
    .join(" · ");
}

function omitOptionalField<T extends Record<string, unknown>, K extends keyof T>(
  obj: T,
  key: K,
): Omit<T, K> {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

export function FigureTweakFields({ spec, disabled, onChange }: FigureTweakFieldsProps): JSX.Element {
  switch (spec.templateId) {
    case "M01":
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="figure-controls-m01">
          <NumberParamInput
            label="a"
            value={spec.a}
            min={-10}
            max={10}
            step={0.1}
            testId="figure-param-a"
            disabled={disabled}
            onCommit={(a) => onChange({ ...spec, a })}
          />
          <NumberParamInput
            label="b"
            value={spec.b}
            min={-20}
            max={20}
            step={0.5}
            testId="figure-param-b"
            disabled={disabled}
            onCommit={(b) => onChange({ ...spec, b })}
          />
          <NumberParamInput
            label="c"
            value={spec.c}
            min={-20}
            max={20}
            step={0.5}
            testId="figure-param-c"
            disabled={disabled}
            onCommit={(c) => onChange({ ...spec, c })}
          />
          <NumberParamInput
            label="xMin"
            value={spec.xMin}
            min={-50}
            max={50}
            step={1}
            testId="figure-param-xmin"
            disabled={disabled}
            onCommit={(xMin) => onChange({ ...spec, xMin })}
          />
          <NumberParamInput
            label="xMax"
            value={spec.xMax}
            min={-50}
            max={50}
            step={1}
            testId="figure-param-xmax"
            disabled={disabled}
            onCommit={(xMax) => onChange({ ...spec, xMax })}
          />
        </div>
      );

    case "M02": {
      const firstSeg = spec.segments[0] ?? {
        k: 1,
        b: 0,
        xStart: spec.xMin,
        xEnd: spec.xMax,
      };
      const restSegs = spec.segments.slice(1);
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-m02">
          <NumberParamInput
            label="xMin"
            value={spec.xMin}
            min={-50}
            max={50}
            step={1}
            testId="figure-param-xmin"
            disabled={disabled}
            onCommit={(xMin) => onChange({ ...spec, xMin })}
          />
          <NumberParamInput
            label="xMax"
            value={spec.xMax}
            min={-50}
            max={50}
            step={1}
            testId="figure-param-xmax"
            disabled={disabled}
            onCommit={(xMax) => onChange({ ...spec, xMax })}
          />
          <NumberParamInput
            label="首段斜率 k"
            value={firstSeg.k}
            min={-20}
            max={20}
            step={0.5}
            testId="figure-param-seg-k"
            disabled={disabled}
            onCommit={(k) => onChange({ ...spec, segments: [{ ...firstSeg, k }, ...restSegs] })}
          />
          <NumberParamInput
            label="首段截距 b"
            value={firstSeg.b}
            min={-50}
            max={50}
            step={0.5}
            testId="figure-param-seg-b"
            disabled={disabled}
            onCommit={(b) => onChange({ ...spec, segments: [{ ...firstSeg, b }, ...restSegs] })}
          />
        </div>
      );
    }

    case "M03": {
      const firstCurve = spec.curves[0] ?? { kind: "exp" as const, base: 2 };
      const restCurves = spec.curves.slice(1);
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-m03">
          <NumberParamInput
            label="xMin"
            value={spec.xMin}
            min={-20}
            max={20}
            step={0.5}
            testId="figure-param-xmin"
            disabled={disabled}
            onCommit={(xMin) => onChange({ ...spec, xMin })}
          />
          <NumberParamInput
            label="xMax"
            value={spec.xMax}
            min={-20}
            max={20}
            step={0.5}
            testId="figure-param-xmax"
            disabled={disabled}
            onCommit={(xMax) => onChange({ ...spec, xMax })}
          />
          <NumberParamInput
            label="底数 base"
            value={firstCurve.base}
            min={0.05}
            max={20}
            step={0.1}
            testId="figure-param-base"
            disabled={disabled}
            onCommit={(base) => onChange({ ...spec, curves: [{ ...firstCurve, base }, ...restCurves] })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示渐近线"
              checked={spec.showAsymptote !== false}
              testId="figure-param-asymptote"
              disabled={disabled}
              onChange={(showAsymptote) => onChange({ ...spec, showAsymptote })}
            />
          </div>
        </div>
      );
    }

    case "M04": {
      const firstWave = spec.waves[0] ?? { kind: "sin" as const, amplitude: 1, omega: 1 };
      const restWaves = spec.waves.slice(1);
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-m04">
          <SelectParamInput
            label="三角函数"
            value={firstWave.kind}
            options={M04_WAVE_KINDS}
            testId="figure-param-wave-kind"
            disabled={disabled}
            onChange={(kind) => onChange({ ...spec, waves: [{ ...firstWave, kind }, ...restWaves] })}
          />
          <NumberParamInput
            label="振幅 A"
            value={firstWave.amplitude}
            min={-10}
            max={10}
            step={0.5}
            testId="figure-param-amplitude"
            disabled={disabled}
            onCommit={(amplitude) =>
              onChange({ ...spec, waves: [{ ...firstWave, amplitude }, ...restWaves] })
            }
          />
          <NumberParamInput
            label="角频率 ω"
            value={firstWave.omega}
            min={0.1}
            max={10}
            step={0.1}
            testId="figure-param-omega"
            disabled={disabled}
            onCommit={(omega) => onChange({ ...spec, waves: [{ ...firstWave, omega }, ...restWaves] })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="π 刻度"
              checked={spec.piTicks === true}
              testId="figure-param-pi-ticks"
              disabled={disabled}
              onChange={(piTicks) => onChange({ ...spec, piTicks })}
            />
          </div>
        </div>
      );
    }

    case "M05":
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-m05">
          <SelectParamInput
            label="曲线类型"
            value={spec.conicType}
            options={M05_CONIC_TYPES}
            testId="figure-param-conic-type"
            disabled={disabled}
            onChange={(conicType) => {
              if (conicType === "parabola") {
                onChange({ ...spec, conicType, p: spec.p ?? 2 });
              } else {
                onChange({ ...spec, conicType, b: spec.b ?? 2 });
              }
            }}
          />
          <SelectParamInput
            label="焦点轴向"
            value={spec.orientation}
            options={M05_ORIENTATIONS}
            testId="figure-param-orientation"
            disabled={disabled}
            onChange={(orientation) => onChange({ ...spec, orientation })}
          />
          <NumberParamInput
            label="参数 a"
            value={spec.a}
            min={0.5}
            max={10}
            step={0.5}
            testId="figure-param-conic-a"
            disabled={disabled}
            onCommit={(a) => onChange({ ...spec, a })}
          />
          {spec.conicType === "parabola" ? (
            <NumberParamInput
              label="焦准距 p"
              value={spec.p ?? 2}
              min={0.5}
              max={8}
              step={0.5}
              testId="figure-param-conic-p"
              disabled={disabled}
              onCommit={(p) => onChange({ ...spec, p })}
            />
          ) : (
            <NumberParamInput
              label="半轴 b"
              value={spec.b ?? 2}
              min={0.5}
              max={10}
              step={0.5}
              testId="figure-param-conic-b"
              disabled={disabled}
              onCommit={(b) => onChange({ ...spec, b })}
            />
          )}
        </div>
      );

    case "M06": {
      const firstAux = spec.auxiliaryLines?.[0];
      const currentKind = firstAux?.kind ?? "altitude";
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="figure-controls-m06">
          <SelectParamInput
            label="辅助线类型"
            value={currentKind}
            options={M06_AUX_KINDS}
            testId="figure-param-aux-kind"
            disabled={disabled}
            onChange={(kind) => {
              const existing = spec.auxiliaryLines ?? [];
              const [first, ...rest] = existing;
              const updatedFirst =
                first === undefined ? { kind, fromVertex: "A" as const } : { ...first, kind };
              onChange({ ...spec, auxiliaryLines: [updatedFirst, ...rest] });
            }}
          />
          <SelectParamInput
            label="直角标记"
            value={spec.rightAngleAt ?? "none"}
            options={M06_RIGHT_ANGLES}
            testId="figure-param-right-angle"
            disabled={disabled}
            onChange={(choice) => {
              if (choice === "none") {
                onChange(omitOptionalField(spec, "rightAngleAt"));
              } else {
                onChange({ ...spec, rightAngleAt: choice });
              }
            }}
          />
        </div>
      );
    }

    case "M07":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="figure-controls-m07">
          <NumberParamInput
            label="圆半径 r"
            value={spec.radius}
            min={1}
            max={8}
            step={0.5}
            testId="figure-param-radius"
            disabled={disabled}
            onCommit={(radius) => onChange({ ...spec, radius })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示圆心"
              checked={spec.showCenter !== false}
              testId="figure-param-show-center"
              disabled={disabled}
              onChange={(showCenter) => onChange({ ...spec, showCenter })}
            />
          </div>
        </div>
      );

    case "M08":
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-m08">
          <SelectParamInput
            label="几何体"
            value={spec.solidType}
            options={M08_SOLID_TYPES}
            testId="figure-param-solid-type"
            disabled={disabled}
            onChange={(solidType) => onChange({ ...spec, solidType })}
          />
          <NumberParamInput
            label="方位角 (°)"
            value={spec.viewAzimuthDeg ?? 30}
            min={-80}
            max={80}
            step={5}
            testId="figure-param-azimuth"
            disabled={disabled}
            onCommit={(viewAzimuthDeg) => onChange({ ...spec, viewAzimuthDeg })}
          />
          <NumberParamInput
            label="仰角 (°)"
            value={spec.viewElevationDeg ?? 25}
            min={10}
            max={60}
            step={5}
            testId="figure-param-elevation"
            disabled={disabled}
            onCommit={(viewElevationDeg) => onChange({ ...spec, viewElevationDeg })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="隐线虚线"
              checked={spec.showHiddenDashed !== false}
              testId="figure-param-hidden-dashed"
              disabled={disabled}
              onChange={(showHiddenDashed) => onChange({ ...spec, showHiddenDashed })}
            />
          </div>
        </div>
      );

    case "P01":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-p01">
          <SelectParamInput
            label="连接方式"
            value={spec.topology}
            options={P01_TOPOLOGIES}
            testId="figure-param-topology"
            disabled={disabled}
            onChange={(topology) => onChange({ ...spec, topology })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="开关闭合"
              checked={spec.switchClosed !== false}
              testId="figure-param-switch-closed"
              disabled={disabled}
              onChange={(switchClosed) => onChange({ ...spec, switchClosed })}
            />
          </div>
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示电流方向"
              checked={spec.showCurrentArrow === true}
              testId="figure-param-current-arrow"
              disabled={disabled}
              onChange={(showCurrentArrow) => onChange({ ...spec, showCurrentArrow })}
            />
          </div>
        </div>
      );

    case "P02":
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-p02">
          <SelectParamInput
            label="电路类型"
            value={spec.variant}
            options={P02_VARIANTS}
            testId="figure-param-variant"
            disabled={disabled}
            onChange={(variant) => onChange({ ...spec, variant })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示电流表"
              checked={spec.showAmmeter !== false}
              testId="figure-param-ammeter"
              disabled={disabled}
              onChange={(showAmmeter) => onChange({ ...spec, showAmmeter })}
            />
          </div>
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示电压表"
              checked={spec.showVoltmeter !== false}
              testId="figure-param-voltmeter"
              disabled={disabled}
              onChange={(showVoltmeter) => onChange({ ...spec, showVoltmeter })}
            />
          </div>
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示变阻器"
              checked={spec.showRheostat === true}
              testId="figure-param-rheostat"
              disabled={disabled}
              onChange={(showRheostat) => onChange({ ...spec, showRheostat })}
            />
          </div>
        </div>
      );

    case "P03":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-p03">
          <NumberParamInput
            label="斜面倾角 (°)"
            value={spec.angleDeg}
            min={10}
            max={70}
            step={1}
            testId="figure-param-angle"
            disabled={disabled}
            onCommit={(angleDeg) => onChange({ ...spec, angleDeg })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="粗糙斜面纹线"
              checked={spec.showFrictionSurface === true}
              testId="figure-param-friction-surface"
              disabled={disabled}
              onChange={(showFrictionSurface) => onChange({ ...spec, showFrictionSurface })}
            />
          </div>
          <div className="flex items-end">
            <CheckboxParamInput
              label="正交分解坐标轴"
              checked={spec.showAxes === true}
              testId="figure-param-axes"
              disabled={disabled}
              onChange={(showAxes) => onChange({ ...spec, showAxes })}
            />
          </div>
        </div>
      );

    case "P04":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-p04">
          <SelectParamInput
            label="机械类型"
            value={spec.mechanism}
            options={P04_MECHANISMS}
            testId="figure-param-mechanism"
            disabled={disabled}
            onChange={(mechanism) => {
              if (mechanism === "lever") {
                onChange({
                  ...spec,
                  mechanism,
                  leftArm: spec.leftArm ?? 2,
                  rightArm: spec.rightArm ?? 2,
                });
              } else {
                onChange({ ...spec, mechanism });
              }
            }}
          />
          {spec.mechanism === "lever" ? (
            <>
              <NumberParamInput
                label="左力臂"
                value={spec.leftArm ?? 2}
                min={0.5}
                max={10}
                step={0.5}
                testId="figure-param-left-arm"
                disabled={disabled}
                onCommit={(leftArm) => onChange({ ...spec, leftArm })}
              />
              <NumberParamInput
                label="右力臂"
                value={spec.rightArm ?? 2}
                min={0.5}
                max={10}
                step={0.5}
                testId="figure-param-right-arm"
                disabled={disabled}
                onCommit={(rightArm) => onChange({ ...spec, rightArm })}
              />
            </>
          ) : (
            <NumberParamInput
              label="拉力偏角 (°)"
              value={spec.pullAngleDeg ?? 0}
              min={0}
              max={90}
              step={5}
              testId="figure-param-pull-angle"
              disabled={disabled}
              onCommit={(pullAngleDeg) => onChange({ ...spec, pullAngleDeg })}
            />
          )}
        </div>
      );

    case "P05":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-p05">
          <SelectParamInput
            label="透镜类型"
            value={spec.lensType}
            options={P05_LENS_TYPES}
            testId="figure-param-lens-type"
            disabled={disabled}
            onChange={(lensType) => onChange({ ...spec, lensType })}
          />
          <NumberParamInput
            label="焦距 f"
            value={spec.focalLength}
            min={1}
            max={8}
            step={0.5}
            testId="figure-param-focal"
            disabled={disabled}
            onCommit={(focalLength) => onChange({ ...spec, focalLength })}
          />
          <NumberParamInput
            label="物距 u"
            value={spec.objectDistance}
            min={0.4}
            max={20}
            step={0.5}
            testId="figure-param-distance"
            disabled={disabled}
            onCommit={(objectDistance) => onChange({ ...spec, objectDistance })}
          />
        </div>
      );

    case "P06":
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="figure-controls-p06">
          <SelectParamInput
            label="光学现象"
            value={spec.phenomenon}
            options={P06_PHENOMENA}
            testId="figure-param-phenomenon"
            disabled={disabled}
            onChange={(phenomenon) => onChange({ ...spec, phenomenon })}
          />
          <NumberParamInput
            label="入射角 (°)"
            value={spec.incidentAngleDeg}
            min={5}
            max={85}
            step={1}
            testId="figure-param-incident-angle"
            disabled={disabled}
            onCommit={(incidentAngleDeg) => onChange({ ...spec, incidentAngleDeg })}
          />
          <NumberParamInput
            label="折射率 n₁"
            value={spec.n1}
            min={1}
            max={2.5}
            step={0.05}
            testId="figure-param-n1"
            disabled={disabled}
            onCommit={(n1) => onChange({ ...spec, n1 })}
          />
          <NumberParamInput
            label="折射率 n₂"
            value={spec.n2}
            min={1}
            max={2.5}
            step={0.05}
            testId="figure-param-n2"
            disabled={disabled}
            onCommit={(n2) => onChange({ ...spec, n2 })}
          />
        </div>
      );

    case "P07":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-p07">
          <SelectParamInput
            label="图像类型"
            value={spec.graphType}
            options={P07_GRAPH_TYPES}
            testId="figure-param-graph-type"
            disabled={disabled}
            onChange={(graphType) => onChange({ ...spec, graphType })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="显示面积阴影"
              checked={spec.showArea === true}
              testId="figure-param-show-area"
              disabled={disabled}
              onChange={(showArea) => onChange({ ...spec, showArea })}
            />
          </div>
          <div className="flex items-end">
            <CheckboxParamInput
              label="分段标注"
              checked={spec.annotateSegments === true}
              testId="figure-param-annotate-segments"
              disabled={disabled}
              onChange={(annotateSegments) => onChange({ ...spec, annotateSegments })}
            />
          </div>
        </div>
      );

    case "P08":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-p08">
          <SelectParamInput
            label="磁场源"
            value={spec.source}
            options={P08_SOURCES}
            testId="figure-param-mag-source"
            disabled={disabled}
            onChange={(source) => {
              if (source === "straight_wire" && spec.currentDir === undefined) {
                onChange({ ...spec, source, currentDir: "up" });
              } else {
                onChange({ ...spec, source });
              }
            }}
          />
          <SelectParamInput
            label="放置方向"
            value={spec.orientation ?? "horizontal"}
            options={P08_ORIENTATIONS}
            testId="figure-param-mag-orientation"
            disabled={disabled}
            onChange={(orientation) => onChange({ ...spec, orientation })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="隐藏磁感线方向"
              checked={spec.hideFieldDirection === true}
              testId="figure-param-hide-field-dir"
              disabled={disabled}
              onChange={(hideFieldDirection) => onChange({ ...spec, hideFieldDirection })}
            />
          </div>
        </div>
      );

    case "P09":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="figure-controls-p09">
          <NumberParamInput
            label="液面高度比"
            value={spec.liquidLevel}
            min={0.3}
            max={0.9}
            step={0.05}
            testId="figure-param-liquid-level"
            disabled={disabled}
            onCommit={(liquidLevel) => onChange({ ...spec, liquidLevel })}
          />
          <SelectParamInput
            label="物体状态"
            value={spec.objectState}
            options={P09_OBJECT_STATES}
            testId="figure-param-object-state"
            disabled={disabled}
            onChange={(objectState) => onChange({ ...spec, objectState })}
          />
        </div>
      );

    case "C01":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-c01">
          <CheckboxParamInput
            label="显示铁架台"
            checked={spec.showStand !== false}
            testId="figure-param-show-stand"
            disabled={disabled}
            onChange={(showStand) => onChange({ ...spec, showStand })}
          />
          <CheckboxParamInput
            label="玻璃棒引流"
            checked={spec.showGlassRod !== false}
            testId="figure-param-show-rod"
            disabled={disabled}
            onChange={(showGlassRod) => onChange({ ...spec, showGlassRod })}
          />
          <CheckboxParamInput
            label="液流箭头"
            checked={spec.showFlowArrow !== false}
            testId="figure-param-show-flow"
            disabled={disabled}
            onChange={(showFlowArrow) => onChange({ ...spec, showFlowArrow })}
          />
        </div>
      );

    case "C02":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-c02">
          <SelectParamInput
            label="冷凝水流向"
            value={spec.condenserFlow}
            options={C02_CONDENSER_FLOWS}
            testId="figure-param-condenser-flow"
            disabled={disabled}
            onChange={(condenserFlow) => onChange({ ...spec, condenserFlow })}
          />
          <SelectParamInput
            label="温度计水银球位置"
            value={spec.thermometerPosition}
            options={C02_THERMOMETER_POSITIONS}
            testId="figure-param-thermometer-pos"
            disabled={disabled}
            onChange={(thermometerPosition) => onChange({ ...spec, thermometerPosition })}
          />
          <SelectParamInput
            label="热源类型"
            value={spec.heatSource ?? "alcohol_lamp"}
            options={C02_HEAT_SOURCES}
            testId="figure-param-heat-source"
            disabled={disabled}
            onChange={(heatSource) => onChange({ ...spec, heatSource })}
          />
        </div>
      );

    case "C03":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-c03">
          <SelectParamInput
            label="滴定管类型"
            value={spec.buretteType}
            options={C03_BURETTE_TYPES}
            testId="figure-param-burette-type"
            disabled={disabled}
            onChange={(buretteType) => onChange({ ...spec, buretteType })}
          />
          <NumberParamInput
            label="读数 (mL)"
            value={spec.readingMl ?? 25}
            min={0}
            max={50}
            step={0.1}
            testId="figure-param-reading-ml"
            disabled={disabled}
            onCommit={(readingMl) => onChange({ ...spec, readingMl })}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="放大刻度视图"
              checked={spec.showZoomScale === true}
              testId="figure-param-zoom-scale"
              disabled={disabled}
              onChange={(showZoomScale) =>
                onChange({
                  ...spec,
                  showZoomScale,
                  ...(showZoomScale && spec.readingMl === undefined ? { readingMl: 25 } : {}),
                })
              }
            />
          </div>
        </div>
      );

    case "C04":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="figure-controls-c04">
          <SelectParamInput
            label="收集方法"
            value={spec.method}
            options={C04_METHODS}
            testId="figure-param-gas-method"
            disabled={disabled}
            onChange={(method) => onChange({ ...spec, method })}
          />
          <SelectParamInput
            label="导气管深度"
            value={spec.tubeDepth ?? "deep"}
            options={C04_TUBE_DEPTHS}
            testId="figure-param-tube-depth"
            disabled={disabled}
            onChange={(tubeDepth) => onChange({ ...spec, tubeDepth })}
          />
        </div>
      );

    case "C05":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="figure-controls-c05">
          <SelectParamInput
            label="分离操作"
            value={spec.operation}
            options={C05_OPERATIONS}
            testId="figure-param-operation"
            disabled={disabled}
            onChange={(operation) => onChange({ ...spec, operation })}
          />
          <TextParamInput
            label="上层液标签"
            value={spec.upperLayerLabel}
            maxLength={16}
            placeholder="如 有机层"
            testId="figure-param-upper-layer"
            disabled={disabled}
            onCommit={(upperLayerLabel) => {
              if (upperLayerLabel === undefined) {
                onChange(omitOptionalField(spec, "upperLayerLabel"));
              } else {
                onChange({ ...spec, upperLayerLabel });
              }
            }}
          />
          <TextParamInput
            label="下层液标签"
            value={spec.lowerLayerLabel}
            maxLength={16}
            placeholder="如 水层"
            testId="figure-param-lower-layer"
            disabled={disabled}
            onCommit={(lowerLayerLabel) => {
              if (lowerLayerLabel === undefined) {
                onChange(omitOptionalField(spec, "lowerLayerLabel"));
              } else {
                onChange({ ...spec, lowerLayerLabel });
              }
            }}
          />
        </div>
      );

    case "C06":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="figure-controls-c06">
          <SelectParamInput
            label="有机分子"
            value={spec.molecule}
            options={C06_MOLECULES}
            testId="figure-param-molecule"
            disabled={disabled}
            onChange={(molecule) => {
              if (molecule === "custom_chain" && spec.customCarbons === undefined) {
                onChange({ ...spec, molecule, customCarbons: 3 });
              } else {
                onChange({ ...spec, molecule });
              }
            }}
          />
          <div className="flex items-end">
            <CheckboxParamInput
              label="展开氢原子 (H)"
              checked={spec.showHydrogens !== false}
              testId="figure-param-show-hydrogens"
              disabled={disabled}
              onChange={(showHydrogens) => onChange({ ...spec, showHydrogens })}
            />
          </div>
        </div>
      );

    case "C07":
      return (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="figure-controls-c07">
          <SelectParamInput
            label="展示模式"
            value={spec.mode}
            options={C07_MODES}
            testId="figure-param-particle-mode"
            disabled={disabled}
            onChange={(mode) => {
              if (
                mode === "reaction" &&
                (spec.afterSpecies === undefined || spec.afterSpecies.length === 0)
              ) {
                onChange({ ...spec, mode, afterSpecies: spec.species });
              } else {
                onChange({ ...spec, mode });
              }
            }}
          />
          <TextParamInput
            label="容器标签"
            value={spec.containerLabel}
            maxLength={16}
            placeholder="如 NaCl 溶液"
            testId="figure-param-container-label"
            disabled={disabled}
            onCommit={(containerLabel) => {
              if (containerLabel === undefined) {
                onChange(omitOptionalField(spec, "containerLabel"));
              } else {
                onChange({ ...spec, containerLabel });
              }
            }}
          />
        </div>
      );

    case "CUSTOM":
      return (
        <CustomSpecFields spec={spec} disabled={disabled} onChange={onChange} />
      );

    default:
      return assertNever(spec);
  }
}

function NumberParamInput({
  label,
  value,
  min,
  max,
  step,
  testId,
  disabled,
  onCommit,
}: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly testId: string;
  readonly disabled: boolean;
  readonly onCommit: (next: number) => void;
}): JSX.Element {
  const [raw, setRaw] = useState(() => String(value));
  const lastCommittedRef = useRef(value);

  useEffect(() => {
    if (value !== lastCommittedRef.current) {
      lastCommittedRef.current = value;
      setRaw(String(value));
    }
  }, [value]);

  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted">{label}</span>
      <input
        type="number"
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={raw}
        disabled={disabled}
        className={`${INPUT} tabular-nums`}
        onChange={(event) => {
          const nextRaw = event.target.value;
          setRaw(nextRaw);
          if (nextRaw.trim() === "") return;
          const parsed = Number(nextRaw);
          if (Number.isFinite(parsed)) {
            const clamped = Math.min(max, Math.max(min, parsed));
            lastCommittedRef.current = clamped;
            onCommit(clamped);
          }
        }}
        onBlur={() => {
          setRaw(String(value));
        }}
      />
    </label>
  );
}

function SelectParamInput<T extends string>({
  label,
  value,
  options,
  testId,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly SelectOption<T>[];
  readonly testId: string;
  readonly disabled: boolean;
  readonly onChange: (next: T) => void;
}): JSX.Element {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted">{label}</span>
      <select
        data-testid={testId}
        value={value}
        disabled={disabled}
        className={INPUT}
        onChange={(event) => {
          const matched = options.find((opt) => opt.value === event.target.value);
          if (matched !== undefined) {
            onChange(matched.value);
          }
        }}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function CheckboxParamInput({
  label,
  checked,
  testId,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly testId: string;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <label className={`${CHECKBOX_LABEL} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
      <input
        type="checkbox"
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function TextParamInput({
  label,
  value,
  maxLength,
  placeholder,
  testId,
  disabled,
  onCommit,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly maxLength: number;
  readonly placeholder: string;
  readonly testId: string;
  readonly disabled: boolean;
  readonly onCommit: (next: string | undefined) => void;
}): JSX.Element {
  const normalizedValue = value ?? "";
  const [raw, setRaw] = useState(normalizedValue);
  const lastCommittedRef = useRef(normalizedValue);

  useEffect(() => {
    if (normalizedValue !== lastCommittedRef.current) {
      lastCommittedRef.current = normalizedValue;
      setRaw(normalizedValue);
    }
  }, [normalizedValue]);

  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted">{label}</span>
      <input
        type="text"
        data-testid={testId}
        value={raw}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        className={INPUT}
        onChange={(event) => {
          const nextRaw = event.target.value;
          setRaw(nextRaw);
          const trimmed = nextRaw.trim();
          const committed = trimmed === "" ? undefined : trimmed.slice(0, maxLength);
          lastCommittedRef.current = committed ?? "";
          onCommit(committed);
        }}
        onBlur={() => {
          setRaw(normalizedValue);
        }}
      />
    </label>
  );
}

function CustomSpecFields({
  spec,
  disabled,
  onChange,
}: {
  readonly spec: CustomFigureSpec;
  readonly disabled: boolean;
  readonly onChange: (next: CustomFigureSpec) => void;
}): JSX.Element {
  const meta = figureTemplateMetaOf(spec);
  const summary = summarizeCustomPrimitives(spec.primitives);

  return (
    <div className="flex flex-col gap-2" data-testid="figure-controls-custom">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>{meta.name}</span>
        <span>·</span>
        <span>{spec.coordinateSystem === "cartesian" ? "笛卡尔坐标系" : "自由画布"}</span>
        <span>·</span>
        <span data-testid="figure-custom-primitive-summary">
          {`原语 ${String(spec.primitives.length)} 项（${summary}）`}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <TextParamInput
          label="图题"
          value={spec.title}
          maxLength={32}
          placeholder="自定义配图标题"
          testId="figure-param-custom-title"
          disabled={disabled}
          onCommit={(title) => {
            if (title === undefined) {
              onChange(omitOptionalField(spec, "title"));
            } else {
              onChange({ ...spec, title });
            }
          }}
        />
        <SelectParamInput
          label="学科归属"
          value={spec.subject}
          options={CUSTOM_SUBJECTS}
          testId="figure-param-custom-subject"
          disabled={disabled}
          onChange={(subject) => onChange({ ...spec, subject })}
        />
      </div>
      {spec.coordinateSystem === "cartesian" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <NumberParamInput
            label="xMin"
            value={spec.xMin ?? -10}
            min={-100}
            max={100}
            step={1}
            testId="figure-param-xmin"
            disabled={disabled}
            onCommit={(xMin) => onChange({ ...spec, xMin })}
          />
          <NumberParamInput
            label="xMax"
            value={spec.xMax ?? 10}
            min={-100}
            max={100}
            step={1}
            testId="figure-param-xmax"
            disabled={disabled}
            onCommit={(xMax) => onChange({ ...spec, xMax })}
          />
          <NumberParamInput
            label="yMin"
            value={spec.yMin ?? -10}
            min={-100}
            max={100}
            step={1}
            testId="figure-param-ymin"
            disabled={disabled}
            onCommit={(yMin) => onChange({ ...spec, yMin })}
          />
          <NumberParamInput
            label="yMax"
            value={spec.yMax ?? 10}
            min={-100}
            max={100}
            step={1}
            testId="figure-param-ymax"
            disabled={disabled}
            onCommit={(yMax) => onChange({ ...spec, yMax })}
          />
        </div>
      ) : null}
    </div>
  );
}
