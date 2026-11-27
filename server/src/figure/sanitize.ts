/**
 * 生成 SVG 的安全校验器（纵深防御，零第三方依赖）。
 *
 * 即使确定性引擎只输出受控白名单图元，路由出口仍统一过一遍字节级与词法/结构级门禁，
 * 确保任何异常输出都不会携带脚本、事件处理器、外链资源、命名空间伪装标签或 CSS 转义绕过进入前端/光栅化管线。
 */

export const SVG_MAX_BYTES = 131_072; // 128 KiB
export const SVG_MAX_ELEMENTS = 800;

export type SvgValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export interface ScannedSvgTag {
  readonly raw: string;
  readonly name: string;
  readonly localName: string;
  readonly isClosing: boolean;
  readonly isSelfClosing: boolean;
  readonly attrs: string;
}

export type ScanSvgTagsResult =
  | { readonly ok: true; readonly tags: readonly ScannedSvgTag[] }
  | { readonly ok: false; readonly reason: string };

interface ScannedAttribute {
  readonly name: string;
  readonly localName: string;
  readonly value: string;
}

const FORBIDDEN_LOCAL_NAMES = new Set<string>([
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  "set",
]);

const DOCTYPE_OR_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/iu;
const EVENT_HANDLER_NAME_RE = /^on[a-z]+$/iu;
const BAD_NUMERIC_ATTR_TOKEN_RE = /(?:^|[\s,(-])(?:NaN|Infinity)\b/u;
const JAVASCRIPT_SCHEME_RE = /javascript\s*:/iu;
const CSS_IMPORT_RE = /@import\b/iu;
const CSS_URL_RE = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/giu;
const SAFE_INTERNAL_REF_RE = /^#[A-Za-z_][A-Za-z0-9_:-]*$/u;
const TAG_NAME_RE = /^([A-Za-z_][A-Za-z0-9:._-]*)(?:[\s/]|$)/u;
const CSS_ESCAPE_RE = /\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n])?|\\([^\r\n])/gu;
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//gu;
const XML_ENTITY_RE = /&(?:#(\d+);?|#[xX]([0-9a-fA-F]+);?|(amp|lt|gt|quot|apos);)/gu;
const MAX_SURFACE_DECODE_ROUNDS = 4;

function extractLocalName(qualifiedName: string): string {
  const colonIdx = qualifiedName.lastIndexOf(":");
  const local = colonIdx >= 0 ? qualifiedName.slice(colonIdx + 1) : qualifiedName;
  return local.toLowerCase();
}

function isForbiddenTagLocalName(localName: string): boolean {
  return FORBIDDEN_LOCAL_NAMES.has(localName) || localName.startsWith("animate");
}

function safeCodePoint(codePoint: number): string {
  if (
    !Number.isFinite(codePoint) ||
    codePoint <= 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return "\uFFFD";
  }
  return String.fromCodePoint(codePoint);
}

/**
 * 解码 XML 字符实体（十进制 `&#NNN;`、十六进制 `&#xHHH;` 与五大命名实体）。
 *
 * 用于拦截 `u&#114;l(...)`、`u&#x72;l(...)`、`@&#105;mport` 及双重编码绕过。
 */
export function decodeXmlEntities(text: string): string {
  return text.replace(
    XML_ENTITY_RE,
    (
      _match,
      decimal: string | undefined,
      hex: string | undefined,
      named: string | undefined,
    ) => {
      if (decimal !== undefined) {
        return safeCodePoint(Number.parseInt(decimal, 10));
      }
      if (hex !== undefined) {
        return safeCodePoint(Number.parseInt(hex, 16));
      }
      switch (named) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default:
          return "";
      }
    },
  );
}

/**
 * 解码 CSS 转义序列（`\HHHHHH[ \t\r\n]?` 十六进制码点转义与 `\X` 字面转义）。
 *
 * 用于拦截 `u\72l(https://evil)`、`@\69mport`、`\6a avascript:` 等 CSS 词法绕过。
 */
export function decodeCssEscapes(text: string): string {
  return text.replace(
    CSS_ESCAPE_RE,
    (_match, hex: string | undefined, literal: string | undefined) => {
      if (hex !== undefined) {
        return safeCodePoint(Number.parseInt(hex, 16));
      }
      return literal ?? "";
    },
  );
}

/**
 * 引号感知的 SVG 状态机标签扫描器。
 *
 * 在 `<...>` 标签内部进入 `"..."` 或 `'...'` 属性字符串时忽略其中的 `>` 与 `<`，
 * 防止 `<rect title=">" onclick="x"/>` 通过属性值内尖括号提前截断标签逃逸事件与属性审查；
 * 对未闭合尖括号、未闭合引号、未闭合注释/CDATA/PI 均报错拒绝。
 */
