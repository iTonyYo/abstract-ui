const SVG_NS = 'http://www.w3.org/2000/svg';
const SAFE_RASTER_DATA_RE = /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/i;

function stripControlChars(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c > 32 && c !== 127) out += s[i]!;
  }
  return out;
}

function readSvgViewBox(svg: SVGSVGElement): { x: number; y: number; w: number; h: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return {
      x: Math.floor(vb.x),
      y: Math.floor(vb.y),
      w: Math.ceil(vb.width),
      h: Math.ceil(vb.height),
    };
  }
  const attrW = Number.parseFloat(svg.getAttribute('width') || '');
  const attrH = Number.parseFloat(svg.getAttribute('height') || '');
  if (Number.isFinite(attrW) && attrW > 0 && Number.isFinite(attrH) && attrH > 0) {
    return { x: 0, y: 0, w: Math.ceil(attrW), h: Math.ceil(attrH) };
  }
  const rect = svg.getBoundingClientRect();
  return {
    x: 0,
    y: 0,
    w: Math.max(120, Math.ceil(rect.width || 640)),
    h: Math.max(80, Math.ceil(rect.height || 360)),
  };
}

function stripBackslashCssSegments(raw: string): string {
  if (!raw.includes('\\')) return raw;
  // Single-pass linear scanner replacing backslash-bearing segments with a single space
  // (prevents both ReDoS and token-pasting like `ur@x \1;l(` -> `url(`).
  let out = '';
  let segStart = 0;
  for (let i = 0; i <= raw.length; i += 1) {
    const ch = i < raw.length ? raw[i] : ';';
    if (ch === '{' || ch === '}' || ch === ';') {
      const seg = raw.slice(segStart, i);
      out += seg.includes('\\') ? ' ' : seg;
      if (i < raw.length) out += ch;
      segStart = i + 1;
    }
  }
  // Fail closed if any backslash survives (e.g. inside malformed syntax).
  return out.includes('\\') ? '' : out;
}

function stripForbiddenAtRules(raw: string): string {
  const atRe =
    /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n\f])*"|'(?:\\.|[^'\\\r\n\f])*'|@(?:import|font-face|keyframes|-webkit-keyframes)\b/gi;
  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = atRe.exec(raw)) !== null) {
    if (m[0].startsWith('/*') || m[0].startsWith('"') || m[0].startsWith("'")) continue;
    out += raw.slice(lastIdx, m.index);
    let i = m.index + m[0].length;
    let depth = 0;
    let quote: string | null = null;
    let sawBlock = false;
    while (i < raw.length) {
      const ch = raw[i]!;
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === '\n' || ch === '\r' || ch === '\f') {
          // CSS Syntax §4.3.4 <bad-string-token>: fail closed.
          return '';
        }
        if (ch === quote) quote = null;
      } else if (ch === '/' && raw[i + 1] === '*') {
        const endC = raw.indexOf('*/', i + 2);
        if (endC < 0) return out;
        i = endC + 2;
        continue;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        depth += 1;
        sawBlock = true;
      } else if (ch === '}') {
        if (depth > 0) {
          depth -= 1;
          if (sawBlock && depth === 0) {
            i += 1;
            break;
          }
        } else {
          // Un-semicoloned @import inside a surrounding block: leave closing `}` intact.
          break;
        }
      } else if (ch === ';' && depth === 0) {
        i += 1;
        break;
      }
      i += 1;
    }
    // Fail closed if an unclosed block/string hits EOF.
    if (quote !== null || depth > 0) return out;
    out += ' ';
    lastIdx = i;
    atRe.lastIndex = i;
  }
  out += raw.slice(lastIdx);
  return out;
}

