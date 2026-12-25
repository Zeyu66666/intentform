import type { BlueprintItemSpec } from "@intentform/schema";

type PaperTag =
  | "区间端点筛两根" | "固定轴参数平移" | "经营整数最优" | "单匝垂直磁通" | "磁铁靠近" | "恒速纯平方律" | "线性摩擦复合模型"
  | "转盘空载对照" | "双棒追及";

interface TagRule { readonly tag: PaperTag; readonly detects: (normalized: string) => boolean; }

const MAX_INSTRUCTION_LENGTH = 320;

function normalizeTitle(title: string): string {
  return title
    .replace(/²/g, "^2").replace(/[≤≥≠]/g, (op) => (op === "≤" ? "<=" : op === "≥" ? ">=" : "!="))
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\\(?:left|right|bigl|bigr|biggl|biggr)\b/g, "")
    .replace(/\\(?:dfrac|tfrac|cfrac)\b/g, "\\frac")
    .replace(/\\(?:mathrm|mathbf|mathit|mathsf|mathtt|text|textrm|textbf|mbox|operatorname|boldsymbol|vec|overrightarrow)\b/g, "")
    .replace(/\\(?:leqslant|leq|le)\b/g, "<=")
    .replace(/\\(?:geqslant|geq|ge)\b/g, ">=")
    .replace(/\\neq?\b/g, "!=")
    .replace(/\\perp\b/g, "⊥")
    .replace(/\\(?:in|isin)\b/g, "∈")
    .replace(/\\lt\b/g, "<")
    .replace(/\\gt\b/g, ">")
    .replace(/\\times\b/g, "×")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\(?:qquad|quad|enspace|thinspace)\b/g, "")
    .replace(/\\[,;:! ]/g, "")
    .replace(/[{}$]/g, "")
    .replace(/\s+/g, "");
}

const RULES: readonly TagRule[] = [
  { tag: "区间端点筛两根", detects: (s) =>
      /区间|∈|\[[^,\]]+,[^,\]]+[)\]]|\([^()]+,[^()]+\]|在\([^()]+,[^()]+\)(?:内|上|中)|(?:<=|<)[^,。；;?？]{1,16}(?:<=|<)/u.test(s) &&
      /根|零点|交点/u.test(s) &&
      /个数|恰有|仅有一|仅有|只有一|有两个|两(?:个)?不同|不同交点|所有可能|全部可能|取值范围|范围|唯一|没有遗漏|至少|至多/u.test(s),
  },
  { tag: "固定轴参数平移", detects: (s) =>
      /抛物线|二次函数|x\^2/u.test(s) &&
      /x\^2[+-](?:\d+(?:\.\d+)?)?x[+-][a-z]|\(x[+-]\d+(?:\.\d+)?\)\^2[+-][a-z]|固定轴|对称轴不变/u.test(s) &&
      /参数|求[^。？?]{0,24}[a-z](?:[+-][a-z])*|则[a-z](?:[+-][a-z])*(?:的)?(?:值|取值)|[a-z](?:的)?取值/u.test(s) &&
      /对称轴|轴为|固定轴|与x轴|和x轴|交点|零点|实根|两根|经过点|顶点|图象|图像/u.test(s),
  },
  { tag: "经营整数最优", detects: (s) =>
      /利润|盈利|获利|收益/u.test(s) &&
      /售价|定价|进价|成本|销量|销售|卖出|单价|每[本件份台套]/u.test(s) &&
      /整数|整元|整件|整份|整本|整台|取整/u.test(s) &&
      /最大|最多|最高|最优|最大化/u.test(s),
  },
  { tag: "单匝垂直磁通", detects: (s) =>
      /单匝|一匝|单圈|(?:^|[^0-9])1匝|n=1(?:\D|$)/u.test(s) &&
      /磁通量|磁通/u.test(s) &&
      /垂直|正交|⊥/u.test(s) &&
      /面积|磁场|磁感应强度/u.test(s),
  },
  { tag: "磁铁靠近", detects: (s) =>
      /磁铁|磁体|条形磁/u.test(s) &&
      /靠近|移近|接近|趋近|插入|挪近|落向|向[^。？?]{0,12}(?:线圈|圆环|金属环|线框|回路)[^。？?]{0,8}(?:运动|移动)/u.test(s) &&
      /线圈|圆环|金属环|导线环|线框|闭合回路/u.test(s),
  },
  { tag: "转盘空载对照", detects: (s) =>
      /铜盘|铝盘|金属盘|导体盘|圆盘|转盘/u.test(s) && /功率/u.test(s) &&
      /磁铁|磁极|磁场|电磁阻尼/u.test(s) && /空载|移去|移除|撤去|取下|无磁|关闭磁场|p_?0/u.test(s),
  },
  { tag: "双棒追及", detects: (s) =>
      /导轨/u.test(s) && /[两双二2](?:根|个)?(?:相同|不同|细直|细|金属|导体|的){0,6}[棒杆]/u.test(s) &&
      /相碰|追上|追及|间距最小|碰撞|相对速度/u.test(s),
  },
  { tag: "恒速纯平方律", detects: (s) =>
      !/另有|还受|叠加|一次项|截距|共同作用/u.test(s) &&
      /匀速|恒速|恒定速度|恒定速率|速度不变|速率不变|保持[^。？?]{0,8}(?:匀速|恒速|速度|速率)/u.test(s) &&
      /功率/u.test(s) &&
      /速度|速率/u.test(s) &&
      /电磁阻尼|感应电流|安培力|切割磁感线|进入磁场|磁场/u.test(s) &&
      /关系|正比|平方|v\^2|判断|解释|论证|数据|记录|实验|测得|图像|图象|拟合/u.test(s),
  },
  { tag: "线性摩擦复合模型", detects: (s) =>
      /摩擦|粘滞阻力|线性阻力/u.test(s) &&
      /功率/u.test(s) &&
      /速度|速率/u.test(s) &&
      /电磁阻尼|感应电流|安培力|磁场/u.test(s) &&
      /复合|叠加|共同作用|同时受|一次项|截距|之和|加上|另有|还受|额外做功/u.test(s),
  },
];

