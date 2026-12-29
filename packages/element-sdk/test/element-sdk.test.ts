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
    ]);
    expect(Array.from(mixed).sort()).toEqual([
      'qipao.math',
      'qipao.model3d',
      'qipao.table',
      'qipao.whiteboard',
    ]);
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
});
