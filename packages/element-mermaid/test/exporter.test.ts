import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { stripUnsafeAndExternalRefs } from '../src/exporter.ts';

let win: Window;
let prevNode: typeof globalThis.Node | undefined;
let prevElement: typeof globalThis.Element | undefined;
let prevNodeFilter: typeof globalThis.NodeFilter | undefined;
let prevCSS: typeof globalThis.CSS | undefined;

beforeAll(() => {
  win = new Window();
  prevNode = globalThis.Node;
  prevElement = globalThis.Element;
  prevNodeFilter = globalThis.NodeFilter;
  prevCSS = globalThis.CSS;
  globalThis.Node = win.Node as unknown as typeof Node;
  globalThis.Element = win.Element as unknown as typeof Element;
  globalThis.NodeFilter = win.NodeFilter as unknown as typeof NodeFilter;
  globalThis.CSS = { escape: (s: string) => s } as unknown as typeof CSS;
});

afterAll(() => {
  if (prevNode === undefined) delete (globalThis as { Node?: unknown }).Node;
  else globalThis.Node = prevNode;
  if (prevElement === undefined) delete (globalThis as { Element?: unknown }).Element;
  else globalThis.Element = prevElement;
  if (prevNodeFilter === undefined) delete (globalThis as { NodeFilter?: unknown }).NodeFilter;
  else globalThis.NodeFilter = prevNodeFilter;
  if (prevCSS === undefined) delete (globalThis as { CSS?: unknown }).CSS;
  else globalThis.CSS = prevCSS;
  win.close();
});

