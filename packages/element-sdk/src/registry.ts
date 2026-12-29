/**
 * Pure metadata registry mapping Markdown blocks, dropped files, insert commands,
 * and search operators to installed/enabled element manifests.
 */

import {
  OFFICIAL_ELEMENT_MANIFESTS,
  type ElementInsertCommand,
  type ElementManifest,
} from './manifest.ts';
import {
  extractElementFenceSlug,
  parseElementAttachmentLine,
  type ElementScanBlock,
} from './payload.ts';
import {
  AllowAllFreeEntitlementProvider,
  type EntitlementProvider,
} from './protocol.ts';

function getFileExtension(fileName: string): string {
  const clean = (fileName || '').split(/[?#]/)[0] ?? '';
  const base = clean.split('/').pop() ?? clean;
  const idx = base.lastIndexOf('.');
  if (idx < 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

export class ElementRegistry {
  private readonly manifests = new Map<string, ElementManifest>();
  private enabledSet: Set<string>;
  private entitlements: EntitlementProvider;

  constructor(options?: {
    manifests?: ReadonlyArray<ElementManifest>;
    enabledIds?: ReadonlySet<string> | ReadonlyArray<string>;
    entitlements?: EntitlementProvider;
  }) {
    const list = options?.manifests ?? OFFICIAL_ELEMENT_MANIFESTS;
    for (const m of list) this.manifests.set(m.id, m);
    if (options?.enabledIds) {
      this.enabledSet = new Set(options.enabledIds);
    } else {
      this.enabledSet = new Set(list.filter((m) => m.defaultEnabled).map((m) => m.id));
    }
    this.entitlements = options?.entitlements ?? AllowAllFreeEntitlementProvider;
  }

  getAll(): ElementManifest[] {
    return Array.from(this.manifests.values());
  }

  get(elementId: string): ElementManifest | undefined {
    return this.manifests.get(elementId);
  }

  setEnabledSet(enabledIds: ReadonlySet<string> | ReadonlyArray<string>): void {
    this.enabledSet = new Set(enabledIds);
  }

  setEntitlementProvider(provider: EntitlementProvider): void {
    this.entitlements = provider;
  }

  isEnabled(elementId: string): boolean {
    if (!this.manifests.has(elementId)) return false;
    return this.enabledSet.has(elementId);
  }

  canUse(elementId: string, mode: 'viewer' | 'editor'): boolean {
    return this.isEnabled(elementId) && this.entitlements.canUse(elementId, mode).allowed;
  }

  getEnabledManifests(): ElementManifest[] {
    return this.getAll().filter((m) => this.enabledSet.has(m.id));
  }

  getInsertCommands(opts?: { includeDisabled?: boolean }): Array<ElementInsertCommand & { elementId: string }> {
    const out: Array<ElementInsertCommand & { elementId: string }> = [];
    for (const m of this.manifests.values()) {
      if (!opts?.includeDisabled && !this.enabledSet.has(m.id)) continue;
      for (const cmd of m.insertCommands) {
        out.push({ ...cmd, elementId: m.id });
      }
    }
    return out;
  }

  getSearchAliasMap(): Map<string, string> {
    const map = new Map<string, string>();
    for (const m of this.manifests.values()) {
      for (const alias of m.searchAliases) {
        map.set(alias.toLowerCase(), m.id);
      }
    }
    return map;
  }

  /** Match a dropped or uploaded file strictly against enabled elements. */
  matchFile(
    fileName: string,
    mimeType = '',
    opts?: { includeDisabled?: boolean },
  ): ElementManifest | null {
    const ext = getFileExtension(fileName);
    const mime = mimeType.toLowerCase();
    for (const m of this.manifests.values()) {
      if (!opts?.includeDisabled && !this.enabledSet.has(m.id)) continue;
      const exts = m.matchers.extensions;
      if (ext && exts?.includes(ext)) return m;
      const mimes = m.matchers.mimeTypes;
      if (mime && mimes?.some((p) => (p.endsWith('/') ? mime.startsWith(p) : mime === p))) {
        return m;
      }
    }
    return null;
  }

  /** Match an AST block to its owning element manifest (regardless of enabled state for downgrade UI). */
  matchBlock(block: ElementScanBlock): ElementManifest | null {
    if (block.kind === 'code') {
      if (/^(?:`{3,}|~{3,})whiteboard\b/.test(block.raw)) {
        return this.manifests.get('qipao.whiteboard') ?? null;
      }
      const slug = extractElementFenceSlug(block.raw);
      if (slug) {
        const id = slug.includes('.') ? slug : `qipao.${slug}`;
        return this.manifests.get(id) ?? null;
      }
    }
    if (block.kind === 'table') return this.manifests.get('qipao.table') ?? null;
    if (block.kind === 'math') return this.manifests.get('qipao.math') ?? null;
    if (block.kind === 'paragraph' && block.raw.includes('<!--')) {
      const el = parseElementAttachmentLine(block.raw);
      if (el) return this.manifests.get(el.elementId) ?? null;
    }
    return null;
  }
}

export function resolveEnabledElementIds(
  userPrefsEnabled?: Readonly<Record<string, boolean>> | null,
  manifests: ReadonlyArray<ElementManifest> = OFFICIAL_ELEMENT_MANIFESTS,
): Set<string> {
  const out = new Set<string>();
  for (const m of manifests) {
    const override = userPrefsEnabled?.[m.id];
    const enabled = typeof override === 'boolean' ? override : m.defaultEnabled;
    if (enabled) out.add(m.id);
  }
  return out;
}