function findBalancedParenEnd(src: string, openParenIdx: number): number {
  let depth = 1;
  let quote: string | null = null;
  let i = openParenIdx + 1;
  while (i < src.length) {
    const ch = src[i]!;
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '\n' || ch === '\r' || ch === '\f') {
        return -1;
      }
      if (ch === quote) quote = null;
    } else if (ch === '/' && src[i + 1] === '*') {
      const endC = src.indexOf('*/', i + 2);
      if (endC < 0) return -1;
      i = endC + 2;
      continue;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function hasBadStringOrUnclosedComment(raw: string): boolean {
  let quote: string | null = null;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '\n' || ch === '\r' || ch === '\f') return true;
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      const endC = raw.indexOf('*/', i + 2);
      if (endC < 0) return true;
      i = endC + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    i += 1;
  }
  return quote !== null;
}

function stripCssCommentsStringAware(raw: string): string | null {
  let out = '';
  let quote: string | null = null;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === '\\') {
        out += raw.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '\n' || ch === '\r' || ch === '\f') return null;
      out += ch;
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      const endC = raw.indexOf('*/', i + 2);
      if (endC < 0) return null;
      out += ' ';
      i = endC + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    out += ch;
    i += 1;
  }
  return quote === null ? out : null;
}

function sanitizeStyleText(raw: string): string {
  const noEsc = stripBackslashCssSegments(raw);
  if (!noEsc || hasBadStringOrUnclosedComment(noEsc)) return '';
  const stripped = stripForbiddenAtRules(noEsc);
  if (!stripped || hasBadStringOrUnclosedComment(stripped)) return '';
  // Single comment- and string-aware pass for url()/image-set()/-webkit-image-set()/image()/src()/expression().
  const fnRe = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n\f])*"|'(?:\\.|[^'\\\r\n\f])*'|(url|image-set|-webkit-image-set|-moz-image-set|cross-fade|-webkit-cross-fade|image|src|expression)\s*(?:\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\/\s*)*\(/gi;
  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(stripped)) !== null) {
    const tok = m[0];
    if (tok.startsWith('/*') || tok.startsWith('"') || tok.startsWith("'")) {
      continue;
    }
    const prevCh = m.index > 0 ? stripped[m.index - 1]! : '';
    if (prevCh && /[a-z0-9_-]/i.test(prevCh)) {
      continue;
    }
    const fnName = (m[1] ?? '').toLowerCase();
    const openIdx = m.index + tok.length - 1;
    if (fnName === 'expression') {
      out += stripped.slice(lastIdx, m.index) + 'none(';
      lastIdx = openIdx + 1;
      fnRe.lastIndex = openIdx + 1;
      continue;
    }
    const end = findBalancedParenEnd(stripped, openIdx);
    if (end < 0) return '';
    out += stripped.slice(lastIdx, m.index);
    if (fnName === 'url') {
      const inner = stripControlChars(stripped.slice(openIdx + 1, end).trim().replace(/^['"]|['"]$/g, ''));
      out += /^#[A-Za-z0-9_.:-]+$/.test(inner) ? stripped.slice(m.index, end + 1) : 'none';
    } else {
      out += 'none';
    }
    lastIdx = end + 1;
    fnRe.lastIndex = end + 1;
  }
  out += stripped.slice(lastIdx);
  // String- and comment-aware trailing `expression(` scrub so valid `"expression(1)"` literals remain intact.
  const exprRe = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\r\n\f])*"|'(?:\\.|[^'\\\r\n\f])*'|expression\s*(?:\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\/\s*)*\(/gi;
  return out.replace(exprRe, (seg, offset: number, whole: string) => {
    if (seg.startsWith('/*') || seg.startsWith('"') || seg.startsWith("'")) return seg;
    const prev = offset > 0 ? whole[offset - 1]! : '';
    return prev && /[a-z0-9_-]/i.test(prev) ? seg : 'none(';
  });
}

