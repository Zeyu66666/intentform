import {
  blueprintSchema,
  FIELD_TYPE_LABELS,
  isFieldType,
  summarizeBlueprint,
  type FormBlueprint,
} from "@intentform/schema";

type PlanIssue = Extract<ReturnType<typeof blueprintSchema.safeParse>, { success: false }>["error"]["issues"][number];

const labels = new Map(Object.entries({
  title: "标题", kind: "用途", totalCount: "总题数", totalScore: "总分", sections: "章节",
  items: "逐题设置", knowledgePoints: "知识点", quotas: "题量要求", figurePlan: "配图计划",
  typeMix: "题型分布", difficultyMix: "难度分布", styleNotes: "出题风格", count: "题数",
  number: "题号", section: "所属章节", score: "分值", type: "题型", name: "名称",
  difficulty: "难度", action: "解题步骤", material: "材料要求", pitfall: "常见错因",
  rubric: "分步给分点", reason: "配图说明", templateHint: "配图类型", enabled: "配图选项",
}));

function locationOf(plan: FormBlueprint, [area, index]: PlanIssue["path"]): string {
  if (typeof index !== "number") return "";
  const position = index + 1;
  if (area === "items") {
    const n = plan.items?.[index]?.number;
    return n !== undefined && Number.isSafeInteger(n) && n > 0 ? `第 ${n} 题` : `逐题设置第 ${position} 项`;
  }
  if (area === "sections") return `第 ${position} 节`;
  if (area === "knowledgePoints") return `第 ${position} 个知识点`;
  if (area === "quotas") return `第 ${position} 项题量要求`;
  if (area === "figurePlan") return `第 ${position} 项配图计划`;
  return "";
}

function fieldName(path: PlanIssue["path"]): string {
  const key = String(path.at(-1));
  if (path[0] === "sections" && key === "title") return "章节标题";
  if (path[0] === "typeMix" && isFieldType(key)) return FIELD_TYPE_LABELS[key] + "题数";
  return labels.get(key) ?? labels.get(String(path[0])) ?? "出题计划";
}

// 只对程序产生的说明换词。引号中的章节、知识点名称属于教师输入。
export function planMessage(value: string, plan?: FormBlueprint): string {
  if (value.startsWith("主考点是")) {
    const [actual, expected] = value.slice(4).split("，规格要求");
    const known = (name: string | undefined) => plan?.knowledgePoints.some(point => point.name === name);
    const from = actual === "未填" ? "未填主考点" : known(actual) ? "主考点是" + actual : "主考点不在计划中";
    return known(expected) ? from + "，计划为" + expected : from + "，请核对考点";
  }
  if (value.startsWith("问卷没有分值语义")) return value.includes("totalScore")
    ? "问卷不计分，请将总分设为 0。" : "问卷不计分，请清空逐题设置。";
  if (value.startsWith("配额引用了") || value.startsWith("配图计划引用了")) return "请重新选择知识点";
  if (value.startsWith("同一个知识点与题型")) return "同一知识点和题型只需设置一次，请合并重复的题量要求";
  if (value.startsWith("同一个知识点只能")) return "同一知识点只需设置一次配图，请删除重复项";
  if (value.startsWith("配额要求「") && !plan?.knowledgePoints.some(point => value.startsWith("配额要求「" + point.name + " · "))) {
    return "有题量要求对应的知识点已删除，请重新选择知识点";
  }
  if (value.startsWith("测验") && value.includes("发布门禁")) {
    return "请至少安排一道单选、多选、填空或数值题，方便系统自动判分。";
  }
  return value.split(/(「[^」]*」)/gu).map((part, index) => index % 2 ? part : part
    .replace(/规格要求/gu, "计划为").replace(/逐题规格/gu, "逐题设置")
    .replace(/考点配额/gu, "各考点的题数").replace(/配额/gu, "指定题量")
    .replace(/字段格式|输出格式/gu, "填写内容").replace(/未通过校验/gu, "有误")
    .replace(/未得到完整规格/gu, "未能生成完整的逐题设置")
    .replace(/蓝图/gu, "出题计划").replace(/承诺/gu, "计划安排")
  ).join("");
}

function guidance(issue: PlanIssue, plan: FormBlueprint): string {
  const [area] = issue.path;
  const key = issue.path.at(-1);
  const label = fieldName(issue.path);
  if (issue.code === "custom") return planMessage(issue.message, plan);
  if (key === "knowledgePoint") return area === "items" ? "请重新选择主考点" : "请重新选择知识点";
  if (key === "id") return "请删除这个知识点后重新添加";
  if (issue.code === "too_big") {
    const max = String(issue.maximum);
    if (issue.type === "string") return label + "最多 " + max + " 个字";
    if (issue.type === "array") return label + "最多 " + max + " 项";
    return label + "不能超过 " + max;
  }
  if (issue.code === "too_small") {
    if (key === "action") return "请写清学生需要完成的步骤";
    if (key === "section") return "所属分节已删除，请重新选择";
    if (issue.type === "string") return "请填写" + label;
    if (issue.type === "array") return "请至少添加一项" + label;
    return label + "不能小于 " + String(issue.minimum);
  }
  if (issue.code === "invalid_type" && issue.expected === "integer") return label + "请填写整数";
  if (issue.code === "invalid_enum_value") return "请重新选择" + label;
  return "请检查" + label + "是否填写完整";
}

/** 同一次检查决定按钮能否使用、顶部摘要和逐项提示。模型重试仍使用原始检查结果。 */
export function reviewPlan(plan: FormBlueprint) {
  const parsed = blueprintSchema.safeParse(plan);
  if (parsed.success) return { summary: summarizeBlueprint(parsed.data), issues: [] };
  const issues = parsed.error.issues.map(issue => {
    const where = locationOf(plan, issue.path);
    const hint = guidance(issue, plan);
    return where && !hint.startsWith(where) ? where + "：" + hint : hint;
  });
  return { summary: issues[0] ?? "请检查出题计划", issues };
}
