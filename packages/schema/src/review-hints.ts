import { deriveSolutionPath } from "./solution-paths.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";

function plain(text: string): string {
  return text.normalize("NFKC")
    .replace(/\\(?:mathrm|text|mathbf)\s*\{([^{}]*)\}/gu, "$1")
    .replace(/\\(?:left|right|displaystyle|textstyle)(?![A-Za-z])/gu, "")
    .replace(/\\(?:quad|qquad)(?![A-Za-z])/gu, " ")
    .replace(/\\(?:leqslant|leq|le)(?![A-Za-z])/gu, "≤")
    .replace(/\\(?:geqslant|geq|ge)(?![A-Za-z])/gu, "≥")
    .replace(/\\[,;! ]/gu, "")
    .replace(/[$]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function negated(text: string, index: number): boolean {
  return /(?:不(?:要|得|能|需|必|应|用|可)?|无需|无须|禁止|避免|切勿|勿)[^，,。.;；]{0,6}$/u
    .test(text.slice(Math.max(0, index - 14), index));
}

function quoted(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 8);
  const end = Math.min(text.length, index + length + 14);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

function finding(evidence: string, correction: string): readonly ReviewFinding[] {
  return [{ kind: "bypass", evidence, correction }];
}

const METHOD = /(?:法拉第电磁感应定律|感应电动势|楞次定律|闭合电路欧姆定律|欧姆定律|焦耳定律|动能定理|动量定理|动量守恒定律|机械能守恒定律|能量守恒定律|能量转化关系|能量关系|运动学公式|牛顿第二定律|牛顿运动定律|电荷守恒定律|元素守恒|电子守恒|求导|导数|单调性|单调区间|极值点|零点定理|辅助函数|数形结合|分离参数|参变分离|换元法|待定系数法|数学归纳法|反证法|放缩法|基本不等式|均值不等式|韦达定理|余弦定理|正弦定理|向量法|坐标法|微元法|控制变量法|等效替代法)/gu;

function methods(text: string): readonly string[] {
  return [...new Set([...text.matchAll(METHOD)].map(match => match[0]))];
}

function auxiliary(s: string): readonly ReviewFinding[] {
  const match = /(?:(?<!假)(?:构造|引入|设置?|设|令)|(?<!用)作)\s*(?:一个|适当的?|合适的?)?\s*(?:辅助|新)函数/u.exec(s);
  if (!match || negated(s, match.index)) return [];
  return finding(
    `题干以“${quoted(s, match.index, match[0].length)}”直接指定构造辅助函数，泄露了证明的关键媒介。`,
    "删除构造指令，只保留待证结论或待求目标，让学生自行选择辅助函数或等价方法。",
  );
}

function boundary(s: string): readonly ReviewFinding[] {
  const strong = /(?:(?:关键|分类|讨论的?|参数的?)\s*分界(?:点|线|值|位置)?|分界(?:点|值))\s*(?:为|是|取|选)\s*(?!(?:\s|什么|哪|多少|否|如何|怎样|几|不|何))[^，,。；;！？!?]{1,18}/u.exec(s);
  if (strong && !negated(s, strong.index)) {
    return finding(
      `题干以“${quoted(s, strong.index, strong[0].length)}”直接标出关键分界，提前暴露了分类位置。`,
      "删除分界值及分类提示，只保留条件与目标，要求学生自行找临界位置并说明无遗漏。",
    );
  }
  const marked = /(?:以|将|把|按|取|选)\s*[^，,。；;！？!?]{1,24}?\s*(?:为|作为|作)\s*(?:分类)?(?:分界|界)(?:点|线|界)?/u.exec(s);
  if (marked && !negated(s, marked.index)) {
    const around = s.slice(Math.max(0, marked.index - 8), marked.index + marked[0].length + 24);
    if (/分类|分情况|讨论|分[两三四五几][种类]/u.test(around)) {
      return finding(
        `题干以“${quoted(s, marked.index, marked[0].length)}”给出分类位置与指令，泄露了关键分界。`,
        "保留题设与待求目标，删除分界值和分类指令，让学生自行确定分类标准。",
      );
    }
  }
  const split = /(?:在\s*[^，,。；;！？!?]{1,24}?\s*两侧|(?:分别|分类|分情况)[^。；;！？!?]{0,48}?(?:≤|≥|<=|>=|<|>)[^。；;！？!?]{1,36}?(?:≤|≥|<=|>=|<|>)|(?:≤|≥|<=|>=|<|>)[^。；;！？!?]{1,36}?(?:≤|≥|<=|>=|<|>)[^。；;！？!?]{0,12}?(?:分别|分类|分情况))(?=[^。；;！？!?]{0,24}(?:讨论|分类|分情况|求解|证明))/u.exec(s);
  if (split && !negated(s, split.index)) {
    return finding(
      `题干以“${quoted(s, split.index, split[0].length)}”显式划分讨论区间，替学生完成了关键分类。`,
      "删除区间划分与讨论指令，保留原条件与目标，要求说明分类依据及完备性。",
    );
  }
  return [];
}

function route(s: string): readonly ReviewFinding[] {
  const directive = /(?:根据|依据|依照|按照|利用|运用|应用|使用|采用|结合|借助|通过|从(?!而)|由(?!于))\s*([^，,。；;！？!?]{1,72})/gu;
  for (const match of s.matchAll(directive)) {
    if (negated(s, match.index) || methods(match[1] ?? "").length < 2) continue;
    if (/任选|任一|二选一|选用其中|或任选/u.test(match[0])) continue;
    return finding(
      `题干以“${quoted(s, match.index, match[0].length)}”把多个规律或方法串成路线，提前暴露关键中间步骤。`,
      "删除规律与方法清单，只保留情境、已知量和待求目标，让学生自行选择并组织解决路径。",
    );
  }
  const ordered = /(?:首先|第一步|(?<!优)先)[^。！？!?]{1,110}/u.exec(s);
  if (ordered && /(?:再|然后|其次|接着|最后|第二步|第三步)/u.test(ordered[0]) &&
      methods(ordered[0]).length >= 2 && !negated(s, ordered.index)) {
    return finding(
      `题干以“${quoted(s, ordered.index, ordered[0].length)}”按顺序指定解题步骤，替代了学生选择策略与组织推导。`,
      "去掉分步指令，只保留已知条件与待求目标；如需分问，各问只提目标，不串联中间方法。",
    );
  }
  const listed = /(?:依次|按(?:照)?(?:以下|下列|如下)?(?:步骤|顺序)|分步(?:求解|推导|计算|完成)|步骤如下)[^。！？!?]{0,110}/u.exec(s);
  if (listed && methods(listed[0]).length >= 2 && !negated(s, listed.index)) {
    return finding(
      `题干以“${quoted(s, listed.index, listed[0].length)}”列出分步路线，提前暴露了关键方法顺序。`,
      "去掉步骤清单与顺序指令，改为只提出最终目标或彼此独立的小问，由学生自行规划步骤。",
    );
  }
  return [];
}

/** 仅根据学生题面和目标级别，保守识别压轴题题干中泄露关键路径的提示。 */
export function advancedHintFindings(task: ReviewTask, knownShortcut?: boolean): readonly ReviewFinding[] {
  if (task.target?.difficulty !== "advanced") return [];
  const title = task.item.title;
  if (knownShortcut ?? Boolean(deriveSolutionPath(title)?.shortcut)) return [];
  const s = plain(title);
  for (const check of [auxiliary, boundary, route]) {
    const found = check(s);
    if (found.length) return found;
  }
  return [];
}
