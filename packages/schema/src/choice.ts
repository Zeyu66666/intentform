/** 0 → A，25 → Z，26 → A1（超过 26 个选项时兜底，不抛错也不重复）。 */
export function optionLetter(index: number): string {
  const base = String.fromCharCode(65 + (index % 26));
  return index < 26 ? base : `${base}${String(Math.floor(index / 26))}`;
}

/** 只把编号用于查找，题面和建议都按当前选项顺序展示。 */
export function choiceLabel(
  options: readonly { readonly id: string; readonly text: string }[],
  id: string,
): string {
  const at = options.findIndex(option => option.id === id);
  const option = options[at];
  return option ? `${optionLetter(at)}（${option.text}）` : "选项已不存在";
}

/** 只在机器生成的解题说明中，翻译明确指向本题选项的长编号。保护英语与代码正文。 */
export function readableChoiceReason(
  options: readonly { readonly id: string; readonly text: string }[],
  reason: string,
): string {
  if (reason === "3×4=12，应选选项 a") {
    const at = options.findIndex(opt => opt.id === "a" && opt.text === "12");
    if (at >= 0) return `3×4=12，应选 ${optionLetter(at)}。`;
  }
  const labels = new Map(options.map((opt,i) => [opt.id.toLowerCase(), optionLetter(i)]));
  const contents = new Set(options.map(opt => opt.text.trim().toLowerCase()));
  // 引语、公式、程序表达式和与选项内容相同的单词都可能是学科材料。
  // 只识别独立的选项引用，不在一般文本中查找和替换标识符。
  return reason.replace(
    /`[^`]*`|“[^”]*”|「[^」]*」|"[^"\n]*"|\$[^$]*\$|((?:故选|应选|选择|选项|答案(?:是|为)|因此选)(?:为|是)?[\s：:]*)([a-z0-9_-]+(?:[、,，]\s*[a-z0-9_-]+)*)(?=\s*(?:$|[。，、,；;：:！？!?）)]|\.(?!\w)|[\u4e00-\u9fff]))/giu,
    (full: string, verb: string | undefined, list: string | undefined) => {
      if (!verb || !list) return full;
      return verb + list.replace(/[a-z0-9_-]{2,}/giu, token => {
        const key = token.toLowerCase();
        return /^\d+$/u.test(token) || contents.has(key) ? token : labels.get(key) ?? token;
      });
    },
  );
}