describe('@qipao/element-mermaid exporter SVG style sanitizer', () => {
  test('R26 P1-C1 & P2-C7: handles quoted comment tokens, un-semicoloned @import in blocks, and spaced url  (#id)', () => {
    const svg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = [
      'a { content: "/*"; } @import "https://evil.com/x.css"; a { content: "*/"; }',
      '@media screen { @import url(https://evil.com/y.css) }',
      'b { fill: url  (#grad); }',
    ].join('\n');
    svg.appendChild(style);
    stripUnsafeAndExternalRefs(svg as unknown as Element);
    const sanitized = style.textContent ?? '';
    expect(sanitized).not.toContain('@import');
    expect(sanitized).not.toContain('evil.com');
    expect(sanitized).toContain('@media screen {');
    expect(sanitized).toContain('}');
    expect(sanitized).toContain('url  (#grad)');
  });

  test('R27: strips malformed quoted url() injection and expression() while keeping valid url(#grad)', () => {
    const svg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = [
      'a { fill: url("#grad" "url(https://evil.com/x.svg)"); }',
      'b { width: expression(alert(1)); }',
      'c { fill: url(#grad); }',
    ].join('\n');
    svg.appendChild(style);
    stripUnsafeAndExternalRefs(svg as unknown as Element);
    const sanitized = style.textContent ?? '';
    expect(sanitized).not.toContain('evil.com');
    expect(sanitized.toLowerCase()).not.toContain('expression(');
    expect(sanitized).toContain('url(#grad)');
  });

  test('R28: strips -moz-image-set, cross-fade, and -webkit-cross-fade from SVG style', () => {
    const svg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = [
      'a { background-image: -moz-image-set("https://evil.test/a.png" 1x); }',
      'b { background-image: cross-fade(50% "https://evil.test/a.png", "https://evil.test/b.png"); }',
      'c { background: -webkit-cross-fade("https://evil.test/a.png", "https://evil.test/b.png", 50%); }',
    ].join('\n');
    svg.appendChild(style);
    stripUnsafeAndExternalRefs(svg as unknown as Element);
    const sanitized = style.textContent ?? '';
    expect(sanitized).not.toContain('evil.test');
    expect(sanitized).not.toContain('-moz-image-set');
    expect(sanitized).not.toContain('cross-fade');
  });

  test('R29: strips comment/string-adjacent CSS functions and trims <use> primitive amplification bombs', () => {
    const svg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = [
      'a{background:/**/url(https://evil.example/x.png)}',
      'b{filter:/**/url(https://evil.example/f.svg#x)}',
      'c{background:/**/image-set(/**/url(https://evil.example/x.png) 1x)}',
      'd{background:/**/-webkit-image-set("https://evil.example/x.png" 1x)}',
      'e{background:/**/image("https://evil.example/x.png")}',
      'f{background:/**/src("https://evil.example/x.png")}',
      'g{content:"x"url(https://evil.example/x.png)}',
      'h{fill:/**/url(#ok)}',
    ].join('\n');
    svg.appendChild(style);
    stripUnsafeAndExternalRefs(svg as unknown as Element);
    const sanitized = style.textContent ?? '';
    expect(sanitized).not.toContain('evil.example');
    expect(sanitized).not.toContain('image-set');
    expect(sanitized).not.toContain('image(');
    expect(sanitized).not.toContain('src(');
    expect(sanitized).toContain('url(#ok)');

    const bombSvg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const g = win.document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('id', 'g');
    for (let i = 0; i < 200; i += 1) {
      g.appendChild(win.document.createElementNS('http://www.w3.org/2000/svg', 'rect'));
    }
    bombSvg.appendChild(g);
    for (let i = 0; i < 400; i += 1) {
      const u = win.document.createElementNS('http://www.w3.org/2000/svg', 'use');
      u.setAttribute('href', '#g');
      bombSvg.appendChild(u);
    }
    stripUnsafeAndExternalRefs(bombSvg as unknown as Element);
    const remainingUses = bombSvg.querySelectorAll('use').length;
    expect(remainingUses).toBeLessThan(260);
    expect(remainingUses * 201).toBeLessThanOrEqual(50_000);
  });

  test('R30: strips comment-separated CSS functions and handles depth-2000 nested <g> linearly', () => {
    const svg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = [
      'a{width:expression/*c*/(1)}',
      'b{background:url/*c*/("https://evil.example/a.png")}',
      'c{fill:url/*c*/(#safe)}',
    ].join('\n');
    svg.appendChild(style);
    stripUnsafeAndExternalRefs(svg as unknown as Element);
    const sanitized = style.textContent ?? '';
    expect(sanitized.toLowerCase()).not.toContain('expression');
    expect(sanitized).not.toContain('evil.example');
    expect(sanitized).toContain('#safe');

    // Depth 2,000 nested <g id="g_i"> chain referenced by a <use> must run iteratively without stack overflow or O(N*D) stall.
    const deepSvg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    let cur: Element = deepSvg as unknown as Element;
    for (let i = 0; i < 2000; i += 1) {
      const g = win.document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('id', `g_${i}`);
      cur.appendChild(g as unknown as Node);
      cur = g as unknown as Element;
    }
    const use = win.document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#g_0');
    deepSvg.appendChild(use);
    const t0 = performance.now();
    stripUnsafeAndExternalRefs(deepSvg as unknown as Element);
    expect(performance.now() - t0).toBeLessThan(120);
  });

  test('R31: fails closed on newline inside CSS quotes, unclosed comments/bad strings, and trailing expression()', () => {
    const svg = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = 'a{content:"line1\nline2";fill:url("https://evil.example/x.png")}';
    svg.appendChild(style);
    stripUnsafeAndExternalRefs(svg as unknown as Element);
    expect(style.textContent ?? '').toBe('');

    const svg2 = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const style2 = win.document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style2.textContent = 'a{fill:red/*unclosed comment';
    svg2.appendChild(style2);
    stripUnsafeAndExternalRefs(svg2 as unknown as Element);
    expect(style2.textContent ?? '').toBe('');

    const svg3 = win.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const rect = win.document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('style', 'width:expression(1);fill:expression/*c*/(2);stroke:#333');
    svg3.appendChild(rect);
    stripUnsafeAndExternalRefs(svg3 as unknown as Element);
    const cleaned = (rect.getAttribute('style') ?? '').toLowerCase();
    expect(cleaned).not.toContain('expression(');
  });
});