export function scanSvgTags(svg: string): ScanSvgTagsResult {
  const tags: ScannedSvgTag[] = [];
  const len = svg.length;
  let i = 0;

  while (i < len) {
    const openIdx = svg.indexOf("<", i);
    if (openIdx === -1) break;

    // 1. XML 注释 <!-- ... -->
    if (svg.startsWith("<!--", openIdx)) {
      const endIdx = svg.indexOf("-->", openIdx + 4);
      if (endIdx === -1) {
        return { ok: false, reason: "SVG 包含未闭合的 XML 注释" };
      }
      i = endIdx + 3;
      continue;
    }

    // 2. CDATA 段 <![CDATA[ ... ]]>
    if (svg.startsWith("<![CDATA[", openIdx)) {
      const endIdx = svg.indexOf("]]>", openIdx + 9);
      if (endIdx === -1) {
        return { ok: false, reason: "SVG 包含未闭合的 CDATA 段" };
      }
      i = endIdx + 3;
      continue;
    }

    // 3. XML 处理指令 <? ... ?>
    if (svg.startsWith("<?", openIdx)) {
      const endIdx = svg.indexOf("?>", openIdx + 2);
      if (endIdx === -1) {
        return { ok: false, reason: "SVG 包含未闭合的处理指令" };
      }
      i = endIdx + 2;
      continue;
    }

    // 4. 其他声明 <! ... >（DOCTYPE/ENTITY 另由专门规则拦截）
    if (svg.startsWith("<!", openIdx)) {
      let quote: '"' | "'" | null = null;
      let j = openIdx + 2;
      while (j < len) {
        const ch = svg[j];
        if (quote !== null) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          break;
        }
        j += 1;
      }
      if (j >= len) {
        return { ok: false, reason: "SVG 包含未闭合的声明标签" };
      }
      i = j + 1;
      continue;
    }

    // 5. 普通起止/自闭合标签 <tag ...> 或 </tag>
    let quote: '"' | "'" | null = null;
    let j = openIdx + 1;
    let foundClose = false;

    while (j < len) {
      const ch = svg[j];
      if (quote !== null) {
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "<") {
        return { ok: false, reason: "SVG 标签存在未闭合尖括号或非法嵌套 '<'" };
      } else if (ch === ">") {
        foundClose = true;
        break;
      }
      j += 1;
    }

    if (!foundClose || quote !== null) {
      return { ok: false, reason: "SVG 包含未闭合的尖括号标签或属性引号" };
    }

    const raw = svg.slice(openIdx, j + 1);
    const inner = svg.slice(openIdx + 1, j);
    const isClosing = inner.startsWith("/");
    const body = isClosing ? inner.slice(1) : inner;

    const nameMatch = TAG_NAME_RE.exec(body);
    if (nameMatch === null || nameMatch[1] === undefined) {
      return { ok: false, reason: `SVG 标签名格式无效：${raw.slice(0, 32)}` };
    }

    const name = nameMatch[1];
    const localName = extractLocalName(name);
    if (localName.length === 0) {
      return { ok: false, reason: `SVG 标签本地名为空：${name}` };
    }

    const afterName = body.slice(name.length);
    const isSelfClosing = !isClosing && /\/\s*$/u.test(afterName);
    const attrs = isSelfClosing ? afterName.replace(/\/\s*$/u, "") : afterName;

    tags.push({
      raw,
      name,
      localName,
      isClosing,
      isSelfClosing,
      attrs,
    });

    i = j + 1;
  }

  return { ok: true, tags };
}

/** 引号感知的标签属性词法扫描器，确保属性边界不被字符串内部符号干扰。 */
function scanTagAttributes(attrs: string): readonly ScannedAttribute[] {
  const result: ScannedAttribute[] = [];
  const len = attrs.length;
  let i = 0;

  while (i < len) {
    // 跳过空白与多余斜杠分隔符
    while (i < len) {
      const ch = attrs[i];
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "/") {
        i += 1;
      } else {
        break;
      }
    }
    if (i >= len) break;

    const nameStart = i;
    while (i < len) {
      const ch = attrs[i];
      if (
        ch === "=" ||
        ch === " " ||
        ch === "\t" ||
        ch === "\r" ||
        ch === "\n" ||
        ch === "\f" ||
        ch === "/"
      ) {
        break;
      }
      i += 1;
    }

    const name = attrs.slice(nameStart, i);
    if (name.length === 0) {
      i += 1;
      continue;
    }

    // 跳过 `=` 之前的空白
    while (i < len) {
      const ch = attrs[i];
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f") {
        i += 1;
      } else {
        break;
      }
    }

    let value = "";
    if (i < len && attrs[i] === "=") {
      i += 1;
      while (i < len) {
        const ch = attrs[i];
        if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f") {
          i += 1;
        } else {
          break;
        }
      }

      if (i < len && (attrs[i] === '"' || attrs[i] === "'")) {
        const quoteChar = attrs[i];
        i += 1;
        const valStart = i;
        while (i < len && attrs[i] !== quoteChar) {
          i += 1;
        }
        value = attrs.slice(valStart, i);
        if (i < len && attrs[i] === quoteChar) {
          i += 1;
        }
      } else {
        const valStart = i;
        while (i < len) {
          const ch = attrs[i];
          if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\f" || ch === "/") {
            break;
          }
          i += 1;
        }
        value = attrs.slice(valStart, i);
      }
    }

    result.push({
      name,
      localName: extractLocalName(name),
      value,
    });
  }

  return result;
}

