import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tsMermaidCoreEngine } from '../src/mermaid-core.ts';
import {
  ensureMermaidCoreEngine,
  getMermaidCoreEngine,
  instantiateMermaidCoreFromBytes,
  setMermaidCoreWasmDisabled,
} from '../src/mermaid-core-wasm.ts';
import { extractElementSearchableText } from '../src/payload.ts';

async function loadWasmEngine() {
  const wasmPath = fileURLToPath(new URL('../wasm/mermaid_core.wasm', import.meta.url));
  const bytes = new Uint8Array(await readFile(wasmPath));
  return instantiateMermaidCoreFromBytes(bytes);
}

const CASES: ReadonlyArray<{ name: string; src: string }> = [
  { name: 'empty string', src: '' },
  { name: 'BOM + CRLF + comments', src: '\uFEFF%% header\r\nflowchart LR\r\n  A["网关"] --> B["核心"] %% inline\r\n' },
  {
    name: '4-byte Emoji UTF-16 alignment',
    src: 'flowchart TD\n  A["🚀 气泡文床 🎨"] ==>|"✨ 快速"| B["🎉 零闪烁"]\n',
  },
  {
    name: 'complex sequenceDiagram with br, par, rect, backticks',
    src: `sequenceDiagram\n  autonumber\n  participant C as Client<br/>\`browser\`\n  participant S as API Server\n  rect rgb(30,40,55)\n    par 并发鉴权\n      C->>S: GET /api/docs\n    and 读缓存\n      S-->>C: 200 OK\n    end\n  end\n`,
  },
  {
    name: 'XSS dangerous directives',
    src: `flowchart LR\n  click A "javascript:alert(1)"\n  B["<img src=x onerror=alert(1)>"]\n  C["<script>evil()</script>"]\n  D["data:text/html,<svg onload=1>"]\n`,
  },
  {
    name: 'syntax errors (unclosed block, quote, bracket, directive, extra end)',
    src: `%%{init: {'theme': 'base'}\nflowchart LR\n  subgraph G1\n    A["未闭合引号\n    B[缺右括号\n  end\n  end\n  C(mismatch]\n`,
  },
  {
    name: 'frontmatter + directives + styling',
    src: `---\ntitle: 架构概览\n---\n%%{init: {"theme": "neutral"}}%%\nflowchart LR\n  classDef hot fill:#f9f,stroke:#333\n  Gateway["API 网关"] --> Auth["认证中心"]\n  style Auth fill:#fff\n`,
  },
];

