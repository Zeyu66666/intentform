import {
  LIMITS, protectFigureAnswer, splitLinearPiece,
  type M01FigureSpec, type M02FigureSpec, type LinearPiece,
} from "@intentform/schema";
import { CheckboxParamInput, NumberParamInput } from "./FigureInputs";

type Plot = M01FigureSpec | M02FigureSpec;
interface Props {
  readonly spec: Plot;
  readonly stem: string;
  readonly disabled: boolean;
  readonly onChange: (next: Plot) => void;
}
const ACTION = "min-h-[36px] rounded-sm border border-line bg-surface px-2 text-xs hover:border-accent disabled:opacity-40";
const fmt = (v: number): string => String(Number(v.toPrecision(8)));

function Viewport({ spec, disabled, onChange }: Props): JSX.Element {
  const manual = spec.yMin !== undefined || spec.yMax !== undefined;
  const y = spec.templateId === "M02"
    ? spec.segments.flatMap(s => [s.k*(s.extendsLeft ? spec.xMin : s.xStart) + s.b,
      s.k*(s.extendsRight ? spec.xMax : s.xEnd) + s.b])
    : [spec.xMin,spec.xMax,-spec.b/(2*spec.a)].filter(x => x >= spec.xMin && x <= spec.xMax)
      .map(x => (spec.a*x + spec.b)*x + spec.c);
  const limit = LIMITS.plotYMax;
  const lo = Math.max(-limit, Math.min(limit-1,Math.floor(Math.min(0,...y))-1));
  const hi = Math.min(limit, Math.max(1-limit,Math.ceil(Math.max(0,...y))+1));
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {(["xMin","xMax"] as const).map(key =>
        <NumberParamInput key={key} label={key === "xMin" ? "横轴下限" : "横轴上限"}
          value={spec[key]} min={-LIMITS.plotXMax} max={LIMITS.plotXMax} step={1} disabled={disabled}
          testId={`figure-param-${key.toLowerCase()}`} onCommit={v => onChange({...spec,[key]:v})} />)}
      {manual && (["yMin","yMax"] as const).map(key =>
        <NumberParamInput key={key} label={key === "yMin" ? "纵轴下限" : "纵轴上限"}
          value={spec[key] ?? (key === "yMin" ? lo : hi)} min={-limit} max={limit} step={1} disabled={disabled}
          testId={`figure-param-${key.toLowerCase()}`} onCommit={v => onChange({...spec,[key]:v})} />)}
      <CheckboxParamInput label="自动纵轴" checked={!manual} testId="figure-auto-y" disabled={disabled}
        onChange={auto => onChange({...spec, yMin:auto ? undefined : lo, yMax:auto ? undefined : hi})} />
    </div>
  );
}

const marks = [
  ["showVertex", "顶点"], ["showAxisOfSymmetry","对称轴"], ["showRoots","零点"],
  ["showYIntercept","纵轴交点"], ["showCoordinates","标出坐标"],
] as const;

function ParabolaControls({ spec, stem, disabled, onChange }: Props & { readonly spec: M01FigureSpec }): JSX.Element {
  const vertex = -spec.b / (2*spec.a);
  const height = (spec.a*vertex + spec.b)*vertex + spec.c;
  return (
    <>
      <div className="grid grid-cols-3 gap-2">
        {(["a","b","c"] as const).map(key => {
          const limit = key === "a" ? LIMITS.parabolaAMax : LIMITS.parabolaTermMax;
          return <NumberParamInput key={key} label={key} value={spec[key]} min={-limit} max={limit} step={0.1}
            testId={`figure-param-${key}`} disabled={disabled} onCommit={v => onChange({...spec,[key]:v})} />;
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        {marks.map(([key,label]) => {
          const protectedSpec = protectFigureAnswer(stem, { ...spec, [key]:true })?.spec;
          const locked = protectedSpec?.templateId === "M01" && protectedSpec[key] === false;
          return <CheckboxParamInput key={key} label={label} checked={!locked && (spec[key] ?? true)}
            disabled={disabled || locked} testId={`figure-param-${key}`}
            onChange={checked => onChange({...spec,[key]:checked})} />;
        })}
      </div>
      {Number.isFinite(vertex) && Number.isFinite(height) && (
        <p data-testid="parabola-check" className="no-print m-0 text-xs tabular-nums text-muted">
          教师验算　顶点 ({fmt(vertex)}, {fmt(height)})　对称轴 x = {fmt(vertex)}
        </p>
      )}
    </>
  );
}

const parameters = [
  ["k","斜率 k"], ["b","截距 b"], ["xStart","左端 x"], ["xEnd","右端 x"],
] as const;

function Segments({ spec, disabled, onChange }: Props & { readonly spec: M02FigureSpec }): JSX.Element {
  const update = (i: number, change: Partial<LinearPiece>): void => {
    onChange({...spec,segments:spec.segments.map((s,j) => i === j ? {...s,...change} : s)});
  };
  return (
    <div className="grid min-w-0 gap-2">
      {spec.segments.map((s,i) => {
        const left = s.k*s.xStart + s.b, right = s.k*s.xEnd + s.b;
        const split = splitLinearPiece(spec,i);
        const id = i === 0 ? "figure-param-seg" : "figure-param-seg-"+(i+1);
        return (
          <fieldset key={`${id}-${spec.segments.length}`}
            data-testid={id} className="m-0 grid min-w-0 gap-2 rounded-sm border border-line px-2 pb-2">
            <legend className="px-1 text-xs font-medium tabular-nums text-ink">
              第 {i+1} 段　{s.extendsLeft ? "(−∞" : (s.startOpen ? "(" : "[") + s.xStart}, {s.extendsRight ? "+∞)" : s.xEnd + (s.endOpen ? ")" : "]")}
            </legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {parameters.map(([key,label]) => {
                if ((s.extendsLeft && key === "xStart") || (s.extendsRight && key === "xEnd")) return null;
                const limit = key === "k" ? LIMITS.linearSlopeMax : LIMITS.plotXMax;
                return <NumberParamInput key={key} label={label} value={s[key]}
                  min={-limit} max={limit} step={0.5} testId={id+"-"+key} disabled={disabled}
                  onCommit={v => update(i,{[key]:v})} />;
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!s.extendsLeft && <CheckboxParamInput label={`左端空心 · y = ${fmt(left)}`} checked={!!s.startOpen} disabled={disabled}
                testId={id+"-start-open"} onChange={startOpen => update(i,{startOpen})} />}
              {!s.extendsRight && <CheckboxParamInput label={`右端空心 · y = ${fmt(right)}`} checked={!!s.endOpen} disabled={disabled}
                testId={id+"-end-open"} onChange={endOpen => update(i,{endOpen})} />}
              <div className="ml-auto flex gap-1">
                <button type="button" className={ACTION} disabled={disabled || !split}
                  data-testid={id+"-split"} onClick={() => { if (split) onChange(split); }}>拆分</button>
                <button type="button" className={ACTION} disabled={disabled || spec.segments.length === 1}
                  data-testid={id+"-remove"} onClick={() =>
                    onChange({...spec, segments:spec.segments.filter((_,j) => j !== i)})}>删除</button>
              </div>
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

export function FunctionEditor(props: Props): JSX.Element {
  const { spec } = props;
  return (
    <div className="grid min-w-0 gap-2" data-testid={`figure-controls-${spec.templateId.toLowerCase()}`}>
      {spec.templateId === "M01"
        ? <ParabolaControls {...props} spec={spec} />
        : <Segments {...props} spec={spec} />}
      <Viewport {...props} />
    </div>
  );
}
