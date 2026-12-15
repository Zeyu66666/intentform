import { LIMITS } from "./constants.ts";

/** 缺省沿用旧版文本与数学记法比较。其余模式只对快照中明确指定的空生效。 */
export const FILL_MODES = ["text", "decimal", "signedDecimal", "rational", "reducedRational", "fraction", "simplestFraction", "radical", "simplestRadical", "quantity", "ratio", "simplestRatio"] as const;
export type FillMode = (typeof FILL_MODES)[number];

export const FILL_MODE_LABELS: Readonly<Record<FillMode, string>> = {
  text: "文本或数学记法",
  decimal: "数值相等，单位相同",
  signedDecimal: "数值相等，必须带正负号",
  rational: "等值分数或小数",
  fraction: "只收分数，允许等值写法",
  simplestFraction: "只收最简分数",
  reducedRational: "整数、小数或最简分数",
  radical: "等值实数根式",
  simplestRadical: "最简二次根式",
  quantity: "允许常用单位换算",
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
  const match = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?\s*([a-zA-ZμΩ°℃%‰\u4e00-\u9fff][a-zA-ZμΩ°℃·/²³\u4e00-\u9fff]*(?:\^-?\d+)?)?$/u.exec(text);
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

function coprime(left: bigint, right: bigint): boolean {
  let a = left < 0n ? -left : left;
  let b = right;
  while (b !== 0n) [a,b] = [b,a % b];
  return a === 1n;
}

function ratio(input: string, simplest: boolean): readonly [bigint, bigint] | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const match = /^(\d+)\s*[:：∶]\s*(\d+)$/u.exec(plain(input));
  if (!match?.[1] || !match[2]) return undefined;
  const left = BigInt(match[1]);
  const right = BigInt(match[2]);
  if (right === 0n) return undefined;
  if (simplest && !coprime(left,right)) return undefined;
  return [left, right];
}

interface Rational { readonly n: bigint; readonly d: bigint }

function rational(input: string): Rational | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const text = plain(input);
  const slash = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/u.exec(text);
  const tex = /^([+-]?)\\(?:d|t)?frac\{([+-]?\d+)\}\{([+-]?\d+)\}$/u.exec(text);
  if (slash || tex) {
    const n = BigInt(slash?.[1] ?? tex?.[2] ?? "0") * (tex?.[1] === "-" ? -1n : 1n);
    const d = BigInt(slash?.[2] ?? tex?.[3] ?? "0");
    return d === 0n ? undefined : { n, d };
  }
  const dec = decimal(text);
  if (!dec || dec.unit) return undefined;
  return dec.exponent >= 0 ? { n: scaled(dec, 0), d: 1n }
    : { n: dec.value, d: 10n ** BigInt(-dec.exponent) };
}

/** 允许整数、小数和既约分数，分母为正，拒绝未约分和保留 /1 的写法。 */
function reducedRational(input: string): Rational | undefined {
  const value = rational(input);
  if (!value) return undefined;
  const text = plain(input);
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(text)) return value;
  if (!/^(?:[+-]?\d+\s*\/\s*\d+|[+-]?\\(?:d|t)?frac\{-?\d+\}\{\d+\})$/u.test(text) ||
      /^[+-]\\(?:d|t)?frac\{-/u.test(text) || value.d <= 1n || !coprime(value.n, value.d)) return undefined;
  return value;
}

/** 明确要求分数时，不通过十进制回退。手机键盘的全角斜线只在独立的一空中处理。 */
function fraction(input: string): Rational | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const text = plain(input).replace(/／/gu, "/");
  if (!/^(?:[+-]?\d+\s*\/\s*[+-]?\d+|[+-]?\\(?:d|t)?frac\{[+-]?\d+\}\{[+-]?\d+\})$/u.test(text)
      || /^[+-]\\(?:d|t)?frac\{[+-]/u.test(text)) return undefined;
  return rational(text);
}

function simplestFraction(input: string): Rational | undefined {
  if (!fraction(input)) return undefined;
  return reducedRational(input.replace(/／/gu,"/"));
}

/** 只判一个实根号。根号内不能留平方因子，根号外的有理系数须约尽。 */
function simplestRadical(input: string): Rational | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const raw = plain(input).replace(/\\(?:,|;| )/gu, " ");
  if (/\d\s+\d/u.test(raw)) return undefined;
  const text = raw.replace(/\s/gu, "")
    .replace(/\\sqrt\{(\d+)\}|sqrt\((\d+)\)/gu, (_all, tex: string, ascii: string) => "√" + (tex ?? ascii))
    .replace(/^([+-]?)\\(?:d|t)?frac\{(\d*)√(\d+)\}\{(\d+)\}$/u,"$1$2√$3/$4")
    .replace(/^([+-]?)\\(?:d|t)?frac\{(\d+)\}\{(\d+)\}√/u,"$1$2/$3√");
  const root = /^([+-]?)(\d*)(?:\/(\d+))?√(\d+)(?:\/(\d+))?$/u.exec(text);
  if (!root || (root[3] && (!root[2] || root[5]))) return undefined;
  const n = BigInt(root[2] || "1"), d = BigInt(root[3] ?? root[5] ?? "1");
  const radicand = Number(root[4]);
  if (!n || !d || (d === 1n && (root[3] || root[5])) || !coprime(n,d) || radicand < 2 || radicand > LIMITS.simplifiedRadicandMax) return undefined;
  for (let i = 2; i*i <= radicand; i++) {
    if (radicand % (i*i) === 0) return undefined;
  }
  return { n: (root[1] === "-" ? -1n : 1n) * n*n * BigInt(radicand), d:d*d };
}

