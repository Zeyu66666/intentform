import { hasSharedConditions } from "./review-shortcuts.ts";
import type { ReviewFinding, ReviewTask } from "./independent-review.ts";

function plain(text: string): string {
  return text.normalize("NFKC")
    .replace(/\\(?:dfrac|tfrac|frac)\s*\{([^{}]*)\}\s*\{([^{}]*)\}/gu, "($1)/($2)")
    .replace(/\\(?:mathrm|text|mathbf|operatorname)\s*\{([^{}]*)\}/gu, "$1")
    .replace(/\\(?:left|right|displaystyle|textstyle)(?![A-Za-z])/gu, "")
    .replace(/\\(?:quad|qquad)(?![A-Za-z])/gu, "")
    .replace(/\\[,;! ]/gu, "")
    .replace(/\\(?:leqslant|leq|le)(?![A-Za-z])/gu, "≤")
    .replace(/\\(?:geqslant|geq|ge)(?![A-Za-z])/gu, "≥")
    .replace(/\\(?:sim|thicksim)(?![A-Za-z])/gu, "~")
    .replace(/\\(?:Phi|phi)(?![A-Za-z])/gu, "Φ")
    .replace(/\\Omega(?![A-Za-z])/gu, "Ω")
    .replace(/\\(?:Delta|delta)(?![A-Za-z])/gu, "Δ")
    .replace(/\\times(?![A-Za-z])/gu, "×")
    .replace(/[{}$\s]/gu, "")
    .replace(/R_(\d+)/gu, "R$1");
}

const EXPLANATION = /解释|说明|分析|阐述|论证|证明|推导|理由|依据|原因|为什么|为何|画出|简述|写出[^，。；]{0,10}(?:过程|理由|依据|思路|关系|表达式)/u;
const TARGET_EXPLANATION = /解释|说明(?:理由|依据|原因|电路|原理|过程|关系)|阐述|论证|证明|推导|分析电路|电路分析|画出|写出[^，。；]{0,8}(?:过程|理由|依据|思路)/u;
const CIRCUIT_CHANGE = /开关|电键|刀闸|触点|切换|掷向|断开|接通|短接|改接|换接|换路|重接|变阻器|滑片|滑杆|电阻箱|可调电阻|电阻可调|阻值可调|旋钮|调节|调整|更换|替换|改变[^，。；]{0,8}(?:电路|接法|连接|电阻|阻值)|(?:电阻|阻值)[^，。；]{0,6}(?:变化|改变|增大|减小|变大|变小|可调|可变|换成|替换)/u;
const COIL_CHANGE = /线圈(?:发生)?(?:变化|改变)|线圈(?:的)?(?:匝数|面积|电阻|形状|位置|半径|长度|电感|材料)[^，。；]{0,16}(?:变化|改变|变为|改为|换成|变成|增大|减小|增加|减少|升高|降低|不同|可调|可变|调节|更换)|(?:匝数|面积|线圈电阻)[^，。；]{0,16}(?:变化|改变|变为|改为|换成|变成|增大|减小|增加|减少|不同|可调|可变|调节|更换)|(?:改变|调节|调整|更换|替换)[^，。；]{0,8}(?:线圈|匝数|面积)/u;
const MOTION = /导轨|导体棒|金属棒|切割|转动|旋转|翻转|平移|移动|加速|减速|运动|抽出|插入|伸缩|形变/u;
const HEAT = /焦耳热|热量|电热/u;

