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
