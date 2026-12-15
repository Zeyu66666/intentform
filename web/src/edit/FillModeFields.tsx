import { useState } from "react";
import {
  compareExplicitFill, compareFillAnswer, FILL_MODES, FILL_MODE_LABELS,
  fillInstructionsByBlank, fillModeCorrection, fractionAdvice, suggestFillModes, type FillMode,
} from "@intentform/schema";

interface Props {
  readonly stem: string;
  readonly blanks: readonly string[];
  readonly modes: readonly FillMode[] | undefined;
  readonly onChange: (modes: readonly FillMode[]) => void;
}

/** 教师本地试判，示例作答只在当前输入控件中保留。 */
function TryAnswer({ value, mode, index }: {
  readonly value: string; readonly mode: FillMode; readonly index: number;
}): JSX.Element {
  const [trial, setTrial] = useState("");
  const correct = compareFillAnswer([value], [trial], [mode]);
  return (
    <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted">
      第 {index + 1} 空
      <input
        className="min-h-[40px] min-w-0 flex-1 rounded-sm border border-line bg-surface px-2 text-sm text-ink"
        value={trial}
        aria-label={`第 ${index + 1} 空试判`}
        placeholder="输入另一种写法"
        onChange={(e) => setTrial(e.target.value)}
      />
      <span aria-live="polite" className={correct ? "text-accent" : "text-muted"}>
        {trial.trim() ? (correct ? "判对" : "判错") : ""}
      </span>
    </label>
  );
}

export function FillModeFields({ stem, blanks, modes, onChange }: Props): JSX.Element {
  const instructions = fillInstructionsByBlank(stem, blanks.length);
  const suggestions = suggestFillModes(stem, blanks);
  const choose = (index: number, selected: FillMode): void => {
    onChange(blanks.map((_, n) => index === n ? selected : modes?.[n] ?? "text"));
  };
  return (
    <div className="grid min-w-0 gap-1">
      {blanks.map((blank, i) => {
        const mode = modes?.[i] ?? "text";
        const instruction = instructions[i] ?? stem;
        const conflict = fractionAdvice(instruction,blank,mode) ?? fillModeCorrection(instruction,blank,mode);
        const suggestion = conflict ? conflict.mode : suggestions[i];
        const invalid = mode !== "text" && !compareExplicitFill(blank, blank, mode);
        return (
          <div key={`${i}-${blank}`} className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted">
            第 {i + 1} 空
            <select
              data-testid={`fill-mode-${i + 1}`}
              aria-label={`第 ${i + 1} 空判分方式`}
              aria-invalid={invalid}
              className="min-h-[44px] min-w-0 flex-1 rounded-sm border border-line bg-surface px-1 text-sm text-ink focus:ring-1 focus:ring-accent"
              value={mode}
              onChange={(event) => {
                const selected = FILL_MODES.find((key) => key === event.target.value);
                if (selected) choose(i, selected);
              }}
            >
              {FILL_MODES.map((key) => <option key={key} value={key}>{FILL_MODE_LABELS[key]}</option>)}
            </select>
            {invalid && <span className="w-full text-danger">请检查第 {i + 1} 空的答案格式或切换判分方式</span>}
            {conflict && <span className="w-full text-ink">{conflict.reason}</span>}
            {(mode === "text" || conflict) && suggestion && suggestion !== mode && (
              <button type="button" className="min-h-[36px] text-accent hover:underline"
                data-testid={`suggest-fill-${i + 1}`} onClick={() => choose(i, suggestion)}>
                采用建议 · {FILL_MODE_LABELS[suggestion]}
              </button>
            )}
          </div>
        );
      })}
      {blanks.length > 0 && blanks.every(b => b.trim()) && (
        <details className="text-xs text-muted" data-testid="try-fill">
          <summary className="cursor-pointer py-2 text-ink">试判其他写法</summary>
          <div className="grid gap-1">
            {blanks.map((value, index) =>
              <TryAnswer key={`${index}-${value}`} index={index} mode={modes?.[index] ?? "text"} value={value} />)}
          </div>
        </details>
      )}
    </div>
  );
}
