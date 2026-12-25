import { DIFFICULTY_LABELS } from "@intentform/schema";

const labels=new Map(Object.entries({
  ...DIFFICULTY_LABELS,
  target:"命题目标","target.action":"目标考法","target.rubric":"预定评分点","target.difficulty":"目标难度",
  attempt:"独立解答","attempt.basis":"独立判档依据","attempt.level":"独立估计难度",
  "attempt.answers":"独立作答","attempt.solution":"独立解法","attempt.method":"独立解法",
  key:"参考答案",rubric:"评分点",action:"考查动作",fillModes:"逐空判分方式",
  simplestRatio:"最简整数比",ratio:"等值整数比",signedDecimal:"带符号数值",
}));

/** 仅处理中文复核意见中的字段字样。答案、数学表达式和原始记录保留原文。 */
export function reviewLanguage(text:string):string {
  if(!/[\u4e00-\u9fff]/u.test(text)) return text;
  return text.replace(/\$[^$\n]*\$|(?<![\\a-zA-Z0-9_.])([a-zA-Z]+(?:\.[a-zA-Z]+)?)(?![a-zA-Z0-9_.])/gu,
    (original:string,word?:string)=>word ? labels.get(word) ?? original : original);
}
