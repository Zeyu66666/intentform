import { compareExplicitFill, FILL_MODES, FILL_MODE_LABELS, type FillMode } from "@intentform/schema";

interface Props {
  readonly blanks: readonly string[];
  readonly modes: readonly FillMode[] | undefined;
  readonly onChange: (modes: readonly FillMode[]) => void;
}

export function FillModeFields({ blanks, modes, onChange }: Props): JSX.Element {
  return (
    <div className="grid min-w-0 gap-1">
      {blanks.map((blank, i) => {
        const mode = modes?.[i] ?? "text";
        const invalid = mode !== "text" && !compareExplicitFill(blank, blank, mode);
        return (
          <label key={`${i}-${blank}`} className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted">
            第 {i + 1} 空
            <select
              data-testid={`fill-mode-${i + 1}`}
              aria-label={`第 ${i + 1} 空判分方式`}
              aria-invalid={invalid}
              className="min-h-[44px] min-w-0 flex-1 rounded-sm border border-line bg-surface px-1 text-sm text-ink focus:ring-1 focus:ring-accent"
              value={mode}
              onChange={(event) => {
                const selected = FILL_MODES.find((key) => key === event.target.value);
                if (selected) onChange(blanks.map((_, n) => i === n ? selected : modes?.[n] ?? "text"));
              }}
            >
              {FILL_MODES.map((key) => <option key={key} value={key}>{FILL_MODE_LABELS[key]}</option>)}
            </select>
            {invalid && <span className="w-full text-danger">请检查第 {i + 1} 空的答案格式或切换判分方式</span>}
          </label>
        );
      })}
    </div>
  );
}