function hasUnsafePresentationValue(raw: string): boolean {
  if (raw.includes('\\')) return true;
  const cleaned = stripCssCommentsStringAware(raw);
  if (cleaned === null) return true;
  if (/(?:^|[^a-z0-9_-])(?:image-set|-webkit-image-set|-moz-image-set|cross-fade|-webkit-cross-fade|image|src|expression)\s*\(/i.test(cleaned)) return true;
  const re = /\burl\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    const start = m.index + m[0].length;
    const end = cleaned.indexOf(')', start);
    if (end < 0) return true;
    const inner = stripControlChars(cleaned.slice(start, end).trim().replace(/^['"]|['"]$/g, ''));
    if (!/^#[A-Za-z0-9_.:-]+$/.test(inner)) return true;
  }
  return false;
}

const MAX_USE_EXPANSION = 1024;
const MAX_USE_RENDERED_ELEMENTS = 50_000;

function readValidatedUseTargetId(useEl: Element): string | null {
  let targetId: string | null = null;
  for (const attr of Array.from(useEl.attributes)) {
    const local = attr.localName.toLowerCase();
    const name = attr.name.toLowerCase();
    if (local === 'href' || name === 'xlink:href') {
      const ref = stripControlChars(attr.value);
      if (!ref.startsWith('#') || ref.length <= 1) return null;
      const id = ref.slice(1);
      if (targetId !== null && targetId !== id) return null;
      targetId = id;
    }
  }
  return targetId;
}

function guardUseCyclesAndFanout(root: Element): void {
  const uses = Array.from(root.querySelectorAll('*')).filter(
    (el) => el.localName.toLowerCase() === 'use',
  );
  if (uses.length === 0) return;
  const maxUses = 400;
  for (let i = maxUses; i < uses.length; i += 1) {
    uses[i]!.remove();
  }
  const activeUses = uses.slice(0, maxUses);
  const byId = new Map<string, Element>();
  for (const el of root.querySelectorAll('[id]')) {
    const id = el.getAttribute('id');
    if (id && !byId.has(id)) byId.set(id, el);
  }
  const validUseTargets = new Map<Element, string>();
  const targetElements = new Map<string, Element>();
  for (const useEl of activeUses) {
    const targetId = readValidatedUseTargetId(useEl);
    if (!targetId) {
      useEl.remove();
      continue;
    }
    const target = byId.get(targetId);
    if (!target || target === useEl || target.contains(useEl)) {
      useEl.remove();
      continue;
    }
    validUseTargets.set(useEl, targetId);
    targetElements.set(targetId, target);
  }

  // Single O(N) iterative DFS over `root` tracking the nearest enclosing target ID so
  // nested `<g>` chains and `<use>` fan-out never degrade to O(N*D) or blow the call stack.
  const targetIdByElement = new Map<Element, string>();
  const directPrimitivesByTarget = new Map<string, number>();
  const childTargetsByTarget = new Map<string, string[]>();
  const directUsesByTarget = new Map<string, Element[]>();
  for (const [id, target] of targetElements.entries()) {
    targetIdByElement.set(target, id);
    directPrimitivesByTarget.set(id, 0);
    childTargetsByTarget.set(id, []);
    directUsesByTarget.set(id, []);
  }
  const dfsStack: Array<{ el: Element; parentTid: string | null }> = [{ el: root, parentTid: null }];
  while (dfsStack.length > 0) {
    const frame = dfsStack.pop()!;
    const { el, parentTid } = frame;
    let activeTid = parentTid;
    const ownTid = targetIdByElement.get(el);
    if (ownTid !== undefined) {
      if (parentTid !== null) {
        childTargetsByTarget.get(parentTid)!.push(ownTid);
      }
      activeTid = ownTid;
    }
    if (activeTid !== null) {
      directPrimitivesByTarget.set(activeTid, (directPrimitivesByTarget.get(activeTid) ?? 0) + 1);
      if (validUseTargets.has(el)) {
        directUsesByTarget.get(activeTid)!.push(el);
      }
    }
    const children = el.children;
    for (let i = children.length - 1; i >= 0; i -= 1) {
      dfsStack.push({ el: children[i]!, parentTid: activeTid });
    }
  }

  // 0 = unvisited, 1 = visiting (on DFS stack), 2 = safe/done.
  const color = new Map<string, 0 | 1 | 2>();
  const removedUses = new Set<Element>();
  const memoCost = new Map<string, { uses: number; primitives: number }>();

  const computeTargetCost = (rootId: string): { uses: number; primitives: number } => {
    const rootState = color.get(rootId) ?? 0;
    if (rootState === 1) return { uses: Number.POSITIVE_INFINITY, primitives: Number.POSITIVE_INFINITY };
    if (rootState === 2) return memoCost.get(rootId) ?? { uses: 1, primitives: 1 };

    interface CostFrame {
      id: string;
      fromChild: boolean;
      childIdx: number;
      useIdx: number;
      usesCost: number;
      primCost: number;
      children: string[];
      uses: Element[];
    }
    const stack: CostFrame[] = [
      {
        id: rootId,
        fromChild: false,
        childIdx: 0,
        useIdx: 0,
        usesCost: 1,
        primCost: Math.max(1, directPrimitivesByTarget.get(rootId) ?? 1),
        children: childTargetsByTarget.get(rootId) ?? [],
        uses: directUsesByTarget.get(rootId) ?? [],
      },
    ];
    color.set(rootId, 1);

    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      if (top.childIdx < top.children.length) {
        const cid = top.children[top.childIdx++]!;
        const st = color.get(cid) ?? 0;
        if (st === 1) {
          top.usesCost = Number.POSITIVE_INFINITY;
          top.primCost = Number.POSITIVE_INFINITY;
        } else if (st === 2) {
          const sub = memoCost.get(cid) ?? { uses: 1, primitives: 1 };
          top.primCost = Math.min(MAX_USE_RENDERED_ELEMENTS + 1, top.primCost + sub.primitives);
          if (sub.uses > 1) {
            top.usesCost = Math.min(MAX_USE_EXPANSION + 1, top.usesCost + (sub.uses - 1));
          }
        } else {
          color.set(cid, 1);
          stack.push({
            id: cid,
            fromChild: true,
            childIdx: 0,
            useIdx: 0,
            usesCost: 1,
            primCost: Math.max(1, directPrimitivesByTarget.get(cid) ?? 1),
            children: childTargetsByTarget.get(cid) ?? [],
            uses: directUsesByTarget.get(cid) ?? [],
          });
        }
        continue;
      }
      if (top.useIdx < top.uses.length) {
        const nu = top.uses[top.useIdx++]!;
        if (removedUses.has(nu)) continue;
        const nextId = validUseTargets.get(nu);
        if (!nextId || (color.get(nextId) ?? 0) === 1) {
          removedUses.add(nu);
          nu.remove();
          continue;
        }
        const st = color.get(nextId) ?? 0;
        if (st === 0) {
          top.useIdx -= 1;
          color.set(nextId, 1);
          stack.push({
            id: nextId,
            fromChild: false,
            childIdx: 0,
            useIdx: 0,
            usesCost: 1,
            primCost: Math.max(1, directPrimitivesByTarget.get(nextId) ?? 1),
            children: childTargetsByTarget.get(nextId) ?? [],
            uses: directUsesByTarget.get(nextId) ?? [],
          });
          continue;
        }
        const sub = memoCost.get(nextId) ?? { uses: 1, primitives: 1 };
        if (
          !Number.isFinite(sub.uses) ||
          !Number.isFinite(sub.primitives) ||
          top.usesCost + sub.uses > MAX_USE_EXPANSION ||
          top.primCost + sub.primitives > MAX_USE_RENDERED_ELEMENTS
        ) {
          removedUses.add(nu);
          nu.remove();
          continue;
        }
        top.usesCost += sub.uses;
        top.primCost += sub.primitives;
        continue;
      }
      color.set(top.id, 2);
      const res = { uses: top.usesCost, primitives: top.primCost };
      memoCost.set(top.id, res);
      stack.pop();
      const parent = stack[stack.length - 1];
      if (parent && top.fromChild) {
        if (!Number.isFinite(res.uses) || !Number.isFinite(res.primitives)) {
          parent.usesCost = Number.POSITIVE_INFINITY;
          parent.primCost = Number.POSITIVE_INFINITY;
        } else {
          parent.primCost = Math.min(MAX_USE_RENDERED_ELEMENTS + 1, parent.primCost + res.primitives);
          if (res.uses > 1) {
            parent.usesCost = Math.min(MAX_USE_EXPANSION + 1, parent.usesCost + (res.uses - 1));
          }
        }
      }
    }
    return memoCost.get(rootId) ?? { uses: 1, primitives: 1 };
  };

  let totalExpansion = 0;
  let totalPrimitives = 0;
  for (const useEl of activeUses) {
    if (removedUses.has(useEl)) continue;
    const targetId = validUseTargets.get(useEl);
    if (!targetId) continue;
    const subCost = computeTargetCost(targetId);
    if (
      !Number.isFinite(subCost.uses) ||
      !Number.isFinite(subCost.primitives) ||
      totalExpansion + subCost.uses > MAX_USE_EXPANSION ||
      totalPrimitives + subCost.primitives > MAX_USE_RENDERED_ELEMENTS
    ) {
      removedUses.add(useEl);
      useEl.remove();
      continue;
    }
    totalExpansion += subCost.uses;
    totalPrimitives += subCost.primitives;
  }
}

const PRESENTATION_URL_ATTRS = new Set([
  'fill',
  'stroke',
  'filter',
  'clip-path',
  'mask',
  'mask-image',
  'mask-border',
  'mask-border-source',
  '-webkit-mask',
  '-webkit-mask-image',
  'marker',
  'marker-start',
  'marker-mid',
  'marker-end',
  'offset-path',
  'shape-inside',
  'shape-outside',
  'cursor',
  'color-profile',
  'background-image',
  'list-style-image',
  'border-image',
  'border-image-source',
  '-webkit-mask-border',
  '-webkit-mask-border-source',
  '-webkit-mask-box-image',
  '-webkit-mask-box-image-source',
  '-webkit-border-image',
  'motion-path',
  'list-style',
  'border',
  'content',
  'backdrop-filter',
  'offset',
  'clip',
]);

export function stripUnsafeAndExternalRefs(root: Element): void {
  const blockedTags = new Set([
    'script',
    'iframe',
    'object',
    'embed',
    'link',
    'meta',
    'base',
    'animate',
    'animatecolor',
    'animatetransform',
    'animatemotion',
    'set',
    'handler',
    'audio',
    'video',
    'foreignobject',
    'discard',
    'feimage',
    'color-profile',
    'cursor',
  ]);
  const blockedAttrs = new Set([
    'src',
    'srcset',
    'poster',
    'action',
    'formaction',
    'background',
    'ping',
    'data',
    'base',
  ]);
  const piNodes: Node[] = [];
  const walker = root.ownerDocument?.createTreeWalker(root, NodeFilter.SHOW_PROCESSING_INSTRUCTION);
  if (walker) {
    while (walker.nextNode()) piNodes.push(walker.currentNode);
    for (const pi of piNodes) pi.parentNode?.removeChild(pi);
  }
  const allInitial = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of allInitial) {
    const ltag = el.localName.toLowerCase();
    if (blockedTags.has(ltag)) {
      if (el !== root) el.remove();
      else el.textContent = '';
    }
  }
  const styles = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of styles) {
    if (el.localName.toLowerCase() === 'style') {
      const txt = el.textContent ?? '';
      const cleaned = sanitizeStyleText(txt);
      if (cleaned !== txt) el.textContent = cleaned;
    }
  }
  const all = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of all) {
    const tag = el.localName.toLowerCase();
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const local = attr.localName.toLowerCase();
      const removeAttr = () => {
        if (attr.namespaceURI) el.removeAttributeNS(attr.namespaceURI, attr.localName);
        else el.removeAttribute(attr.name);
      };
      if (name.startsWith('on') || local.startsWith('on') || name === 'xml:base' || blockedAttrs.has(local)) {
        removeAttr();
        continue;
      }
      if (local === 'style') {
        const cleaned = sanitizeStyleText(attr.value);
        if (cleaned !== attr.value) el.setAttribute(attr.name, cleaned);
        continue;
      }
      if (
        (PRESENTATION_URL_ATTRS.has(local) ||
          local.startsWith('-webkit-') ||
          local.startsWith('-moz-') ||
          local.startsWith('-ms-') ||
          local.startsWith('-o-')) &&
        hasUnsafePresentationValue(attr.value)
      ) {
        removeAttr();
        continue;
      }
      if (
        local !== 'style' &&
        local !== 'href' &&
        name !== 'xlink:href' &&
        /(?:url|image-set|cross-fade|image|src|expression)\s*\(|url\s*\/\*|@\s*import/i.test(
          attr.value,
        ) &&
        hasUnsafePresentationValue(attr.value)
      ) {
        removeAttr();
        continue;
      }
      if (local === 'href' || name === 'xlink:href') {
        const normalized = stripControlChars(attr.value);
        const safe =
          normalized.startsWith('#') ||
          (tag === 'image' && SAFE_RASTER_DATA_RE.test(normalized));
        if (!safe) {
          removeAttr();
        }
      }
    }
  }
  guardUseCyclesAndFanout(root);
}

