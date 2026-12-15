import { useState, type PointerEvent } from "react";
import {
  analyzeMotion, dragMotionPoint, insertMotionPoint, LIMITS, motionViewport, switchMotionType,
  type MotionViewport, type P07FigureSpec,
} from "@intentform/schema";
import { CheckboxParamInput, NumberParamInput, SelectParamInput, TextParamInput } from "./FigureInputs";

type Props = {
  readonly spec: P07FigureSpec;
  readonly disabled: boolean;
  readonly locked?: boolean;
  readonly onChange: (spec: P07FigureSpec) => void;
};

const ACTION = "min-h-[36px] rounded-sm border border-line bg-surface px-1 text-xs sm:px-2 text-ink hover:border-accent disabled:opacity-40";
const fmt = (n: number): string => String(Number(n.toPrecision(6)));

interface Drag {
  readonly index: number;
  readonly id: number;
  readonly view: MotionViewport;
  readonly inverse: DOMMatrixReadOnly;
  readonly start: DOMPointReadOnly;
  readonly t: number;
  readonly v: number;
}

function MotionCanvas({ spec, disabled, onChange }: Props): JSX.Element {
  const [drag, setDrag] = useState<Drag | null>(null);
  const view = drag?.view ?? motionViewport(spec.points);
  const x = (t: number): number => 35 + 336 * t / view.tMax;
  const y = (v: number): number => 16 + 142 * (view.yMax - v)/(view.yMax - view.yMin);
  const move = (e: PointerEvent<SVGSVGElement>): void => {
    if (disabled || !drag || e.pointerId !== drag.id) return;
    // 按下时固定坐标系。手指按在触摸热区边缘时，折点也只移动实际拖过的距离。
    const cursor = new DOMPoint(e.clientX, e.clientY).matrixTransform(drag.inverse);
    const t = drag.t + (cursor.x - drag.start.x) / 336 * view.tMax;
    const v = drag.v - (cursor.y - drag.start.y) / 142 * (view.yMax - view.yMin);
    onChange({ ...spec, points: dragMotionPoint(spec.points, drag.index, t, v) });
  };
  const end = (e: PointerEvent<SVGSVGElement>): void => {
    if (drag?.id === e.pointerId) setDrag(null);
  };
  return (
    <svg className="block max-h-60 w-full touch-none select-none rounded-sm border border-line bg-bg"
      viewBox="0 0 400 184" role="img" aria-label="运动图草稿，可拖动折点或修改下方数据"
      onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      data-testid="motion-editor-canvas">
      <path d={`M35 8V164M24 ${y(0)}H386`} fill="none" stroke="currentColor" strokeWidth="1" />
      <text x="8" y="14" fontSize="11" fill="currentColor">{spec.graphType === "v-t" ? "v" : "x"}</text>
      <text x="388" y={y(0) + 4} fontSize="11" fill="currentColor">t</text>
      <polyline points={spec.points.map(([t,v]) => `${x(t)},${y(v)}`).join(" ")}
        stroke="currentColor" strokeWidth="1.7" fill="none" />
      {spec.points.map(([t,v], index) => (
        <g key={`point-${spec.points.length}-${index}`} transform={`translate(${x(t)},${y(v)})`}>
          <circle r="5" className="fill-accent stroke-surface" strokeWidth="1.5" />
          <text x="8" y={y(v) < 30 ? 15 : -8} fontSize="11" fill="currentColor">{index+1}</text>
          <circle r="19" fill="transparent" className="cursor-grab active:cursor-grabbing"
            data-testid={`motion-point-${index}`}
            onPointerDown={e => {
              if (disabled || drag || !e.isPrimary) return;
              const svg = e.currentTarget.ownerSVGElement;
              const inverse = svg?.getScreenCTM()?.inverse();
              if (!svg || !inverse) return;
              svg.setPointerCapture(e.pointerId);
              const start = new DOMPoint(e.clientX, e.clientY).matrixTransform(inverse);
              setDrag({ index, id: e.pointerId, view, inverse, start, t, v });
            }}>
            <title>{`${t}, ${v}`}</title>
          </circle>
        </g>
      ))}
    </svg>
  );
}