/** 迭代至不动点（上限 MAX_SURFACE_DECODE_ROUNDS 轮）收集 XML 实体与 CSS 转义规范化变体。 */
function collectNormalizedSurfaceVariants(text: string): readonly string[] {
  const seen = new Set<string>();
  const add = (value: string): void => {
    if (!seen.has(value)) seen.add(value);
  };

  add(text);
  let current = text;
  for (let round = 0; round < MAX_SURFACE_DECODE_ROUNDS; round += 1) {
    const afterXml = decodeXmlEntities(current);
    add(afterXml);
    const afterCss = decodeCssEscapes(afterXml);
    add(afterCss);
    const afterComments = afterCss.replace(CSS_COMMENT_RE, "");
    add(afterComments);

    // 同步覆盖先 CSS 转义再 XML 实体的反向混合混淆
    const cssFirst = decodeCssEscapes(current);
    add(cssFirst);
    const cssThenXml = decodeXmlEntities(cssFirst);
    add(cssThenXml);
    add(cssThenXml.replace(CSS_COMMENT_RE, ""));

    if (afterComments === current && cssThenXml === current) {
      break;
    }
    current = afterComments;
  }

  return [...seen];
}

/** 对原始文本、XML 实体解码与 CSS 转义解码迭代变体共同执行危险模式审查。 */
function validateCssAndSchemeSurface(text: string): SvgValidationResult {
  const variants = collectNormalizedSurfaceVariants(text);

  for (const candidate of variants) {
    if (JAVASCRIPT_SCHEME_RE.test(candidate)) {
      return { ok: false, reason: "SVG 禁止包含 javascript: 协议" };
    }
    if (CSS_IMPORT_RE.test(candidate)) {
      return { ok: false, reason: "SVG 禁止包含 @import 规则" };
    }

    CSS_URL_RE.lastIndex = 0;
    let urlMatch = CSS_URL_RE.exec(candidate);
    while (urlMatch !== null) {
      const target = (urlMatch[1] ?? urlMatch[2] ?? urlMatch[3] ?? "").trim();
      if (!SAFE_INTERNAL_REF_RE.test(target)) {
        return { ok: false, reason: `SVG 仅允许页内 url(#id)，拒绝 url(${target})` };
      }
      urlMatch = CSS_URL_RE.exec(candidate);
    }
  }

  return { ok: true };
}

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
    return {
      ok: false,
      reason: `SVG 体积超限（${String(bytes)} > ${String(SVG_MAX_BYTES)} 字节）`,
    };
  }

  if (DOCTYPE_OR_ENTITY_RE.test(svg)) {
    return { ok: false, reason: "SVG 禁止包含 DOCTYPE 或 XML ENTITY 声明" };
  }

  // 1. 引号感知状态机标签扫描：拒绝未闭合标签与非法嵌套
  const scanResult = scanSvgTags(svg);
  if (!scanResult.ok) {
    return scanResult;
  }

  // 2. 逐标签检查命名空间剥离后的禁用标签、节点总数、事件处理器与 href
  let elementCount = 0;
  for (const tag of scanResult.tags) {
    if (isForbiddenTagLocalName(tag.localName)) {
      return {
        ok: false,
        reason: `SVG 包含禁用标签（${tag.name} -> ${tag.localName}）`,
      };
    }

    if (!tag.isClosing) {
      elementCount += 1;
      if (elementCount > SVG_MAX_ELEMENTS) {
        return {
          ok: false,
          reason: `SVG 元素节点数超限（> ${String(SVG_MAX_ELEMENTS)}）`,
        };
      }

      const attributes = scanTagAttributes(tag.attrs);
      for (const attr of attributes) {
        if (
          EVENT_HANDLER_NAME_RE.test(attr.name) ||
          EVENT_HANDLER_NAME_RE.test(attr.localName)
        ) {
          return {
            ok: false,
            reason: `SVG 禁止包含内联事件处理器（${attr.name}=）`,
          };
        }

        if (
          BAD_NUMERIC_ATTR_TOKEN_RE.test(attr.value) ||
          BAD_NUMERIC_ATTR_TOKEN_RE.test(decodeXmlEntities(attr.value))
        ) {
          return {
            ok: false,
            reason: "SVG 属性包含非法数值（NaN/Infinity）",
          };
        }

        if (attr.localName === "href") {
          const decodedTarget = decodeXmlEntities(attr.value).trim();
          if (!SAFE_INTERNAL_REF_RE.test(decodedTarget)) {
            return {
              ok: false,
              reason: `SVG 仅允许页内锚点引用（#id），拒绝 ${attr.name}="${attr.value.trim()}"`,
            };
          }
        }
      }
    }
  }

  // 3. 原串与 CSS 十六进制转义解码串双重检查 url(...) / @import / javascript:
  const cssVerdict = validateCssAndSchemeSurface(svg);
  if (!cssVerdict.ok) {
    return cssVerdict;
  }

  return { ok: true };
}
