import { expect, it } from "vitest";
import { compareFillAnswer } from "./verify.ts";

it.each([
  ["1 mA", "1 MA"], ["1 mA", "1 ma"], ["1 Pa", "1 pA"], ["mW", "MW"],
  ["CO", "Co"], ["Fe", "FE"], ["KOH", "koh"], ["NaCl", "NACL"], ["NaCl", "nacl"], ["MPa", "mpa"], ["CuSO4", "CUSO4"],
  ["Fe + CuSO4 = FeSO4 + Cu", "FE + CuSO4 = FeSO4 + Cu"],
  ["$\\mathrm{Fe}$", "FE"], ["A+B", "a+b"], ["\\Delta", "\\delta"],
  ["\\frac{2}{3}^{2}", "2/3^2"], ["2\\frac{1}{3}", "21/3"],
  ["\\frac{1}{2}\\frac{3}{4}", "1/23/4"], ["x^{2}3", "x^{23}"],
  ["x_{2}3", "x_{23}"], ["\\frac{1}{2}3", "1/23"], ["2/\\frac{3}{4}", "2/3/4"],
])("区分 %s 和 %s", (a, b) => {
  expect(compareFillAnswer([a], [b])).toBe(false);
  expect(compareFillAnswer([b], [a])).toBe(false);
});

it.each([
  ["Hello World", "hello world"], ["hello", "HELLO"], ["HELLO", "hello"], ["ABC", "abc"], ["China", "china"],
  ["$\\mathrm{Fe}$", "Fe"], ["$1\\,\\mathrm{mA}$", "1 mA"],
  ["\\frac{2}{3}^{2}", "(2/3)^2"], ["\\dfrac{A+B}{C}", "(A+B)/C"],
  ["$\\frac{a}{b}$", "a/b"], ["\\frac{\\sqrt{6}}2", "√6/2"],
  ["x^{23}", "x^23"], ["\\frac12+\\frac34", "1/2+3/4"],
])("保留等价写法 %s 和 %s", (a, b) => {
  expect(compareFillAnswer([a], [b])).toBe(true);
});

it("显式单位换算保留，数值模式仍区分单位", () => {
  expect(compareFillAnswer(["1 mA"], ["0.001 A"], ["quantity"])).toBe(true);
  expect(compareFillAnswer(["1 mA"], ["1 MA"], ["decimal"])).toBe(false);
});