const ADVICE: Readonly<Record<PaperTag, string>> = {
  "区间端点筛两根": "让一根在内部，另一根需判断归属，避免两根恰为端点。",
  "固定轴参数平移": "可让对称轴随参数变化，需同时检查相切与端点。",
  "经营整数最优": "改做约束变动比较、方案评选或稳健性检验。",
  "单匝垂直磁通": "改用平行或斜置，核对夹角取法，保留原考点。",
  "磁铁靠近": "改为磁铁移远、侧移或线圈运动，比较受力与方向。",
  "恒速纯平方律": "尝试复合损耗或有效区间，不能由单个比值直接判定。",
  "线性摩擦复合模型": "尝试分段记录或边界失效，需要辨别而非直接拟合。",
  "转盘空载对照": "避开转盘和空载相减，改用不同控制条件检验两个初看都成立的模型。",
  "双棒追及": "改变运动约束或临界判据，避免再求双棒相碰距离。",
};

const HEADERS = [
  "【防重题】服从蓝图，冲突时以蓝图为准。仅用于命题，勿把设计策略告诉学生。对上卷结构改用多种不同设问与决策约束，勿只换数字、情境或写法。",
  "【命题去重】严格服从蓝图，仅供命题，勿向学生透露本提示。对上卷结构改用多种不同设问、条件与决策约束，勿只换数值、情境或LaTeX写法。",
  "【防重题】蓝图优先；仅用于命题，不向学生透露策略。对上卷结构改用多种不同设问与取舍约束，避免只换数字、背景或符号。",
  "【命题去重】以蓝图为准，仅作命题参考，勿向学生明示策略。对上卷结构变换设问目标、决策约束与论证要求，勿只换数据、情境或符号。",
] as const;

const EMPTY_HINTS = [
  "【防重题】服从蓝图，本卷轮换设问目标、条件呈现与决策约束，勿只换数值或情境；仅供命题，勿向学生透露策略。",
  "【命题去重】以蓝图为准，轮换提问方式、约束条件与证据要求，避免只改数字或LaTeX写法；仅供命题，勿向学生明示策略。",
  "【防重题】蓝图优先，改用不同设问和取舍约束，不能只换数据、背景或符号；本提示仅供命题，勿向学生透露策略。",
  "【命题去重】服从蓝图，轮换设问角度、决策约束与论证任务，避免只改数值或排版；仅供命题，策略勿告知学生。",
] as const;

function positiveModulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

export function paperProfile(titles: readonly string[]): string[] {
  const normalized = titles.map(normalizeTitle);
  return RULES.filter((rule) => normalized.some((title) => rule.detects(title))).map((rule) => rule.tag);
}

const TOPICS: Readonly<Record<PaperTag,RegExp>> = {
  "区间端点筛两根":/交点|数根|零点/u,
  "固定轴参数平移":/对称轴|平移|交点|抛物线/u,
  "经营整数最优":/利润|经营|进货|定价/u,
  "单匝垂直磁通":/磁通量/u,
  "磁铁靠近":/磁铁|磁体|磁极/u,
  "恒速纯平方律":/功率|辨模/u,
  "线性摩擦复合模型":/功率|辨模/u,
  "转盘空载对照":/功率|辨模/u,
  "双棒追及":/导轨|导体棒|金属棒/u,
};

// 只传与本批有关的既有标签。避免把上一卷的经验建议和本卷指定的设问同时当成硬要求。
export function previousTopics(profile: readonly string[], targets: readonly BlueprintItemSpec[]): string {
  const tags=RULES.map(r=>r.tag).filter(tag=>profile.includes(tag) &&
    targets.some(t=>TOPICS[tag].test([t.action,t.material].join(" "))));
  return tags.length ? "上卷涉及"+tags.join("、")+"。保留规定动作，改换证据或关键约束，不只换数字。" : "";
}

export function diversityInstruction(profile: readonly string[], variant: number, extended = true): string {
  const safeVariant = Number.isFinite(variant) ? Math.trunc(variant) : 0;
  const header = HEADERS[positiveModulo(safeVariant, HEADERS.length)] ?? HEADERS[0];
  const present = new Set(profile);
  if (!extended) {
    present.delete("转盘空载对照");
    present.delete("双棒追及");
  }
  const tags = RULES.map((rule) => rule.tag).filter((tag) => present.has(tag));
  if (tags.length === 0) {
    return EMPTY_HINTS[positiveModulo(safeVariant, EMPTY_HINTS.length)] ?? EMPTY_HINTS[0];
  }
  const start = positiveModulo(safeVariant, tags.length);
  let instruction = header;
  for (let step = 0; step < tags.length; step += 1) {
    const tag = tags[(start + step) % tags.length];
    if (tag === undefined) continue;
    const line = `\n${tag}：${ADVICE[tag]}`;
    if (instruction.length + line.length > MAX_INSTRUCTION_LENGTH) break;
    instruction += line;
  }
  return instruction;
}
