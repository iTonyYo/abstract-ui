import { describe, expect, test } from 'bun:test';
import {
  AllowAllFreeEntitlementProvider,
  collectAllowedElementAssetRefs,
  DefaultElementArtifactResolver,
  ElementRegistry,
  ElementResourceGovernor,
  extractElementSearchableText,
  OFFICIAL_ELEMENT_MANIFESTS,
  parseElementAttachmentLine,
  parseElementBlock,
  parseElementFencedBlock,
  resolveEnabledElementIds,
  scanMarkdownElementNeeds,
  serializeElementAttachmentLine,
  serializeElementFencedBlock,
  stringifyCanonicalElementJson,
} from '../src/index.ts';

describe('@qipao/element-sdk manifest, payload, registry, and resource governor', () => {
  test('all official manifests are lightweight (< 8 KB JSON), namespaced, and follow default enable policy', () => {
    const serialized = JSON.stringify(OFFICIAL_ELEMENT_MANIFESTS);
    expect(serialized.length).toBeLessThan(8192);
    for (const m of OFFICIAL_ELEMENT_MANIFESTS) {
      expect(m.id).toMatch(/^[a-z0-9]+\.[a-z0-9]+$/);
      expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
    const defaults = resolveEnabledElementIds(null);
    expect(defaults.has('qipao.whiteboard')).toBe(true);
    expect(defaults.has('qipao.pdf')).toBe(true);
    expect(defaults.has('qipao.math')).toBe(true);
    expect(defaults.has('qipao.table')).toBe(true);
    expect(defaults.has('qipao.video')).toBe(true);
    expect(defaults.has('qipao.model3d')).toBe(false);
    expect(AllowAllFreeEntitlementProvider.canUse('qipao.model3d', 'editor').allowed).toBe(true);
  });

  test('Gate 1 AST scanner returns empty set for plain prose and exact IDs for mixed notes', () => {
    expect(
      scanMarkdownElementNeeds([
        { kind: 'heading', raw: '# 标题' },
        { kind: 'paragraph', raw: '这是一段纯文本笔记，没有任何扩展元件。' },
      ]).size,
    ).toBe(0);

    const mixed = scanMarkdownElementNeeds([
      { kind: 'paragraph', raw: '公式 $E=mc^2$ 展示' },
      { kind: 'table', raw: '| A | B |\n| --- | --- |\n| 1 | 2 |' },
      { kind: 'code', raw: '```whiteboard\n{"v":1,"s":[]}\n```' },
      {
        kind: 'paragraph',
        raw: '[housing.step](/api/uploads/files/a.qpe)<!-- {"embed":"true","element":"qipao.model3d","v":1} -->',
      },
      { kind: 'paragraph', raw: '![clip.mp4](/api/uploads/files/v.qpe)' },
      { kind: 'paragraph', raw: '[clip2.mp4](/api/uploads/files/v2.qpe)<!-- {"embed":"true"} -->' },
      { kind: 'paragraph', raw: '[doc.pdf](/api/uploads/files/d.qpe)<!-- {"embed":"true","preview":"true"} -->' },
      { kind: 'paragraph', raw: '[part.step](/api/uploads/files/p.qpe)<!-- {"embed":"true"} -->' },
      { kind: 'paragraph', raw: 'costs $10 and $20, mention report.pdf <!-- note -->' },
      { kind: 'paragraph', raw: '[off.mp4](/api/uploads/files/o.qpe)<!-- {"embed":"false"} -->' },
      { kind: 'paragraph', raw: 'inline `$x+1$` and `![a.mp4](/a.mp4)` code' },
    ]);
    expect(Array.from(mixed).sort()).toEqual([
      'qipao.math',
      'qipao.model3d',
      'qipao.pdf',
      'qipao.table',
      'qipao.video',
      'qipao.whiteboard',
    ]);
    expect(
      scanMarkdownElementNeeds([
        { kind: 'paragraph', raw: 'costs $10 and $20, mention report.pdf <!-- note -->' },
        { kind: 'paragraph', raw: '[off.mp4](/api/uploads/files/o.qpe)<!-- {"embed":"false"} -->' },
        { kind: 'paragraph', raw: 'inline `$x+1$` and `![a.mp4](/a.mp4)` code' },
      ]).size,
    ).toBe(0);
  });

  test('Form A & Form B lossless round-trip, canonical key order, --> escaping, and corruption recovery', () => {
    const jsonA = stringifyCanonicalElementJson({ z: 1, a: 'evil --> breakout' });
    expect(jsonA).toBe('{"a":"evil --\\u003e breakout","z":1}');

    const fenced = serializeElementFencedBlock('model3d', {
      v: 1,
      id: 'el_1',
      h: 500,
      title: '外壳装配体',
      assets: { main: '/api/uploads/files/h.qpe' },
      poster: '/api/uploads/files/p.qpe',
      state: { up: 'z', bookmarks: [{ label: '顶面螺栓孔', cam: [1, 2, 3] }] },
    });
    const parsedA = parseElementFencedBlock(fenced)!;
    expect(parsedA.elementId).toBe('qipao.model3d');
    expect(parsedA.corrupted).toBeUndefined();
    expect(parsedA.payload.h).toBe(500);
    expect(collectAllowedElementAssetRefs(parsedA).sort()).toEqual([
      '/api/uploads/files/h.qpe',
      '/api/uploads/files/p.qpe',
    ]);

    const att = serializeElementAttachmentLine({
      name: 'housing.step',
      href: '/api/uploads/files/h.qpe',
      elementId: 'qipao.model3d',
      payload: {
        v: 1,
        h: 520,
        poster: '/api/uploads/files/p.qpe',
        state: { up: 'z', mode: 'shaded', pins: [{ label: '干涉点' }] },
      },
    });
    const parsedB = parseElementAttachmentLine(att)!;
    expect(parsedB.form).toBe('attachment');
    expect(parsedB.elementId).toBe('qipao.model3d');
    expect(parsedB.href).toBe('/api/uploads/files/h.qpe');
    expect(extractElementSearchableText(att)).toContain('housing.step');
    expect(extractElementSearchableText(att)).toContain('干涉点');

    const bad = parseElementBlock('```qipao:model3d\n{broken\n```')!;
    expect(bad.corrupted).toBe(true);
    expect(bad.elementId).toBe('qipao.model3d');
  });

  test('ElementRegistry filters disabled insert commands and matches dropped CAD/point-cloud files', () => {
    const reg = new ElementRegistry({ enabledIds: ['qipao.whiteboard', 'qipao.table'] });
    expect(reg.matchFile('housing.step', '')).toBeNull();
    expect(reg.getInsertCommands().some((c) => c.elementId === 'qipao.model3d')).toBe(false);

    reg.setEnabledSet(['qipao.model3d']);
    expect(reg.matchFile('housing.step', '')?.id).toBe('qipao.model3d');
    expect(reg.matchFile('scan.laz', '')?.id).toBe('qipao.model3d');
    expect(reg.matchFile('cloud.ply', '')?.id).toBe('qipao.model3d');
    expect(reg.getInsertCommands().map((c) => c.elementId)).toEqual(['qipao.model3d']);
  });

  test('ElementResourceGovernor enforces LRU cap and invokes evict before exceeding maxInstances', async () => {
    const gov = new ElementResourceGovernor(3);
    const evicted: string[] = [];
    await gov.acquire('m1', 'qipao.model3d', () => { evicted.push('m1'); });
    await gov.acquire('m2', 'qipao.model3d', () => { evicted.push('m2'); });
    await gov.acquire('m3', 'qipao.model3d', () => { evicted.push('m3'); });
    gov.touch('m1');
    await new Promise((r) => setTimeout(r, 4));
    await gov.acquire('m4', 'qipao.model3d', () => { evicted.push('m4'); });
    expect(gov.getActiveCount()).toBe(3);
    expect(evicted).toEqual(['m2']);
    expect(gov.isActive('m2')).toBe(false);
    expect(gov.isActive('m1')).toBe(true);
  });

  test('DefaultElementArtifactResolver verifies SHA-256 SRI integrity', async () => {
    const bytes = new TextEncoder().encode('hello qipao').buffer;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const expected = `sha256-${btoa(String.fromCharCode(...digest))}`;
    expect(await DefaultElementArtifactResolver.verifyIntegrity!(bytes, expected)).toBe(true);
    expect(await DefaultElementArtifactResolver.verifyIntegrity!(bytes, 'sha256-bad')).toBe(false);
  });

  test('Round 19: scanMarkdownElementNeeds handles non-crossing embeds, escapes, empty $$ and list video', () => {
    // Non-crossing comment embed check: unrelated .pdf / "embed": true must NOT trigger qipao.pdf
    expect(
      scanMarkdownElementNeeds([
        { kind: 'paragraph', raw: 'See [site](https://a.com)<!-- ok --> mention report.pdf and "embed": true' },
      ]).has('qipao.pdf'),
    ).toBe(false);
    expect(
      scanMarkdownElementNeeds([
        { kind: 'paragraph', raw: 'See [pic](/a.png)<!-- {"embed":"true","element":"qipao.other"} --> and report.pdf' },
      ]).has('qipao.pdf'),
    ).toBe(false);
    const tDos = performance.now();
    scanMarkdownElementNeeds([{ kind: 'paragraph', raw: '[a](b)<!-- '.repeat(4000) }]);
    expect(performance.now() - tDos).toBeLessThan(100);
    // Backslash-escaped backtick & exact backtick run length
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: 'Literal \\` and $x^2$ and `end`' }]).has('qipao.math'),
    ).toBe(true);
    // Unmatched double backtick run ignores single ticks so $x^2$ stays outside code;
    // single tick run skips double ticks and closes on matching single tick
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: 'Code ``a and $x^2$ and `end`' }]).has('qipao.math'),
    ).toBe(true);
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: 'Code `a `` and $x^2$ and `end' }]).has('qipao.math'),
    ).toBe(false);
    // Escaped closing \$ & whitespace-only $$  $$ must NOT trigger math
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: 'Price is $foo\\$ bar' }]).has('qipao.math'),
    ).toBe(false);
    expect(
      scanMarkdownElementNeeds([{ kind: 'paragraph', raw: 'Empty $$  $$ here' }]).has('qipao.math'),
    ).toBe(false);
    // List item video embed
    expect(
      scanMarkdownElementNeeds([{ kind: 'list', raw: '- ![demo](/api/uploads/files/demo.mp4)' }]).has('qipao.video'),
    ).toBe(true);
    // Balanced parentheses in embed URLs (R20)
    expect(
      scanMarkdownElementNeeds([
        { kind: 'paragraph', raw: '[doc](/api/uploads/files/a(1).pdf)<!-- {"embed":"true"} -->' },
      ]).has('qipao.pdf'),
    ).toBe(true);
    expect(
      scanMarkdownElementNeeds([
        { kind: 'paragraph', raw: '[part(1).step](/api/uploads/files/abc(2).qpe)<!-- {"embed":"true"} -->' },
      ]).has('qipao.model3d'),
    ).toBe(true);
    // Alternating distinct unclosed backtick runs stay linear (R20)
    const backtickStress = Array.from({ length: 800 }, (_, i) => '`'.repeat(i + 1) + 'a').join('');
    const t0 = performance.now();
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: backtickStress }]).size).toBe(0);
    expect(performance.now() - t0).toBeLessThan(80);
    // Balanced bracket label & linear backslash scan (R21)
    expect(
      scanMarkdownElementNeeds([
        { kind: 'paragraph', raw: '[a.pdf [v2]](/api/uploads/files/noext)<!-- {"embed":"true"} -->' },
      ]).has('qipao.pdf'),
    ).toBe(true);
    const bsStress = `(${'\\'.repeat(40_000)})<!-- {"embed":"true"} -->`;
    const t1 = performance.now();
    expect(scanMarkdownElementNeeds([{ kind: 'paragraph', raw: bsStress }]).size).toBe(0);
    expect(performance.now() - t1).toBeLessThan(80);
  });

  test('R26 P2-C8: concurrent evictAll() waits for in-flight teardown to complete', async () => {
    const gov = new ElementResourceGovernor(2);
    let teardownDone = false;
    let releaseTeardown!: () => void;
    await gov.acquire('inst-1', 'qipao.mermaid', () => new Promise<void>((res) => {
      releaseTeardown = () => {
        teardownDone = true;
        res();
      };
    }));
    const first = gov.evictAll();
    const second = gov.evictAll();
    let secondResolved = false;
    void second.then(() => {
      secondResolved = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(secondResolved).toBe(false);
    expect(teardownDone).toBe(false);
    releaseTeardown();
    await Promise.all([first, second]);
    expect(teardownDone).toBe(true);
    expect(secondResolved).toBe(true);
  });

  test('R28: governor eviction bail-out returning false keeps instance pinned and counted against pool cap', async () => {
    const gov = new ElementResourceGovernor(2);
    const evicted: string[] = [];
    await gov.acquire('a', 'qipao.mermaid', async () => false);
    await gov.acquire('b', 'qipao.mermaid', async () => {
      evicted.push('b');
    });
    // Acquiring 'c' tries 'a' first; 'a' returns false so it stays pinned & counted, and 'b' is evicted instead.
    await gov.acquire('c', 'qipao.mermaid', async () => {
      evicted.push('c');
    });
    expect(evicted).toEqual(['b']);
    const stats = gov.getStats();
    expect(stats.activeCount).toBe(2);
    expect(stats.activeIds.sort()).toEqual(['a', 'c']);
  });

  test('R29: unpinned bail-out stays unpinned at MRU tail while concurrent setPinned(true) is preserved', async () => {
    const gov = new ElementResourceGovernor(2);
    let aBail = true;
    const evicted: string[] = [];
    await gov.acquire('a', 'qipao.mermaid', async () => {
      if (aBail) return false;
      evicted.push('a');
    });
    await gov.acquire('b', 'qipao.mermaid', async () => {
      evicted.push('b');
    });
    // First eviction bails out in note mode (unpinned) -> 'a' moves to MRU tail still unpinned, 'b' is evicted.
    await gov.acquire('c', 'qipao.mermaid', async () => {
      evicted.push('c');
    });
    expect(evicted).toEqual(['b']);
    // Now 'c' is older than 'a' (wait: 'c' appended after 'a'), so acquiring 'd' evicts 'a' since 'a' is NOT permanently pinned!
    aBail = false;
    await gov.acquire('d', 'qipao.mermaid', async () => {
      evicted.push('d');
    });
    expect(evicted).toEqual(['b', 'a']);

    // Concurrent setPinned(true) during bail-out IS preserved.
    const gov2 = new ElementResourceGovernor(1);
    let releaseEvict!: () => void;
    const evicted2: string[] = [];
    await gov2.acquire('x', 'qipao.mermaid', () => new Promise<boolean>((res) => {
      releaseEvict = () => res(false);
    }));
    const acqY = gov2.acquire('y', 'qipao.mermaid', async () => {
      evicted2.push('y');
    });
    await Promise.resolve();
    gov2.setPinned('x', true);
    releaseEvict();
    await acqY;
    // Acquire 'z': 'x' must stay pinned so 'y' is evicted instead.
    await gov2.acquire('z', 'qipao.mermaid', async () => {
      evicted2.push('z');
    });
    expect(evicted2).toEqual(['y']);
  });

  test('R30: pendingPinOverrides applied on acquire insert and cleared by subsequent setPinned(false)', async () => {
    const gov = new ElementResourceGovernor(1);
    let releaseFirstEvict!: () => void;
    await gov.acquire('first', 'qipao.mermaid', () => new Promise<boolean>((res) => {
      releaseFirstEvict = () => res(true);
    }));
    // Start acquiring 'X' (waits behind evicting 'first') and call setPinned('X', true) mid-acquire.
    let xBail = true;
    const evicted: string[] = [];
    const acqX = gov.acquire('X', 'qipao.mermaid', async () => {
      if (xBail) return false;
      evicted.push('X');
    });
    await Promise.resolve();
    gov.setPinned('X', true);
    releaseFirstEvict();
    await acqX;

    // Now 'X' is pinned -> acquiring 'Y' must NOT evict 'X' ('Y' coexists above soft cap).
    await gov.acquire('Y', 'qipao.mermaid', async () => {
      evicted.push('Y');
    });
    expect(evicted).toEqual([]);
    expect(gov.getStats().activeIds).toEqual(['X', 'Y']);

    // Unpin 'X' -> stale pendingPinOverrides must be cleared so bail-out does NOT resurrect a zombie pin!
    gov.setPinned('X', false);
    // First attempt bails out (returns false) -> 'X' stays unpinned at MRU tail while 'Y' is evicted.
    await gov.acquire('Z', 'qipao.mermaid', async () => {
      evicted.push('Z');
    });
    expect(evicted).toEqual(['Y']);
    // Next attempt allows 'X' to evict -> proves 'X' was NOT stuck with a zombie pin!
    xBail = false;
    await gov.acquire('W', 'qipao.mermaid', async () => {
      evicted.push('W');
    });
    expect(evicted).toEqual(['Y', 'X', 'Z']);
  });

  test('R31: cross-pool migration honors concurrent setPinned(false) even when opts.pinned was true', async () => {
    const gov = new ElementResourceGovernor(1);
    let releaseFirstEvict!: () => void;
    await gov.acquire(
      'first',
      'qipao.mermaid',
      () => new Promise<void>((r) => {
        releaseFirstEvict = r;
      }),
    );
    await gov.acquire('item', 'qipao.mermaid', async () => {});
    // Start migrating 'item' to 'qipao.model3d' with opts.pinned=true while an eviction waits.
    const acq = gov.acquire('item', 'qipao.model3d', async () => {}, { pinned: true });
    // Unpin before migration finishes.
    gov.setPinned('item', false);
    releaseFirstEvict?.();
    await acq;
    // Waiter settled cleanly; verifying item can now be evicted without zombie pin.
    const evicted: string[] = [];
    await gov.acquire('item2', 'qipao.model3d', async () => {
      evicted.push('item2');
    });
    expect(gov.getStats().activeIds).not.toContain('first');
    expect(evicted).toEqual([]);
  });

  test('R38: bailing-out victim is protected from releaseGenById 512-key pruning during eviction', async () => {
    const gov = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    const queued: Array<Promise<void>> = [];
    let releaseSlow!: () => void;
    let slowEvictStarted!: () => void;
    const evictStarted = new Promise<void>((r) => {
      slowEvictStarted = r;
    });
    await gov.acquire(
      'slow-0',
      'qipao.model3d',
      () =>
        new Promise<void>((r) => {
          releaseSlow = r;
          slowEvictStarted();
        }),
    );
    // First trigger slow-0 eviction so the webgl pool lock is held while blk-0..511 queue up.
    queued.push(gov.acquire('hold-webgl', 'qipao.model3d', async () => {}));
    await evictStarted;
    // Keep 512 distinct ids concurrently active in releaseGenById while blocked behind slow-0.
    for (let i = 0; i < 512; i += 1) {
      const id = `blk-${i}`;
      queued.push(gov.acquire(id, 'qipao.model3d', async () => {}));
      gov.release(id);
    }
    // Register victim v0 on light pool (`qipao.mermaid`) returning false (bailout).
    await gov.acquire('v0', 'qipao.mermaid', async () => false);
    // Trigger eviction of v0 while 512 blk-* keys occupy releaseGenById.
    await gov.acquire('new-mermaid', 'qipao.mermaid', async () => {});
    expect(gov.getStats().activeIds).toContain('v0');
    expect(gov.getStats().activeIds).toContain('new-mermaid');
    releaseSlow();
    await Promise.all(queued);
  });

  test('R50: setPinned during superseded acquire after release does not leak into next acquire', async () => {
    const gov = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    let releaseVictim!: () => void;
    let victimStarted!: () => void;
    const started = new Promise<void>((r) => {
      victimStarted = r;
    });
    await gov.acquire(
      'victim',
      'qipao.model3d',
      () =>
        new Promise<void>((r) => {
          releaseVictim = r;
          victimStarted();
        }),
    );
    // Start acquire('a') at gen=0 which blocks waiting for victim eviction.
    const superseded = gov.acquire('a', 'qipao.model3d', async () => {});
    await started;
    // Release 'a' (bumping gen 0 -> 1) and call setPinned('a', true): must be ignored for superseded gen=0.
    gov.release('a');
    gov.setPinned('a', true);
    releaseVictim();
    await superseded;
    // Later unrelated acquire('a') at gen=1 must NOT inherit stale pinned: true.
    await gov.acquire('a', 'qipao.model3d', async () => {});
    await gov.acquire('z', 'qipao.model3d', async () => {});
    expect(gov.getStats().pools?.webgl.active).toBe(1);
    expect(gov.getStats().activeIds).toEqual(['z']);
  });

  test('R51: cross-pool concurrent acquire never leaves ghost entries and normal victim eviction preserves live same-gen pin override', async () => {
    const gov = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    let releaseWebglVictim!: () => void;
    let webglVictimStarted!: () => void;
    const wgStarted = new Promise<void>((r) => {
      webglVictimStarted = r;
    });
    await gov.acquire(
      'w-old',
      'qipao.model3d',
      () =>
        new Promise<void>((r) => {
          releaseWebglVictim = r;
          webglVictimStarted();
        }),
    );
    const crossA = gov.acquire('shared-x', 'qipao.model3d', async () => {}, { pool: 'webgl' });
    await wgStarted;
    await gov.acquire('shared-x', 'qipao.mermaid', async () => {}, { pool: 'light' });
    releaseWebglVictim();
    await crossA;
    const stats = gov.getStats();
    const sumPools =
      (stats.pools?.webgl.active ?? 0) +
      (stats.pools?.['heavy-wasm'].active ?? 0) +
      (stats.pools?.light.active ?? 0);
    expect(stats.activeCount).toBe(sumPools);

    // P2-1: live same-gen setPinned override survives normal victim eviction completion.
    const gov2 = new ElementResourceGovernor({ webgl: 1, 'heavy-wasm': 1, light: 1 });
    let releaseA!: () => void;
    let aStarted!: () => void;
    const pStarted = new Promise<void>((r) => {
      aStarted = r;
    });
    await gov2.acquire(
      'inst-a',
      'qipao.model3d',
      () =>
        new Promise<void>((r) => {
          releaseA = r;
          aStarted();
        }),
      { pinned: false },
    );
    const bAcq = gov2.acquire('inst-b', 'qipao.model3d', async () => {});
    await pStarted;
    const aReAcq = gov2.acquire('inst-a', 'qipao.model3d', async () => {}, { pinned: false });
    gov2.setPinned('inst-a', true);
    releaseA();
    await Promise.all([bAcq, aReAcq]);
    // Trigger another acquire: inst-a must stay pinned and NOT be evicted.
    await gov2.acquire('inst-c', 'qipao.model3d', async () => {});
    expect(gov2.getStats().activeIds).toContain('inst-a');

    // R52: acquireSeqById must not leak across repeated acquire + evictAll cycles.
    const gov3 = new ElementResourceGovernor({ webgl: 2, 'heavy-wasm': 2, light: 2 });
    for (let i = 0; i < 500; i += 1) {
      await gov3.acquire(`leak-${i}`, 'qipao.model3d', () => {});
      await gov3.evictAll();
    }
    const seqMap = (gov3 as unknown as { acquireSeqById: Map<string, number> }).acquireSeqById;
    expect(seqMap.size).toBe(0);
  });
});
