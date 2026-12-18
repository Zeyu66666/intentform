import {
  assertNever,
  isAutoGradedType,
  type DifficultyLevel,
  type LlmReasoningEffort,
} from "@intentform/schema";

import type { PlannedBatchItem } from "./generate-batches.ts";

type GenerationCostMode = "quick" | "standard" | "full";

const COMPRESSED_EXPLANATION_INSTRUCTION =
  "压缩解析要求：严格保留原字段协议、NDJSON 输出及先 explanation 后 answer 的顺序，不增删字段。" +
  "每题只给一种最直接解法，避免多解法；同批避免重复题干或只换数字。" +
  "仅压缩 explanation 的冗余铺陈与自检旁白，必须保留推导核验（关键推导、代回、边界、单位），不省略关键步骤。" +
  "比例明确化：涉及比例须写清对应量、顺序及最简或单位要求。" +
  "题干与选项须避免答案泄露，不得提示或代做。";

const LENGTH_LIMITED_RETRY_INSTRUCTION =
  "上次输出被长度截断。请执行结构保全：保留题设全部约束、关键步骤及评分点，只压缩冗余叙述与重复推导，确保每题 JSON 完整闭合。";

const V14_COMPRESSED_INSTRUCTION =
  "压缩解析，保留原字段协议、NDJSON及先 explanation 后 answer；用最直接解法，只写关键推导与必要验算，不增删字段，勿复述题干。";

// 数学“图像/图象”可由解析式直接判断，只有显式看图、作图或配图才算图形依赖。
const V14_VISUAL_RISK =
  /上图|下图|左图|右图|如图|见图|图示|图中|图\s*[0-9一二三四五六七八九十甲乙丙丁]|图片|照片|示意图|电路图|光路图|装置图|实验图|实物图|受力(?:分析)?图|几何图|统计图|折线图|柱状图|条形图|饼图|散点图|直方图|分布图|曲线图|图表|流程图|结构图|配图|附图|读图|看图|识图|画出|绘制|作图|画图|作出[^，。；！？\n]{0,10}(?:图像|图象|图形|图线|草图)|(?:图形|图像|图象)依赖|(?:依赖|观察|读取)[^，。；！？\n]{0,4}(?:图像|图象)|(?:观察|所给|给出|依赖|结合|根据|依据|需要|使用|借助|参考|查看|阅读|识别|分析|利用)[^，。；！？\n]{0,8}(?:图形|图片|图表|配图)/u;
const V14_REASONING_RISK =
  /证明|求证|论证|论述|反证|证伪|开放(?:式|性)?(?:讨论|探究|作答|问题|题|任务)|自由讨论|小组讨论|课堂讨论|合作讨论|分组讨论|讨论交流|(?:展开|进行|组织|参与).{0,4}讨论|畅所欲言|(?:谈一谈|谈谈|说说).{0,16}(?:看法|认识|启示|理解|感受|收获)|(?:表达|交流|阐述).{0,8}(?:观点|看法)|言之有理即可|实验设计|实验探究|探究实验|探究活动|方案设计|设计(?:实验|方案|探究)|调查研究|研究性学习|撰写(?:报告|论文|短文)|作文|读后感|观后感/u;
const V14_NEGATED_RISK =
  /(?:无需|无须|不需要|不需|不要求|不依赖|不用|不要|不必|不提供|不附|不含|不带|勿|无)(?:任何)?(?:额外)?(?:配图|画图|作图|附图|图示|示意图|图表|图形|图片|读图|看图|画出|绘制|图线|草图|证明|讨论|实验设计|方案设计)/gu;

export function requiresFullReasoning(value: string): boolean {
  const text = value.replace(V14_NEGATED_RISK, "");
  return V14_VISUAL_RISK.test(text) || V14_REASONING_RISK.test(text);
}

function hasV14Risk(entry: PlannedBatchItem): boolean {
  const { spec } = entry;
  const text = [entry.sectionTitle, spec.knowledgePoint, spec.action, spec.material, spec.pitfall, spec.rubric]
    .filter((part): part is string => part !== undefined)
    .join("\n");
  return requiresFullReasoning(text);
}

function allowsDifficulty(mode: GenerationCostMode, difficulty: DifficultyLevel): boolean {
  switch (mode) {
    case "quick":
      return difficulty === "basic" || difficulty === "standard";
    case "standard":
      return difficulty === "basic";
    case "full":
      return false;
    default:
      return assertNever(mode);
  }
}

export function batchPolicy(
  config: {
    readonly reasoningEffort: LlmReasoningEffort;
    readonly costMode?: "quick" | "standard" | "full";
  },
  entries: readonly PlannedBatchItem[],
  attempt: number,
  lengthLimited = false,
  v14 = false,
): { reasoningEffort: LlmReasoningEffort; instruction: string; disableThinking?: boolean; reducedBatch?: true } {
  const unchanged = {
    reasoningEffort: config.reasoningEffort,
    instruction: "",
  };
  const costMode = config.costMode ?? "standard";
  if (
    lengthLimited &&
    attempt === 2 &&
    entries.length > 0 &&
    costMode !== "full" &&
    config.reasoningEffort !== "default"
  ) {
    return {
      reasoningEffort: "low",
      instruction: LENGTH_LIMITED_RETRY_INSTRUCTION,
    };
  }
  if (attempt !== 1 || costMode === "full" || entries.length === 0) return unchanged;

  const activeV14 = v14 && config.reasoningEffort !== "default";
  const eligible = entries.filter((entry) => {
    const { spec } = entry;
    return isAutoGradedType(spec.type) &&
      (activeV14
        ? spec.difficulty !== "advanced" && !hasV14Risk(entry)
        : allowsDifficulty(costMode, spec.difficulty));
  });
  if (!eligible.length) return unchanged;
  // 同批的复杂题保留原推理强度，只精简点名的客观题，不为分档新增请求。
  if (eligible.length < entries.length) return {
    ...unchanged,
    instruction:'仅对 '+eligible.map(e=>e.recommendedId).join('、')+' 精简解析，给一种解法与必要验算，勿复述题干。其余题保持完整推导和评分点。',
  };

  const disableThinking =
    costMode === "quick" &&
    config.reasoningEffort !== "default" &&
    entries.every(({ spec }) => spec.difficulty === "basic");
  return {
    reasoningEffort: config.reasoningEffort === "default" ? "default" : "low",
    instruction: activeV14 ? V14_COMPRESSED_INSTRUCTION : COMPRESSED_EXPLANATION_INSTRUCTION,
    ...(activeV14 ? { reducedBatch: true as const } : {}),
    ...(disableThinking ? { disableThinking: true } : {}),
  };
}