export function MotionEditor({ spec, onChange, disabled, locked }: Props): JSX.Element {
  const analysis = analyzeMotion(spec);
  const velocity = spec.graphType === "v-t";
  function changePoint(index: number, coord: 0 | 1, next: number): void {
    onChange({ ...spec, points: spec.points.map(([t,v], i) =>
      i !== index ? [t,v] : coord === 0 ? [next,v] : [t,next]) });
  }
  return (
    <div className="grid min-w-0 gap-2" data-testid="figure-controls-p07">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 [&>label:first-child]:col-span-2 sm:[&>label:first-child]:col-span-1">
        <SelectParamInput<P07FigureSpec["graphType"]> label="图像类型" value={spec.graphType}
          options={[{value:"x-t",label:"位置 x-t"},{value:"v-t",label:"速度 v-t"}]}
          testId="figure-param-graph-type" disabled={disabled}
          onChange={type => onChange(switchMotionType(spec,type))} />
        <TextParamInput label="时间单位" value={spec.timeUnit} maxLength={8} placeholder="s"
          testId="motion-time-unit" disabled={disabled} onCommit={timeUnit => onChange({...spec, timeUnit})} />
        <TextParamInput label={velocity ? "速度单位" : "位置单位"} value={spec.valueUnit}
          maxLength={10} placeholder={velocity ? "m/s" : "m"} testId="motion-value-unit"
          disabled={disabled} onCommit={valueUnit => onChange({...spec, valueUnit})} />
      </div>
      <MotionCanvas spec={spec} disabled={disabled} onChange={onChange} />
      {spec.points.map(([t,v], i) => {
        const inserted = insertMotionPoint(spec.points,i);
        return (
          <div key={`row-${spec.points.length}-${i}`} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-end gap-1 sm:gap-2">
            <NumberParamInput label={`${i+1} · 时间`} value={t} min={0} max={LIMITS.motionTimeMax} step={0.1}
              testId={`motion-t-${i}`} disabled={disabled} onCommit={n => changePoint(i,0,n)} />
            <NumberParamInput label={velocity ? "速度" : "位置"} value={v} min={-LIMITS.motionValueMax}
              max={LIMITS.motionValueMax} step={0.1} testId={`motion-y-${i}`} disabled={disabled}
              onCommit={n => changePoint(i,1,n)} />
            <button type="button" className={ACTION} disabled={disabled || !inserted}
              aria-label={`在第 ${i+1} 点后插入折点`} data-testid={`motion-add-${i}`}
              onClick={() => inserted && onChange({...spec, points: inserted})}>插入</button>
            <button type="button" className={ACTION} disabled={disabled || spec.points.length <= LIMITS.motionPointsMin}
              aria-label={`删除第 ${i+1} 点`}
              onClick={() => onChange({...spec,points:spec.points.filter((_,j) => j!==i)})}>删除</button>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        {velocity && <CheckboxParamInput label="面积阴影" checked={!!spec.showArea}
          testId="figure-param-show-area" disabled={disabled || !!locked} onChange={showArea => onChange({...spec,showArea})} />}
        <CheckboxParamInput label="分段标注" checked={!!spec.annotateSegments}
          testId="figure-param-annotate-segments" disabled={disabled || !!locked}
          onChange={annotateSegments => onChange({...spec,annotateSegments})} />
      </div>
      {analysis && <details className="no-print text-sm text-ink" data-testid="motion-check">
        <summary className="cursor-pointer py-1 text-accent">教师验算 · 位移 {fmt(analysis.displacement)} {analysis.unit}，路程 {fmt(analysis.distance)} {analysis.unit}</summary>
        {analysis.segments.map(seg => (
          <p key={seg.start} className="my-1 text-xs tabular-nums text-muted">
            {fmt(seg.start)}–{fmt(seg.end)} {spec.timeUnit ?? "s"}　{velocity ? "加速度" : "速度"} {fmt(seg.slope)} {analysis.slopeUnit}，
            位移 {fmt(seg.displacement)} {analysis.unit}
            {seg.reversal !== undefined && `，${fmt(seg.reversal)} ${spec.timeUnit ?? "s"} 反向`}
          </p>
        ))}
      </details>}
    </div>
  );
}