function asksAbsolute(text: string): boolean {
  if (/焦耳(?!热)|(?<![A-Za-z])[kM]?J(?![A-Za-z])/u.test(text)) return true;
  for (const sentence of text.split(/[。？?]/u)) {
    if (!HEAT.test(sentence) || !/(?<!要)求|计算|算出|确定|为多少|是多少|多大/u.test(sentence)) continue;
    if (!/(?:之比|比值|比例)/u.test(sentence)) return true;
    for (const match of sentence.matchAll(/(?<!要)求|计算|算出|确定/gu)) {
      const rest = sentence.slice(match.index);
      const heat = rest.search(HEAT);
      if (heat < 0) continue;
      const ratio = rest.search(/之比|比值|比例/u);
      if (ratio < 0 || heat > ratio) return true;
      const before = rest.slice(0, ratio), after = rest.slice(ratio);
      if (/(?:以及|并且|并求|再求|另求|同时求|分别求|，求|,求)/u.test(before)) return true;
      if (/(?:以及|并且|同时|再求|另求|并求)[^。？?]*(?:多少|多大|阻值|电阻|电流|电压|功率|热量|焦耳热|电热|电动势)/u.test(after)) return true;
    }
  }
  return false;
}

export function circuitShortcutFindings(task: ReviewTask): readonly ReviewFinding[] {
  const target = task.target;
  if (!target || (target.difficulty !== "comprehensive" && target.difficulty !== "advanced")) return [];
  if (hasSharedConditions(task) || task.hasFigure || task.item.image || /如图|图示|图中|见图|图所示|电路图/u.test(task.item.title)) return [];
  const text = plain(task.item.title);
  if (EXPLANATION.test(text) || TARGET_EXPLANATION.test(`${target.action} ${target.rubric ?? ""}`)) return [];
  if (!/线圈/u.test(text) || !/(?:磁通量|磁感应强度|磁场)/u.test(text) || !HEAT.test(text)) return [];
  if (!/(?:闭合回路|闭合电路|组成回路)/u.test(text) || !/电阻/u.test(text) || !/Ω/u.test(text)) return [];
  if (!/均匀(?:增加|增大|减小|减少|变化|上升|下降)|分段均匀/u.test(text)) return [];
  if (/二极管|电容|电感|自感(?!不计)|非线性|温度变化|电池|电源/u.test(text)) return [];
  if (CIRCUIT_CHANGE.test(text) || COIL_CHANGE.test(text) || MOTION.test(text) || asksAbsolute(text)) return [];
  const namedPeriods = /第一段(?:时间)?/u.test(text) && /第二段(?:时间)?/u.test(text);
  const ranges = text.match(/\d+(?:\.\d+)?(?:s|秒)(?:内|时|中|后|前)/gu) ?? [];
  if (!namedPeriods && ranges.length < 2) return [];

  const sentence = text.split(/[。？?]/u).filter(Boolean).reverse()
    .find(part => /(?:焦耳热|热量|电热)[^。；]*之比/u.test(part));
  if (!sentence) return [];
  const ask = Math.max(sentence.lastIndexOf("求"), sentence.lastIndexOf("则"));
  const goal = ask >= 0 ? sentence.slice(ask) : sentence;
  const labels = [...new Set([...goal.matchAll(/R\d+(?!\d)/gu)].map(match => match[0]))];
  const label = labels[0];
  if (labels.length !== 1 || !label) return [];
  const refs = goal.match(new RegExp(`${label}(?!\\d)`, "gu"))?.length ?? 0;
  const heats = goal.match(new RegExp(HEAT.source, "gu"))?.length ?? 0;
  const lead = goal.slice(0, goal.indexOf(label));
  const shared = refs === 1 && heats === 1 &&
    (/两段|前后两段|上述两段|全过程|整个过程/u.test(lead) ||
      /(?:内|中|段|时)(?:与|和)[^，。；]{0,40}(?:内|中|段|时)(?:的)?(?:电阻)?$/u.test(lead));
  const explicit = refs >= 2 && heats >= 2;
  if (!shared && !explicit) return [];

  return [{
    kind: "bypass",
    evidence: `固定电阻网络中，${label}在两段的电流都乘同一分流系数，回路总电阻与该系数在焦耳热之比中一起约去；只需比较各段感应电动势的平方乘以该段持续时间所得的乘积，无需计算各电阻值或分流。`,
    correction: `若保留综合度，可把第二段的观测对象换成阻值不同的电阻，或追加求某段${label}的焦耳热（单位 J）的小问，让总电阻和分流比真正参与计算；不要只删电阻数值，改后需重算。`,
  }];
}
