import { LIMITS } from "./constants.ts";

/** 缺省沿用旧版文本与数学记法比较。其余模式只对教师明确指定的空生效。 */
export const FILL_MODES = ["text", "decimal", "ratio", "simplestRatio"] as const;
export type FillMode = (typeof FILL_MODES)[number];

export const FILL_MODE_LABELS: Readonly<Record<FillMode, string>> = {
  text: "文本或数学记法",
  decimal: "数值相等，单位相同",
  ratio: "等值整数比",
  simplestRatio: "最简整数比",
};

interface Decimal {
  readonly value: bigint;
  readonly exponent: number;
  readonly unit: string;
}

function plain(value: string): string {
  return value.trim().replace(/^\$([^$]+)\$$/u, "$1").trim().replace(/−/gu, "-");
}

// 只移除单位的排版命令，保留 SI 大小写、前缀、指数。禁止单位换算。
function decimal(input: string): Decimal | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const text = plain(input)
    .replace(/\\[,; ]/gu, " ")
    .replace(/\\(?:mathrm|text)\{([^{}]+)\}/gu, "$1")
    .replace(/\\%/gu, "%");
  const match = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?\s*([a-zA-ZμΩ°℃%‰\u4e00-\u9fff][a-zA-ZμΩ°℃·/²³]*(?:\^-?\d+)?)?$/u.exec(text);
  if (!match?.[2]) return undefined;
  const exponent = Number(match[3] ?? 0);
  if (Math.abs(exponent) > LIMITS.numericInputMax) return undefined;
  const [whole, fraction = ""] = match[2].split(".");
  return {
    value: BigInt((match[1] ?? "") + whole + fraction),
    exponent: exponent - fraction.length,
    unit: match[4] ?? "",
  };
}

function scaled(x: Decimal, exponent: number): bigint {
  return x.value * 10n ** BigInt(x.exponent - exponent);
}

/** 用十进制整数对齐小数点，避免 0.4 - 0.3 在容差 0.1 的边界上误判。 */
export function withinDecimalTolerance(expected: number, input: string, tolerance: number): boolean {
  const a = decimal(String(expected));
  const b = decimal(input);
  const limit = decimal(String(tolerance));
  if (!a || !b || b.unit !== "" || !limit || limit.value < 0n) return false;
  const exp = Math.min(a.exponent, b.exponent, limit.exponent);
  const diff = scaled(a, exp) - scaled(b, exp);
  return (diff < 0n ? -diff : diff) <= scaled(limit, exp);
}

function ratio(input: string, simplest: boolean): readonly [bigint, bigint] | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const match = /^(\d+)\s*[:：∶]\s*(\d+)$/u.exec(plain(input));
  if (!match?.[1] || !match[2]) return undefined;
  const left = BigInt(match[1]);
  const right = BigInt(match[2]);
  if (right === 0n) return undefined;
  if (simplest) {
    let a = left;
    let b = right;
    while (b !== 0n) [a, b] = [b, a % b];
    if (a !== 1n) return undefined;
  }
  return [left, right];
}

export function compareExplicitFill(
  expected: string,
  input: string,
  mode: Exclude<FillMode, "text">,
): boolean {
  switch (mode) {
    case "decimal": {
      const a = decimal(expected);
      const b = decimal(input);
      if (!a || !b || a.unit !== b.unit) return false;
      const exp = Math.min(a.exponent, b.exponent);
      return scaled(a, exp) === scaled(b, exp);
    }
    case "ratio":
    case "simplestRatio": {
      const a = ratio(expected, mode === "simplestRatio");
      const b = ratio(input, mode === "simplestRatio");
      return !!a && !!b && a[0] * b[1] === b[0] * a[1];
    }
  }
}
