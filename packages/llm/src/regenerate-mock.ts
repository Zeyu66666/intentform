import { assertNever, formItemSchema, type FormKind, type DifficultyLevel } from "@intentform/schema";
import type { ResolvedRegenerateTarget } from "./regenerate-targets.ts";

function defaultBloomFor(difficulty: DifficultyLevel | undefined): "remember" | "understand" | "apply" | "analyze" | "evaluate" {
  switch (difficulty) {
    case "basic":
      return "understand";
    case "standard":
      return "apply";
    case "comprehensive":
      return "analyze";
    case "advanced":
      return "evaluate";
    default:
      return "apply";
  }
}

/** 离线 mock 路径：严格按目标题型/分值/考点/问卷语义产出合法题，供单测与离线演示闭环。 */
export function mockRegenerateTarget(
  target: ResolvedRegenerateTarget,
  kind: FormKind,
  mode: "single" | "missing",
): ReturnType<typeof formItemSchema.parse> {
  const kpId = target.knowledgePoint ?? "kp_general";
  const kpLabel = target.knowledgePointName ?? kpId;
  const numLabel = target.number === undefined ? "" : `第 ${String(target.number)} 题`;
  const tag = mode === "single" ? "重生成" : "补齐";
  const stemPrefix = `${numLabel}${numLabel === "" ? "" : " · "}${kpLabel}（${tag}）`;
  const bloom = defaultBloomFor(target.difficulty);
  const score = target.score ?? 5;

  if (kind === "survey") {
    switch (target.type) {
      case "single":
        return formItemSchema.parse({
          type: "single",
          id: target.id,
          title: `${stemPrefix}：你对本节掌握程度如何？`,
          required: true,
          options: [
            { id: "a", text: "完全掌握" },
            { id: "b", text: "基本掌握" },
            { id: "c", text: "还需巩固" },
          ],
        });
      case "multi":
        return formItemSchema.parse({
          type: "multi",
          id: target.id,
          title: `${stemPrefix}：你希望重点复习哪些内容？`,
          required: true,
          options: [
            { id: "a", text: "基础概念" },
            { id: "b", text: "典型例题" },
            { id: "c", text: "综合应用" },
          ],
        });
      case "fill":
        return formItemSchema.parse({
          type: "fill",
          id: target.id,
          title: `${stemPrefix}：请写出你的核心疑问 ____。`,
          required: true,
        });
      case "number":
        return formItemSchema.parse({
          type: "number",
          id: target.id,
          title: `${stemPrefix}：你本周预计投入多少分钟复习？`,
          required: true,
        });
      case "scale":
        return formItemSchema.parse({
          type: "scale",
          id: target.id,
          title: `${stemPrefix}：请为当前难度评分`,
          required: true,
          min: 1,
          max: 5,
          labels: ["偏易", "偏难"],
        });
      case "short":
        return formItemSchema.parse({
          type: "short",
          id: target.id,
          title: `${stemPrefix}：请简述你的建议`,
          required: false,
        });
      default:
        return assertNever(target.type);
    }
  }

  switch (target.type) {
    case "single":
      return formItemSchema.parse({
        type: "single",
        id: target.id,
        title: `${stemPrefix}：设 $f(x)=x^2-2x+3$，则 $f(1)$ 的值为`,
        required: true,
        score,
        bloom,
        knowledgePoint: kpId,
        options: [
          { id: "a", text: "$2$" },
          { id: "b", text: "$3$" },
          { id: "c", text: "$4$" },
          { id: "d", text: "$5$" },
        ],
        explanation: "直接代入 $x=1$ 得 $f(1)=1-2+3=2$，对应选项 a。",
        answer: "a",
      });
    case "multi":
      return formItemSchema.parse({
        type: "multi",
        id: target.id,
        title: `${stemPrefix}：关于函数 $g(x)=x^2-4$，下列说法正确的是`,
        required: true,
        score,
        bloom,
        knowledgePoint: kpId,
        options: [
          { id: "a", text: "图像关于 $y$ 轴对称" },
          { id: "b", text: "最小值为 $-4$" },
          { id: "c", text: "在 $(0,+\\infty)$ 上单调递减" },
        ],
        explanation: "偶函数关于 $y$ 轴对称且在 $x=0$ 处取最小值 $-4$，故正确选项为 a、b。",
        answer: ["a", "b"],
      });
    case "fill":
      return formItemSchema.parse({
        type: "fill",
        id: target.id,
        title: `${stemPrefix}：若 $2x+1=7$，则 $x=$ ____。`,
        required: true,
        score,
        bloom,
        knowledgePoint: kpId,
        explanation: "由 $2x=6$ 得 $x=3$。",
        answer: ["3"],
      });
    case "number":
      return formItemSchema.parse({
        type: "number",
        id: target.id,
        title: `${stemPrefix}：求 $3^2+4^2$ 的算术平方根。`,
        required: true,
        score,
        bloom,
        knowledgePoint: kpId,
        explanation: "计算得 $\\sqrt{9+16}=5$。",
        answer: { value: 5, tolerance: 0 },
      });
    case "scale":
      return formItemSchema.parse({
        type: "scale",
        id: target.id,
        title: `${stemPrefix}：自评掌握度`,
        required: true,
        min: 1,
        max: 5,
      });
    case "short":
      return formItemSchema.parse({
        type: "short",
        id: target.id,
        title: `${stemPrefix}：已知二次函数 $f(x)=x^2-2ax+1$，试讨论其在区间 $[0,2]$ 上的最小值。`,
        required: true,
        score,
        bloom,
        knowledgePoint: kpId,
        explanation: `参考答案与评分要点（满分 ${String(score)} 分）：写出对称轴 $x=a$ 并按 $a\\le 0$、$0<a<2$、$a\\ge 2$ 分三类讨论求得最小值。`,
      });
    default:
      return assertNever(target.type);
  }
}
