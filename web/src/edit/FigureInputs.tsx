import { useEffect, useRef, useState } from "react";

const INPUT =
  "min-h-[36px] w-full rounded-sm border border-line bg-surface px-2 text-sm text-ink transition-colors focus:border-accent disabled:opacity-50";

const CHECKBOX_LABEL =
  "inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-sm border border-line bg-surface px-2 text-xs text-ink transition-colors hover:border-accent";

export interface SelectOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export function NumberParamInput({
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
  readonly step: number | "any";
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

export function SelectParamInput<T extends string>({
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

export function CheckboxParamInput({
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

export function TextParamInput({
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