function extractLinesFromForeignObject(fo: Element): string[] {
  const lines: string[] = [];
  let buf = '';
  const flush = () => {
    const trimmed = buf.replace(/[ \t\f\r]+/g, ' ').trim();
    if (trimmed) lines.push(trimmed);
    buf = '';
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const txt = node.textContent ?? '';
      const parts = txt.split('\n');
      for (let i = 0; i < parts.length; i += 1) {
        if (i > 0) flush();
        buf += parts[i]!;
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = (el.localName || el.tagName).toLowerCase();
    if (
      tag === 'script' ||
      tag === 'style' ||
      tag === 'title' ||
      tag === 'desc' ||
      tag === 'noscript'
    ) {
      return;
    }
    if (tag === 'br') {
      flush();
      return;
    }
    const isBlock = tag === 'p' || tag === 'div' || tag === 'li';
    if (isBlock && buf.length > 0) flush();
    for (const child of Array.from(el.childNodes)) walk(child);
    if (isBlock) flush();
  };
  for (const child of Array.from(fo.childNodes)) walk(child);
  flush();
  return lines;
}

/**
 * Replaces `<foreignObject>` HTML labels with pure SVG `<text>`/`<tspan>` nodes
 * so both standalone `.svg` exports and `<canvas>` rasterization are XSS-safe and
 * never trigger CORS/foreignObject taint `SecurityError` in WebKit or Chromium.
 */
function flattenForeignObjects(clone: SVGSVGElement, liveSvg: SVGSVGElement): void {
  const clonedFOs = Array.from(clone.querySelectorAll('*')).filter(
    (el) => el.localName.toLowerCase() === 'foreignobject',
  );
  if (clonedFOs.length === 0) return;
  const liveFOs = Array.from(liveSvg.querySelectorAll('*')).filter(
    (el) => el.localName.toLowerCase() === 'foreignobject',
  );
  for (let i = 0; i < clonedFOs.length; i += 1) {
    const fo = clonedFOs[i]!;
    const liveFo = liveFOs[i];
    const x = Number.parseFloat(fo.getAttribute('x') || '0') || 0;
    const y = Number.parseFloat(fo.getAttribute('y') || '0') || 0;
    const w = Number.parseFloat(fo.getAttribute('width') || '120') || 120;
    const h = Number.parseFloat(fo.getAttribute('height') || '28') || 28;
    const lines = extractLinesFromForeignObject(fo);
    const innerTextEl = liveFo?.querySelector('p, span, div') ?? liveFo ?? null;
    const cs = innerTextEl ? getComputedStyle(innerTextEl) : null;
    const fontSize = Number.parseFloat(cs?.fontSize || '14') || 14;
    const fill = cs?.color || '#202124';
    const fontFamily = cs?.fontFamily || 'sans-serif';
    const fontWeight = cs?.fontWeight || '';
    const fontStyle = cs?.fontStyle || '';
    const textEl = document.createElementNS(SVG_NS, 'text');
    textEl.setAttribute('x', String(x + w / 2));
    textEl.setAttribute('y', String(y + h / 2 + fontSize * 0.35));
    textEl.setAttribute('text-anchor', 'middle');
    textEl.setAttribute('fill', fill);
    textEl.setAttribute('font-size', `${fontSize}px`);
    textEl.setAttribute('font-family', fontFamily);
    if (fontWeight && fontWeight !== '400' && fontWeight !== 'normal') {
      textEl.setAttribute('font-weight', fontWeight);
    }
    if (fontStyle && fontStyle !== 'normal') {
      textEl.setAttribute('font-style', fontStyle);
    }
    if (lines.length <= 1) {
      textEl.textContent = lines[0] ?? '';
    } else {
      const startY = y + h / 2 - ((lines.length - 1) * fontSize * 1.25) / 2 + fontSize * 0.35;
      lines.forEach((line, idx) => {
        const ts = document.createElementNS(SVG_NS, 'tspan');
        ts.setAttribute('x', String(x + w / 2));
        ts.setAttribute('y', String(startY + idx * fontSize * 1.25));
        ts.textContent = line;
        textEl.appendChild(ts);
      });
    }
    fo.replaceWith(textEl);
  }
}

export function buildStandaloneSvgString(
  liveSvg: SVGSVGElement,
  bgColor: string,
): { svgString: string; width: number; height: number } {
  const { x, y, w, h } = readSvgViewBox(liveSvg);
  const clone = liveSvg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  if (!clone.getAttribute('viewBox')) {
    clone.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  }
  clone.style.maxWidth = 'none';
  clone.style.background = bgColor;
  flattenForeignObjects(clone, liveSvg);
  stripUnsafeAndExternalRefs(clone);
  const bgRect = document.createElementNS(SVG_NS, 'rect');
  bgRect.setAttribute('x', String(x));
  bgRect.setAttribute('y', String(y));
  bgRect.setAttribute('width', String(w));
  bgRect.setAttribute('height', String(h));
  bgRect.setAttribute('fill', bgColor);
  clone.insertBefore(bgRect, clone.firstChild);

  const serializer = new XMLSerializer();
  return {
    svgString: `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`,
    width: w,
    height: h,
  };
}

export function exportSvgArrayBuffer(liveSvg: SVGSVGElement, bgColor: string): ArrayBuffer {
  const { svgString } = buildStandaloneSvgString(liveSvg, bgColor);
  const encoded = new TextEncoder().encode(svgString);
  const buf = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(buf).set(encoded);
  return buf;
}

async function rasterizeSvgToCanvas(
  liveSvg: SVGSVGElement,
  bgColor: string,
  scale: number,
  maxDim = 4096,
): Promise<HTMLCanvasElement> {
  const { svgString, width, height } = buildStandaloneSvgString(liveSvg, bgColor);
  const clampedScale = Math.min(scale, maxDim / Math.max(1, width), maxDim / Math.max(1, height));
  const outW = Math.max(1, Math.round(width * clampedScale));
  const outH = Math.max(1, Math.round(height * clampedScale));
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const timer = window.setTimeout(() => {
        el.onload = null;
        el.onerror = null;
        el.src = '';
        reject(new Error('SVG_RASTERIZE_TIMEOUT'));
      }, 10_000);
      el.decoding = 'sync';
      el.onload = () => {
        window.clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('SVG_RASTERIZE_FAILED'));
      };
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    try {
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('CANVAS_2D_UNAVAILABLE');
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, 0, 0, outW, outH);
      return canvas;
    } catch (err) {
      canvas.width = 0;
      canvas.height = 0;
      throw err;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportPngArrayBuffer(
  liveSvg: SVGSVGElement,
  bgColor: string,
  scale = 2,
): Promise<ArrayBuffer> {
  const canvas = await rasterizeSvgToCanvas(liveSvg, bgColor, scale);
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG_ENCODE_FAILED');
    return await blob.arrayBuffer();
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Rasterizes the SVG ONCE and downscales in-memory if needed.
 * Gracefully falls back to compact PNG (`<= 45 KB`) on WebKit/Safari where `toDataURL('image/webp')`
 * returns PNG instead of wasting 3 full SVG rasterizations.
 */
export async function captureWebpMirror(
  liveSvg: SVGSVGElement,
  bgColor: string,
  maxDataUrlBytes = 65_000,
): Promise<string | null> {
  let baseCanvas: HTMLCanvasElement;
  try {
    baseCanvas = await rasterizeSvgToCanvas(liveSvg, bgColor, 1.5, 1600);
  } catch {
    return null;
  }
  try {
    const firstWebp = baseCanvas.toDataURL('image/webp', 0.8);
    const supportsWebp = firstWebp.startsWith('data:image/webp;base64,');
    if (supportsWebp) {
      if (firstWebp.length <= maxDataUrlBytes) return firstWebp;
      for (const quality of [0.65, 0.45]) {
        const attempt = baseCanvas.toDataURL('image/webp', quality);
        if (attempt.startsWith('data:image/webp;base64,') && attempt.length <= maxDataUrlBytes) {
          return attempt;
        }
      }
      const shrunk = document.createElement('canvas');
      try {
        shrunk.width = Math.max(1, Math.round(baseCanvas.width * 0.65));
        shrunk.height = Math.max(1, Math.round(baseCanvas.height * 0.65));
        shrunk.getContext('2d')?.drawImage(baseCanvas, 0, 0, shrunk.width, shrunk.height);
        const smallWebp = shrunk.toDataURL('image/webp', 0.55);
        return smallWebp.startsWith('data:image/webp;base64,') && smallWebp.length <= maxDataUrlBytes
          ? smallWebp
          : null;
      } finally {
        shrunk.width = 0;
        shrunk.height = 0;
      }
    }
    // Safari/WebKit fallback: accept PNG only if compact (<= 45 KB) without re-rasterizing SVG.
    const pngCap = Math.min(45_000, maxDataUrlBytes);
    if (firstWebp.startsWith('data:image/png;base64,') && firstWebp.length <= pngCap) {
      return firstWebp;
    }
    const shrunk = document.createElement('canvas');
    try {
      shrunk.width = Math.max(1, Math.round(baseCanvas.width * 0.6));
      shrunk.height = Math.max(1, Math.round(baseCanvas.height * 0.6));
      shrunk.getContext('2d')?.drawImage(baseCanvas, 0, 0, shrunk.width, shrunk.height);
      const smallPng = shrunk.toDataURL('image/png');
      return smallPng.startsWith('data:image/png;base64,') && smallPng.length <= pngCap
        ? smallPng
        : null;
    } finally {
      shrunk.width = 0;
      shrunk.height = 0;
    }
  } finally {
    baseCanvas.width = 0;
    baseCanvas.height = 0;
  }
}