/** 仅处理一个实数平方根及有理系数。比较带符号的平方，不进行近似求值或脚本执行。 */
function signedSquare(input: string): Rational | undefined {
  if (input.length > LIMITS.numericInputMax) return undefined;
  const text = plain(input);
  // 对单根式的分母做定向展开，始终拒绝多项式、变量和近似值。
  const fraction = /^([+-]?)\\(?:d|t)?frac\{(\d*)\\sqrt\{(\d+)\}\}\{(\d+)\}$/u.exec(text)
    ?? /^([+-]?)(\d*)√(\d+)\/(\d+)$/u.exec(text);
  if (fraction) {
    const numerator = BigInt(fraction[2] || "1");
    const denominator = BigInt(fraction[4] ?? "0");
    if (!denominator) return undefined;
    return {
      n: (fraction[1] === "-" ? -1n : 1n) * numerator * numerator * BigInt(fraction[3] ?? "0"),
      d: denominator * denominator,
    };
  }
  const root = /^([+-]?)((?:\d+(?:\/\d+)?)?)\s*(?:√(\d+)|\\sqrt\{(\d+)\}|sqrt\((\d+)\)|\((\d+)\)\^\(1\/2\))$/u.exec(text);
  const power = /^([+-]?)(\d+)\^\(1\/2\)$/u.exec(text);
  const r = root ? rational(root[2] || "1") : power ? { n: 1n, d: 1n } : rational(text);
  if (!r) return undefined;
  const radicand = BigInt(root?.[3] ?? root?.[4] ?? root?.[5] ?? root?.[6] ?? power?.[2] ?? "1");
  const sign = (root?.[1] ?? power?.[1]) === "-" || r.n * r.d < 0n ? -1n : 1n;
  return { n: sign * radicand * r.n * r.n, d: r.d * r.d };
}

// 先对齐到同量纲的基准单位。m 与 M、m/s 与 m/s² 分开，带偏移量的温标不在范围内。
const UNIT_SCALE = new Map<string, readonly [string, number]>([
  ["km",["length",3]], ["m",["length",0]], ["cm",["length",-2]], ["mm",["length",-3]],
  ["千米",["length",3]], ["米",["length",0]], ["厘米",["length",-2]], ["毫米",["length",-3]],
  ["千克",["mass",3]], ["克",["mass",0]], ["毫克",["mass",-3]],
  ["kg",["mass",3]], ["g",["mass",0]], ["mg",["mass",-3]],
  ["L",["volume",0]], ["mL",["volume",-3]], ["m³",["volume",3]], ["cm³",["volume",-3]],
  ["V",["voltage",0]], ["kV",["voltage",3]], ["mV",["voltage",-3]],
  ["A",["current",0]], ["mA",["current",-3]], ["μA",["current",-6]],
  ["Ω",["resistance",0]], ["kΩ",["resistance",3]], ["MΩ",["resistance",6]],
  ["J",["energy",0]], ["kJ",["energy",3]], ["W",["power",0]], ["kW",["power",3]],
  ["s",["duration",0]], ["ms",["duration",-3]], ["m/s",["speed",0]], ["cm/s",["speed",-2]],
  ["秒",["duration",0]], ["毫秒",["duration",-3]], ["m/s²",["acceleration",0]], ["cm/s²",["acceleration",-2]],
  ["m²",["area",0]], ["cm²",["area",-4]], ["mm²",["area",-6]],
]);

function quantity(input: string): (Decimal & { readonly divisor: bigint }) | undefined {
  const dec = decimal(input);
  if (!dec) return undefined;
  // 1 km/h = 5/18 m/s，不能直接对浮点数四舍五入。
  switch (dec.unit) {
    case "km/h":
    case "千米/小时":
      return { ...dec, unit: "speed", value: dec.value * 5n, divisor: 18n };
    case "min":
    case "分钟":
      return { ...dec, unit: "duration", value: dec.value * 60n, divisor: 1n };
    case "h":
    case "小时":
      return { ...dec, unit: "duration", value: dec.value * 3600n, divisor: 1n };
  }
  const unit = UNIT_SCALE.get(dec.unit.replace("^2", "²").replace("^3", "³"));
  return unit && { ...dec, unit: unit[0], exponent: dec.exponent + unit[1], divisor: 1n };
}

export function compareExplicitFill(
  expected: string,
  input: string,
  mode: Exclude<FillMode, "text">,
): boolean {
  switch (mode) {
    case "rational":
    case "reducedRational":
    case "fraction":
    case "simplestFraction":
    case "simplestRadical":
    case "radical": {
      const parse = { rational, reducedRational, fraction, simplestFraction, simplestRadical, radical:signedSquare }[mode];
      const a = parse(expected);
      const b = parse(input);
      return !!a && !!b && a.n * b.d === b.n * a.d;
    }
    case "quantity": {
      const a = quantity(expected);
      const b = quantity(input);
      if (!a || !b || a.unit !== b.unit) return false;
      const exp = Math.min(a.exponent, b.exponent);
      return scaled(a, exp) * b.divisor === scaled(b, exp) * a.divisor;
    }
    case "signedDecimal":
    case "decimal": {
      const a = decimal(expected);
      const b = decimal(input);
      if (mode === "signedDecimal" &&
        (!/^[+-]/u.test(plain(expected)) || plain(expected)[0] !== plain(input)[0])) return false;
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
