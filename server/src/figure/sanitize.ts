/**
 * 生成 SVG 的安全校验器（纵深防御，零第三方依赖）。
 *
 * 即使确定性引擎只输出受控白名单图元，路由出口仍统一过一遍字节级与结构级门禁，
 * 确保任何异常输出都不会携带脚本、事件处理器、外链资源或超限节点进入前端/光栅化管线。
 */

export const SVG_MAX_BYTES = 131_072; // 128 KiB
export const SVG_MAX_ELEMENTS = 800;

export type SvgValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

const FORBIDDEN_TAG_RE =
  /<\/?(?:script|foreignObject|iframe|object|embed|animate[A-Za-z]*|set)\b/iu;
const DOCTYPE_OR_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/iu;
const ELEMENT_OPEN_RE = /<[A-Za-z][A-Za-z0-9:_-]*(?=[\s/>])/gu;
const TAG_RE = /<[^>]+>/gu;
const EVENT_HANDLER_RE = /(?:^|[\s"'/])on[a-z]+\s*=/iu;
const JAVASCRIPT_SCHEME_RE = /javascript\s*:/iu;
const CSS_IMPORT_RE = /@import\b/iu;
const HREF_ATTR_RE = /(?:\bxlink:)?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/giu;
const CSS_URL_RE = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu;
const SAFE_INTERNAL_REF_RE = /^#[A-Za-z_][A-Za-z0-9_:-]*$/u;

export function validateGeneratedSvg(svg: string): SvgValidationResult {
  const trimmed = svg.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "SVG 内容为空" };
  }
  if (!/^<svg(?:\s|>)/iu.test(trimmed) || !/<\/svg>$/iu.test(trimmed)) {
    return { ok: false, reason: "SVG 必须以 <svg> 根标签起止" };
  }

  const bytes = Buffer.byteLength(svg, "utf8");
  if (bytes > SVG_MAX_BYTES) {
    return { ok: false, reason: `SVG 体积超限（${String(bytes)} > ${String(SVG_MAX_BYTES)} 字节）` };
  }

  if (DOCTYPE_OR_ENTITY_RE.test(svg)) {
    return { ok: false, reason: "SVG 禁止包含 DOCTYPE 或 XML ENTITY 声明" };
  }

  if (FORBIDDEN_TAG_RE.test(svg)) {
    return { ok: false, reason: "SVG 包含禁用标签（script/foreignObject/iframe/object/embed/animate/set）" };
  }

  if (JAVASCRIPT_SCHEME_RE.test(svg)) {
    return { ok: false, reason: "SVG 禁止包含 javascript: 协议" };
  }

  if (CSS_IMPORT_RE.test(svg)) {
    return { ok: false, reason: "SVG 禁止包含 @import 规则" };
  }

  const openTags = svg.match(ELEMENT_OPEN_RE);
  const elementCount = openTags === null ? 0 : openTags.length;
  if (elementCount > SVG_MAX_ELEMENTS) {
    return {
      ok: false,
      reason: `SVG 元素节点数超限（${String(elementCount)} > ${String(SVG_MAX_ELEMENTS)}）`,
    };
  }

  // 逐标签检查事件属性与 href/xlink:href（避免误伤 <text> 正文内容）
  const tags = svg.match(TAG_RE) ?? [];
  for (const tag of tags) {
    if (EVENT_HANDLER_RE.test(tag)) {
      return { ok: false, reason: "SVG 禁止包含内联事件处理器（on*=）" };
    }
    HREF_ATTR_RE.lastIndex = 0;
    let hrefMatch = HREF_ATTR_RE.exec(tag);
    while (hrefMatch !== null) {
      const target = (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "").trim();
      if (!SAFE_INTERNAL_REF_RE.test(target)) {
        return { ok: false, reason: `SVG 仅允许页内锚点引用（#id），拒绝 href="${target}"` };
      }
      hrefMatch = HREF_ATTR_RE.exec(tag);
    }
  }

  // 全文检查 url(...) 引用：仅允许页内 url(#id)
  CSS_URL_RE.lastIndex = 0;
  let urlMatch = CSS_URL_RE.exec(svg);
  while (urlMatch !== null) {
    const target = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? "").trim();
    if (!SAFE_INTERNAL_REF_RE.test(target)) {
      return { ok: false, reason: `SVG 仅允许页内 url(#id)，拒绝 url(${target})` };
    }
    urlMatch = CSS_URL_RE.exec(svg);
  }

  return { ok: true };
}