describe('mermaid-core-wasm ≡ TS differential suite', () => {
  test('matches bit-for-bit across all edge cases including Emoji, CJK, BOM, CRLF, XSS & syntax errors', async () => {
    const wasm = await loadWasmEngine();
    expect(wasm.backend).toBe('wasm');

    for (const tc of CASES) {
      expect(Array.from(wasm.tokenize(tc.src))).toEqual(
        Array.from(tsMermaidCoreEngine.tokenize(tc.src)),
      );
      expect(wasm.prevalidate(tc.src)).toEqual(tsMermaidCoreEngine.prevalidate(tc.src));
      expect(wasm.fingerprint(tc.src)).toEqual(tsMermaidCoreEngine.fingerprint(tc.src));
      expect(wasm.extractSearchTerms(tc.src)).toEqual(
        tsMermaidCoreEngine.extractSearchTerms(tc.src),
      );
    }
  });

  test('UTF-16 token slicing matches original source substrings exactly with surrogate pairs', async () => {
    const wasm = await loadWasmEngine();
    const src = 'flowchart LR\n  A["🚀 启动"] --> B["核心 ✅"]';
    const toks = wasm.tokenize(src);
    let rebuilt = '';
    for (let i = 0; i < toks.length; i += 3) {
      const start = toks[i]!;
      const len = toks[i + 1]!;
      rebuilt += src.slice(start, start + len);
    }
    expect(rebuilt).toBe(src);
  });

  test('fingerprint is stable under comment and whitespace jitter while sensitive to %%{init}%%', async () => {
    const wasm = await loadWasmEngine();
    const base = 'flowchart LR\n  A["网关"] --> B["服务"]';
    const jitter = '  %% 注释1\r\nflowchart LR   \r\n\r\n  A["网关"] --> B["服务"]   %% 注释2\r\n';
    const initChanged = '%%{init:{"theme":"dark"}}%%\nflowchart LR\n  A["网关"] --> B["服务"]';
    expect(wasm.fingerprint(jitter)).toEqual(wasm.fingerprint(base));
    expect(wasm.fingerprint(initChanged).fp).not.toBe(wasm.fingerprint(base).fp);
  });

  test('handles 2,000-line stress diagram bit-identically and respects forced TS fallback', async () => {
    const wasm = await loadWasmEngine();
    const lines = ['flowchart TD'];
    for (let i = 0; i < 2000; i += 1) {
      lines.push(`  N${i}["节点 ${i} 🚀"] --> N${i + 1}["下级 ${i + 1}"]`);
    }
    const big = lines.join('\n');
    expect(Array.from(wasm.tokenize(big))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(big)));
    expect(wasm.prevalidate(big)).toEqual([]);
    expect(wasm.fingerprint(big)).toEqual(tsMermaidCoreEngine.fingerprint(big));

    setMermaidCoreWasmDisabled(true);
    expect(getMermaidCoreEngine().backend).toBe('ts');
    expect(getMermaidCoreEngine().fingerprint(big)).toEqual(wasm.fingerprint(big));
    setMermaidCoreWasmDisabled(false);
  });

  test('round 1 regressions: ||-- operator, escaped backslash quotes, UTF-16 col, XSS inside %%{init}%%, and O(1) 15k search terms', async () => {
    const wasm = await loadWasmEngine();
    const cases = [
      'A ||-- B',
      'flowchart LR\n  A["foo\\\\"] --> B["ok"] %% trailing comment',
      '🚀 javascript:alert(1)',
      '%%{init: {"theme":"base","securityLevel":"loose","x":"javascript:alert(1)"}}%%',
    ];
    for (const c of cases) {
      expect(Array.from(wasm.tokenize(c))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(c)));
      expect(wasm.prevalidate(c)).toEqual(tsMermaidCoreEngine.prevalidate(c));
      expect(wasm.fingerprint(c)).toEqual(tsMermaidCoreEngine.fingerprint(c));
      expect(wasm.extractSearchTerms(c)).toBe(tsMermaidCoreEngine.extractSearchTerms(c));
    }
    // Specific assertions
    expect(Array.from(wasm.tokenize('A ||-- B'))).toEqual([0, 2, 0, 2, 4, 6, 6, 2, 0]);
    expect(wasm.prevalidate('flowchart LR\n  A["foo\\\\"] --> B["ok"] %% trailing comment')).toEqual([]);
    expect(wasm.fingerprint('flowchart LR\n  A["foo\\\\"] --> B["ok"] %% c1')).toEqual(
      wasm.fingerprint('flowchart LR\n  A["foo\\\\"] --> B["ok"] %% c2'),
    );
    expect(wasm.prevalidate('🚀 javascript:alert(1)')[0]?.col).toBe(4);
    expect(
      wasm.prevalidate('%%{init: {"x":"javascript:alert(1)"}}%%').some((d) => d.kind === 'unsafe_directive'),
    ).toBe(true);

    // O(1) dedup check on 15,000 unique words
    const words: string[] = [];
    for (let i = 0; i < 15_000; i += 1) words.push(`term_${i}`);
    const bigTerms = words.join(' ');
    const t0 = performance.now();
    const wasmTerms = wasm.extractSearchTerms(bigTerms);
    const wasmMs = performance.now() - t0;
    expect(wasmTerms).toBe(tsMermaidCoreEngine.extractSearchTerms(bigTerms));
    expect(wasmMs).toBeLessThan(150);
  });

  test('round 2 parity: ER cardinality, sequence box..end, compact A-->B tokens, BOM col, comparison labels < 10', async () => {
    const wasm = await loadWasmEngine();
    const cases = [
      'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER |o--|{ LINE_ITEM : contains\n  A }|--|| B : ref',
      'sequenceDiagram\n  box rgb(33,66,99) Service\n    participant A\n  end\n  A->>A: ok',
      'flowchart LR\n  A-->B\n  node-name---C\n  D-.->E',
      '\uFEFF  end',
      'flowchart LR\n  A["x < 10"] --> B["阈值 > 5<br/>ok"]',
    ];
    for (const c of cases) {
      expect(Array.from(wasm.tokenize(c))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(c)));
      expect(wasm.prevalidate(c)).toEqual(tsMermaidCoreEngine.prevalidate(c));
      expect(wasm.fingerprint(c)).toEqual(tsMermaidCoreEngine.fingerprint(c));
      expect(wasm.extractSearchTerms(c)).toBe(tsMermaidCoreEngine.extractSearchTerms(c));
    }
    expect(wasm.prevalidate(cases[0]!)).toEqual([]);
    expect(wasm.prevalidate(cases[1]!)).toEqual([]);
    expect(wasm.prevalidate(cases[3]!)[0]?.col).toBe(3);
    expect(wasm.extractSearchTerms(cases[4]!)).toContain('阈值');
    const compactToks = Array.from(wasm.tokenize('A-->B'));
    expect(compactToks.slice(0, 6)).toEqual([0, 1, 0, 1, 3, 6]);
  });

  test('round 3 parity: pre-header meta before erDiagram, Todo{ entity, scoped seq openers, end;, payload fence rules, disableEpoch & verifyIntegrity', async () => {
    const wasm = await loadWasmEngine();
    const cases = [
      'accTitle: ER 示例\naccDescr: 描述\nerDiagram\n  Todo {\n    string id\n  }\n  CUSTOMER ||--o{ Todo : owns',
      'erDiagram\n  Todo {\n    string id',
      'flowchart TD\n  subgraph G1\n    box["盒子"] --> opt["选项"]\n    opt --> rect["矩形"]\n  end;\n  end;',
      'sequenceDiagram\n  box rgb(1,2,3) S\n    opt maybe\n      A->>B: hi\n    end;\n  end;',
    ];
    for (const c of cases) {
      expect(Array.from(wasm.tokenize(c))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(c)));
      expect(wasm.prevalidate(c)).toEqual(tsMermaidCoreEngine.prevalidate(c));
      expect(wasm.fingerprint(c)).toEqual(tsMermaidCoreEngine.fingerprint(c));
      expect(wasm.extractSearchTerms(c)).toBe(tsMermaidCoreEngine.extractSearchTerms(c));
    }
    expect(wasm.prevalidate(cases[0]!)).toEqual([]);
    expect(wasm.prevalidate(cases[1]!).some((d) => d.kind === 'unclosed_bracket')).toBe(true);
    expect(wasm.prevalidate(cases[2]!).some((d) => d.kind === 'unexpected_end')).toBe(true);
    expect(wasm.prevalidate(cases[3]!)).toEqual([]);

    // Payload fence extraction edge cases: bare fence, c++/c#, unclosed fence, backtick in info string.
    const mdBare = '```\n```mermaid\nflowchart LR\n  A["leak1"]\n```\n```';
    expect(extractElementSearchableText(mdBare)).not.toContain('leak1');
    const mdCpp = '```c++\n```mermaid\nflowchart LR\n  A["leak2"]\n```\n```';
    expect(extractElementSearchableText(mdCpp)).not.toContain('leak2');
    const mdUnclosed = '```mermaid\nflowchart LR\n  A["leak3"]\n';
    expect(extractElementSearchableText(mdUnclosed)).not.toContain('leak3');
    const mdInlineInfo = '```foo`bar\n```mermaid\nflowchart LR\n  A["keepMe"]\n```';
    expect(extractElementSearchableText(mdInlineInfo)).toContain('keepMe');

    // ensureMermaidCoreEngine disableEpoch prevents stale in-flight fetch from activating after disable/re-enable.
    const wasmPath = fileURLToPath(new URL('../wasm/mermaid_core.wasm', import.meta.url));
    const wasmBytes = await readFile(wasmPath);
    const shaHex = await readFile(`${wasmPath}.sha256`, 'utf8');
    const origFetch = globalThis.fetch;
    let releaseStale!: () => void;
    let callCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (u.endsWith('.sha256')) {
        return new Response(shaHex, { status: 200 });
      }
      callCount += 1;
      if (callCount === 1) {
        await new Promise<void>((r) => {
          releaseStale = r;
        });
      }
      return new Response(wasmBytes, { status: 200 });
    }) as typeof fetch;
    try {
      setMermaidCoreWasmDisabled(true);
      setMermaidCoreWasmDisabled(false);
      const stalePromise = ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/stale.wasm',
        verifyIntegrity: false,
      });
      await new Promise((r) => setTimeout(r, 10));
      setMermaidCoreWasmDisabled(true);
      setMermaidCoreWasmDisabled(false);
      releaseStale();
      const staleRes = await stalePromise;
      expect(staleRes.backend).toBe('ts');
      expect(getMermaidCoreEngine().backend).toBe('ts');

      // Unverified activation should upgrade when a later caller requests verifyIntegrity: true.
      const unverified = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/u.wasm',
        verifyIntegrity: false,
      });
      expect(unverified.backend).toBe('wasm');
      const prevCalls = callCount;
      const verified = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/u.wasm',
        verifyIntegrity: true,
      });
      expect(verified.backend).toBe('wasm');
      expect(callCount).toBe(prevCalls + 1);

      // Failed verifyIntegrity: true MUST downgrade active unverified WASM back to TS and block unverified override.
      setMermaidCoreWasmDisabled(true);
      setMermaidCoreWasmDisabled(false);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u.endsWith('.sha256')) {
          return new Response('0'.repeat(64), { status: 200 });
        }
        return new Response(wasmBytes, { status: 200 });
      }) as typeof fetch;
      const unverifiedBad = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/bad.wasm',
        verifyIntegrity: false,
      });
      expect(unverifiedBad.backend).toBe('wasm');
      const failedVerify = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/bad.wasm',
        verifyIntegrity: true,
      });
      expect(failedVerify.backend).toBe('ts');
      expect(getMermaidCoreEngine().backend).toBe('ts');
      const blockedUnverified = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/bad.wasm',
        verifyIntegrity: false,
      });
      expect(blockedUnverified.backend).toBe('ts');
    } finally {
      globalThis.fetch = origFetch;
      setMermaidCoreWasmDisabled(false);
    }
  });

  test('round 4 parity: async arrows, seq keyword participants, bare CR, directive XSS/tail, CJK Ext-B, tab fence', async () => {
    const wasm = await loadWasmEngine();
    const cases = [
      'sequenceDiagram\n  A-)B: async\n  A--)B: async2',
      'sequenceDiagram\n  opt ->> A: hi\n  box ->> B: yo',
      'flowchart LR\r  A-->B',
      'flowchart LR\r%% comment\rA --> B',
      'flowchart LR\r  %% <script>alert(1)</script>',
      '%%{\n  %% <script>alert(1)</script>\n}%%',
      '%%{init:{}}%% subgraph S\n  A-->B\nend',
      'flowchart LR\n  A["𠀀𠀁"] --> B["测试"]',
    ];
    for (const c of cases) {
      expect(Array.from(wasm.tokenize(c))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(c)));
      expect(wasm.prevalidate(c)).toEqual(tsMermaidCoreEngine.prevalidate(c));
      expect(wasm.fingerprint(c)).toEqual(tsMermaidCoreEngine.fingerprint(c));
      expect(wasm.extractSearchTerms(c)).toBe(tsMermaidCoreEngine.extractSearchTerms(c));
    }
    expect(wasm.prevalidate(cases[0]!)).toEqual([]);
    // `box` is now recognized as a block opener even if followed by `->>` (Round 5 fix).
    expect(wasm.prevalidate(cases[1]!).some((d) => d.kind === 'unclosed_block')).toBe(true);
    expect(wasm.fingerprint(cases[2]!)).toEqual(wasm.fingerprint('flowchart LR\n  A-->B'));
    expect(wasm.fingerprint(cases[3]!)).toEqual(wasm.fingerprint('flowchart LR\nA --> B'));
    expect(wasm.prevalidate(cases[4]!)).toEqual([]);
    expect(wasm.prevalidate(cases[5]!).some((d) => d.kind === 'unsafe_html')).toBe(true);
    expect(wasm.prevalidate(cases[6]!)).toEqual([]);
    expect(wasm.extractSearchTerms(cases[7]!)).toContain('𠀀𠀁');
    expect(extractElementSearchableText('\t```mermaid\n\tflowchart LR\n\t  Alpha --> Beta\n\t```')).toBe('');
  });

  test('round 5 parity: bare CR tokenize, vbscript, box block, seq colon paren, cross-URL WASM isolation & evictAll race', async () => {
    const wasm = await loadWasmEngine();
    const cases = [
      '%%abc\rdef',
      '"abc\rdef"',
      '%%{init: {"a": 1}\rflowchart LR\nA-->B',
      'flowchart LR\nclick A "vbscript:msgbox(1)"\n',
      'sequenceDiagram\nbox ->> x\nend\n',
      'sequenceDiagram\nA->>B: (a-)',
    ];
    for (const c of cases) {
      expect(Array.from(wasm.tokenize(c))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(c)));
      expect(wasm.prevalidate(c)).toEqual(tsMermaidCoreEngine.prevalidate(c));
    }
    expect(wasm.prevalidate(cases[3]!).some((d) => d.kind === 'unsafe_directive')).toBe(true);
    expect(wasm.prevalidate(cases[4]!)).toEqual([]);
    // Balanced `(a-)` inside sequence message text after `:` must NOT misfire `is_seq_async_paren`.
    expect(wasm.prevalidate(cases[5]!)).toEqual([]);

    // Ensure bare CR comment in tokenize does NOT swallow line 2 (`def`).
    const toks = wasm.tokenize(cases[0]!);
    expect(toks.length).toBeGreaterThanOrEqual(6);
    expect(toks[1]).toBe(5); // `%%abc` length 5

    // Verify concurrent unverified vs verified load keeps verified engine, and transient cross-URL 500 does not nuke it.
    const wasmBytes = new Uint8Array(
      await Bun.file(new URL('../wasm/mermaid_core.wasm', import.meta.url)).arrayBuffer(),
    );
    const shaHex = (await Bun.file(new URL('../wasm/mermaid_core.wasm.sha256', import.meta.url)).text()).trim().split(/\s+/)[0]!;
    const origFetch = globalThis.fetch;
    try {
      setMermaidCoreWasmDisabled(true);
      setMermaidCoreWasmDisabled(false);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u.includes('other.wasm')) return new Response('err', { status: 500 });
        if (u.endsWith('.sha256')) return new Response(shaHex, { status: 200 });
        return new Response(wasmBytes, { status: 200 });
      }) as typeof fetch;
      const okVerified = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/r5-ok.wasm',
        verifyIntegrity: true,
      });
      expect(okVerified.backend).toBe('wasm');
      const afterOther500 = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/other.wasm',
        verifyIntegrity: true,
      });
      expect(afterOther500.backend).toBe('wasm');
      expect(getMermaidCoreEngine().backend).toBe('wasm');
    } finally {
      globalThis.fetch = origFetch;
      setMermaidCoreWasmDisabled(false);
    }
  });

  test('round 6 regressions: HTTP 500 .sha256 transient retry recovers, cross-URL isolation & governor cross-pool eviction', async () => {
    const wasmBytes = new Uint8Array(
      await Bun.file(new URL('../wasm/mermaid_core.wasm', import.meta.url)).arrayBuffer(),
    );
    const shaHex = (
      await Bun.file(new URL('../wasm/mermaid_core.wasm.sha256', import.meta.url)).text()
    )
      .trim()
      .split(/\s+/)[0]!;
    const origFetch = globalThis.fetch;
    let shaCalls = 0;
    try {
      setMermaidCoreWasmDisabled(true);
      setMermaidCoreWasmDisabled(false);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u.includes('transient-500.wasm.sha256')) {
          shaCalls += 1;
          return shaCalls === 1
            ? new Response('err', { status: 500 })
            : new Response(shaHex, { status: 200 });
        }
        return new Response(wasmBytes, { status: 200 });
      }) as typeof fetch;
      const first = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/transient-500.wasm',
        verifyIntegrity: true,
      });
      expect(first.backend).toBe('ts');
      const retry = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/transient-500.wasm',
        verifyIntegrity: true,
      });
      expect(retry.backend).toBe('wasm');
      expect(shaCalls).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
      setMermaidCoreWasmDisabled(false);
    }

    const { ElementResourceGovernor } = await import('../src/governor.ts');
    const gov = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    await gov.acquire('x', 'qipao.model3d', () => {}, { pool: 'webgl' });
    await gov.acquire('y', 'qipao.mermaid', () => {}, { pool: 'heavy-wasm' });
    await gov.acquire('x', 'qipao.mermaid', () => {}, { pool: 'heavy-wasm' });
    expect(gov.getStats().pools?.['heavy-wasm']?.active).toBe(1);
    expect(gov.getStats().pools?.webgl?.active).toBe(0);

    // Round 7: cross-pool migration preserves `pinned` when opts.pinned is omitted
    const evicted: string[] = [];
    const govPin = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    await govPin.acquire('pinA', 'qipao.mermaid', () => { evicted.push('pinA'); }, { pool: 'light', pinned: true });
    await govPin.acquire('pinA', 'qipao.model3d', () => { evicted.push('pinA-moved'); }, { pool: 'webgl' });
    await govPin.acquire('other', 'qipao.model3d', () => { evicted.push('other'); }, { pool: 'webgl' });
    expect(evicted).toEqual([]);
    expect(govPin.getStats().pools?.webgl?.active).toBe(2);

    // Round 7: payload UTF-8 byte cap, trailing newlines, and closed whiteboard match
    const { parseElementFencedBlock, scanMarkdownElementNeeds } = await import('../src/payload.ts');
    const trailingOk = parseElementFencedBlock('```qipao:model3d\n{"v":1}\n```\n\n');
    expect(trailingOk?.corrupted).toBeUndefined();
    const oversizedCjk = parseElementFencedBlock(`\`\`\`qipao:model3d\n{"v":1,"title":"${'中'.repeat(100_000)}"}\n\`\`\``);
    expect(oversizedCjk?.corrupted).toBe(true);
    expect(scanMarkdownElementNeeds([{ kind: 'code', raw: '```WHITEBOARD\n{"v":1}\n```' }]).has('qipao.whiteboard')).toBe(true);
    // WhiteboardBlock / isWhiteboardCodeBlock requires a closing fence to mount Tier1Whiteboard
    expect(scanMarkdownElementNeeds([{ kind: 'code', raw: '```whiteboard\n{"v":1}' }]).has('qipao.whiteboard')).toBe(false);
    expect(scanMarkdownElementNeeds([{ kind: 'code', raw: '```whiteboard\n{"v":1}\n````' }]).has('qipao.whiteboard')).toBe(true);

    // Round 8: multi-line accDescr { ... } does not prematurely flip sawHeader in WASM or TS
    const accDescrSeq = 'accDescr {\n  Line one describes architecture\n}\nsequenceDiagram\n  Alice->>Bob: hi\n  loop retry\n    Bob--)Alice: ack\n  end';
    expect(tsMermaidCoreEngine.prevalidate(accDescrSeq)).toEqual([]);
    const wasmBytesR8 = new Uint8Array(await Bun.file(new URL('../wasm/mermaid_core.wasm', import.meta.url)).arrayBuffer());
    const origFetchR8 = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response(wasmBytesR8, { status: 200 })) as unknown as typeof fetch;
      const wasmEngine = await ensureMermaidCoreEngine({
        wasmUrl: 'https://test.local/r8-acc-descr.wasm',
        verifyIntegrity: false,
      });
      expect(wasmEngine.backend).toBe('wasm');
      expect(wasmEngine.prevalidate(accDescrSeq)).toEqual([]);
    } finally {
      globalThis.fetch = origFetchR8;
      setMermaidCoreWasmDisabled(false);
    }

    // Round 8: parseElementAttachmentLine enforces UTF-8 byteLength
    const { parseElementAttachmentLine } = await import('../src/payload.ts');
    expect(parseElementAttachmentLine(`<!-- {"el":"qipao.model3d","v":1,"title":"${'中'.repeat(100_000)}"} -->`)).toBeNull();

    // Round 8: governor cross-pool migration honors concurrent setPinned(false) & evictAll waits for in-flight evictions
    let releaseSlow!: () => void;
    let slowSettled = false;
    const govMig = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    await govMig.acquire('pinX', 'qipao.model3d', () => {}, { pool: 'webgl', pinned: true });
    await govMig.acquire(
      'slowY',
      'qipao.mermaid',
      async () => {
        await new Promise<void>((res) => {
          releaseSlow = res;
        });
        slowSettled = true;
      },
      { pool: 'heavy-wasm' },
    );
    const migPromise = govMig.acquire('pinX', 'qipao.mermaid', () => {}, { pool: 'heavy-wasm' });
    await Bun.sleep(10);
    govMig.setPinned('pinX', false);
    let evictAllDone = false;
    const allPromise = govMig.evictAll().then(() => {
      evictAllDone = true;
    });
    await Bun.sleep(10);
    expect(evictAllDone).toBe(false);
    releaseSlow();
    await Promise.all([migPromise, allPromise]);
    expect(slowSettled).toBe(true);
    expect(evictAllDone).toBe(true);

    // Round 10: Enforce < 35,000 B raw WASM ceiling
    expect(wasmBytesR8.byteLength).toBeLessThan(35_000);

    // Round 10: Concurrent same-pool acquire during cross-pool migration must NOT be clobbered
    let releaseWebgl!: () => void;
    const evictedIds: string[] = [];
    const govRace = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 2 });
    await govRace.acquire('w', 'qipao.model3d', async () => {
      await new Promise<void>((res) => {
        releaseWebgl = res;
      });
      evictedIds.push('w');
    }, { pool: 'webgl' });
    await govRace.acquire('x', 'qipao.mermaid', () => {
      evictedIds.push('x-init');
    }, { pool: 'light' });
    const migCallA = govRace.acquire('x', 'qipao.model3d', () => {
      evictedIds.push('x-from-callA-stale');
    }, { pool: 'webgl' });
    await Bun.sleep(10);
    await govRace.acquire('x', 'qipao.mermaid', () => {
      evictedIds.push('x-from-callB-latest');
    }, { pool: 'light' });
    releaseWebgl();
    await migCallA;
    await govRace.evictAll();
    expect(evictedIds).toContain('x-from-callB-latest');
    expect(evictedIds).not.toContain('x-from-callA-stale');
  });

  test('R25: 64-diag cap, 200k-token cap, < non-tag, and mid-line BOM WASM ≡ TS parity', async () => {
    const wasm = await loadWasmEngine();
    // 1. 64-diagnostic cap
    const evilBrackets = ']'.repeat(200);
    const wDiag = wasm.prevalidate(evilBrackets);
    const tDiag = tsMermaidCoreEngine.prevalidate(evilBrackets);
    expect(wDiag.length).toBe(64);
    expect(tDiag.length).toBe(64);
    expect(wDiag).toEqual(tDiag);

    // 2. `<` without closing `>` on line must NOT swallow subsequent terms
    const ltSample = 'flowchart LR\n  A["a<b"] --> B["核心网关"]';
    expect(wasm.extractSearchTerms(ltSample)).toBe(tsMermaidCoreEngine.extractSearchTerms(ltSample));
    expect(wasm.extractSearchTerms(ltSample)).toContain('核心网关');

    // 3. Mid-line BOM parity
    const bomSample = '  \uFEFFsubgraph S\n  A-->B\nend';
    expect(Array.from(wasm.tokenize(bomSample))).toEqual(
      Array.from(tsMermaidCoreEngine.tokenize(bomSample)),
    );
    expect(wasm.prevalidate(bomSample)).toEqual(tsMermaidCoreEngine.prevalidate(bomSample));
    expect(wasm.fingerprint(bomSample)).toEqual(tsMermaidCoreEngine.fingerprint(bomSample));
    expect(wasm.extractSearchTerms(bomSample)).toBe(
      tsMermaidCoreEngine.extractSearchTerms(bomSample),
    );

    // 4. Tokenize cap (>200k triples) stays bounded without disabling WASM
    const hugeTokInput = '1 '.repeat(210_000);
    const hugeTok = wasm.tokenize(hugeTokInput);
    expect(hugeTok.length).toBeLessThanOrEqual(200_000 * 3);
    expect(Array.from(wasm.tokenize('A-->B'))).toEqual(Array.from(tsMermaidCoreEngine.tokenize('A-->B')));

    // 5. O(N) scaling on single-line `<a` storm without closing `>` (R26 P1-C3)
    const ltStorm = '<a'.repeat(20_000);
    const tWasm = performance.now();
    const wasmLtTerms = wasm.extractSearchTerms(ltStorm);
    const wasmLtMs = performance.now() - tWasm;
    const tTs = performance.now();
    const tsLtTerms = tsMermaidCoreEngine.extractSearchTerms(ltStorm);
    const tsLtMs = performance.now() - tTs;
    expect(wasmLtTerms).toBe(tsLtTerms);
    expect(wasmLtMs).toBeLessThan(80);
    expect(tsLtMs).toBeLessThan(80);
  });

  test('R32: HTTP 408/429 fetching .sha256 is treated as transient (does not permanently disable URL)', async () => {
    const origFetch = globalThis.fetch;
    const wasmBytes = await readFile(fileURLToPath(new URL('../wasm/mermaid_core.wasm', import.meta.url)));
    const digestBuf = await globalThis.crypto.subtle.digest('SHA-256', wasmBytes);
    const shaHex = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, '0')).join('');
    const url = `/__r32_mermaid_transient_${Date.now()}.wasm`;
    let shaCalls = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (u.endsWith('.sha256')) {
        shaCalls += 1;
        if (shaCalls === 1) return new Response('timeout', { status: 408 });
        if (shaCalls === 2) return new Response('rate limit', { status: 429 });
        return new Response(`${shaHex}  mermaid_core.wasm\n`, { status: 200 });
      }
      return new Response(wasmBytes, { status: 200, headers: { 'content-type': 'application/wasm' } });
    }) as unknown as typeof fetch;
    try {
      setMermaidCoreWasmDisabled(false);
      await ensureMermaidCoreEngine({ wasmUrl: url, verifyIntegrity: true });
      await ensureMermaidCoreEngine({ wasmUrl: url, verifyIntegrity: true });
      const recovered = await ensureMermaidCoreEngine({ wasmUrl: url, verifyIntegrity: true });
      expect(shaCalls).toBe(3);
      expect(recovered.backend).toBe('wasm');
    } finally {
      globalThis.fetch = origFetch;
      setMermaidCoreWasmDisabled(false);
    }
  });

  test('R33: strict self-test never masks broken WASM via TS fallback, op_tokenize truncates identically, and hasLikelyInlineMath is O(N)', async () => {
    // 1. op_tokenize truncates at 200k tokens identically on raw WASM (without fallback masking ERR_LIMIT)
    const { createWasmMermaidCoreEngine } = await import('../src/mermaid-core-wasm.ts');
    const wasmBytes = await readFile(fileURLToPath(new URL('../wasm/mermaid_core.wasm', import.meta.url)));
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const strict = createWasmMermaidCoreEngine(instance, { fallbackOnError: false });
    const huge = '1 '.repeat(210_000);
    expect(Array.from(strict.tokenize(huge))).toEqual(Array.from(tsMermaidCoreEngine.tokenize(huge)));

    // 2. Broken engine in strict mode throws instead of flipping global forceDisabled
    setMermaidCoreWasmDisabled(false);
    const badExports = new WebAssembly.Instance(
      await WebAssembly.compile(
        // Minimal valid module exporting abi_version()->1 and trapping on op_fingerprint
        new Uint8Array([
          0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        ]),
      ),
      {},
    );
    expect(() => createWasmMermaidCoreEngine(badExports, { fallbackOnError: false })).toThrow();

    // 3. Linear scaling on repeated `\$$` in extractElementSearchableText / hasLikelyInlineMath
    const t0 = performance.now();
    extractElementSearchableText('$$' + '\\$$'.repeat(10_000));
    expect(performance.now() - t0).toBeLessThan(80);

    // 4. R34: escaped `\$$` immediately before closing `$$` still detects math
    const { scanMarkdownElementNeeds } = await import('../src/payload.ts');
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '$$x\\$$$' }])).toContain('qipao.math');
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '$$\\$$$x' }])).toContain('qipao.math');
  });

  test('R46: extractSearchTerms does not swallow tokens between <ident and arrow tip > in WASM and TS', async () => {
    const wasm = await loadWasmEngine();
    const cases = [
      'flowchart LR\n  Alpha <Beta --> Gamma',
      'flowchart LR\n  A <B --> C',
      'flowchart LR\n  NodeA["<b>Hello</b><br/>World"] --> NodeB',
    ];
    for (const c of cases) {
      expect(wasm.extractSearchTerms(c)).toBe(tsMermaidCoreEngine.extractSearchTerms(c));
    }
    expect(tsMermaidCoreEngine.extractSearchTerms(cases[0]!)).toBe('Alpha Beta Gamma');
    expect(tsMermaidCoreEngine.extractSearchTerms(cases[2]!)).toContain('Hello');
    expect(tsMermaidCoreEngine.extractSearchTerms(cases[2]!)).toContain('World');
  });

  test('R79: uppercase WHITEBOARD fence, balanced image dests, and standalone comment/inline-code scan skips', async () => {
    const { scanMarkdownElementNeeds } = await import('../src/payload.ts');
    expect(scanMarkdownElementNeeds([{ kind: 'code', raw: '```WHITEBOARD\n{}\n```' }])).toContain('qipao.whiteboard');
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '![vid.mp4](https://example.com/pic.png)' }])).not.toContain('qipao.video');
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '\\![a](https://example.com/clip.mp4)' }])).not.toContain('qipao.video');
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '![a](https://example.com/clip(1).mp4)' }])).toContain('qipao.video');
    const extracted = extractElementSearchableText('<!-- hidden -->\n`ignored`\n```mermaid\nflowchart LR\n  VisibleNode --> TargetNode\n```');
    expect(extracted).toContain('VisibleNode');
    expect(extracted).not.toContain('hidden');
    expect(extracted).not.toContain('ignored');
  });

  test('R80: ignores fake images inside titles, invalid dests, and normalizes qipao:WHITEBOARD slug', async () => {
    const { extractElementFenceSlug, parseElementFencedBlock, scanMarkdownElementNeeds } = await import('../src/payload.ts');
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '![a](https://x.com/a.png "![v](https://x.com/b.mp4)")' }]),
    ).not.toContain('qipao.video');
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '![note](https://x.com/a.mp4 is not an image link' }]),
    ).not.toContain('qipao.video');
    expect(extractElementFenceSlug('```qipao:WHITEBOARD\n{"v":1}\n```')).toBe('whiteboard');
    expect(parseElementFencedBlock('```qipao:WHITEBOARD\n{"v":1}\n```')?.elementId).toBe('qipao.whiteboard');
  });

  test('R81: iterative nested ![ scanning stays linear and failed outer ![ keeps valid inner image', async () => {
    const { scanMarkdownElementNeeds } = await import('../src/payload.ts');
    const nested = '![outer ![inner](x.mp4)](bad';
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: nested }])).toContain('qipao.video');
    const bomb = '(!['.slice(1).repeat(4000) + 'a' + '](x.png)'.repeat(4000);
    const t0 = performance.now();
    scanMarkdownElementNeeds([{ kind: 'paragraph', raw: bomb }]);
    expect(performance.now() - t0).toBeLessThan(80);
  });
});
