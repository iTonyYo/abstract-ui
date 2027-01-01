/**
 * Pure in-memory taxonomy Trie core (ported from fixed `tagger` semantics; zero node:* deps).
 *
 * Key invariants:
 * - Adding resource R to `A/B/C` creates missing nodes and increments R's refcount on root and
 *   every ancestor (`A`, `A/B`, `A/B/C`) — O(depth) write, O(1) subtree count/read.
 * - Removing R from `A/B/C` decrements R's refcount along the path and only drops R from a node's
 *   resource set when its refcount reaches zero, so sibling tags sharing an ancestor never lose R
 *   prematurely (fixes the upstream `tagger` Impression shared-ancestor bug).
 * - Nodes represent persisted tags; removing a resource never deletes tag nodes implicitly.
 *   Optional `pruneEmpty` supports bottom-up cleanup if callers ever want it.
 */

export interface TaxonomyTrieNode {
  label: string;
  /** Optional UI display label decoupled from the underlying routing segment `label`. */
  displayLabel?: string;
  /** Full display path, e.g. `旅行/云南/滇西`. */
  path: string;
  parts: string[];
  children: Map<string, TaxonomyTrieNode>;
  /** Resources directly bound to this exact tag path. */
  directResources: Set<string>;
  /** Active resource refcounts across this node's subtree (distinct resources = `.size`). */
  resourceCounts: Map<string, number>;
}

export interface TaxonomyNodeSnapshot {
  path: string;
  label: string;
  parentPath: string | null;
  depth: number;
  parts: string[];
  /** Distinct resources in this node's subtree (ancestor aggregation). */
  count: number;
  /** Resources directly bound to this exact tag path. */
  directCount: number;
}

function createNode(label: string, path: string, parts: string[]): TaxonomyTrieNode {
  return {
    label,
    path,
    parts,
    children: new Map(),
    directResources: new Set(),
    resourceCounts: new Map(),
  };
}

function incrementRef(node: TaxonomyTrieNode, resourceId: string): void {
  node.resourceCounts.set(resourceId, (node.resourceCounts.get(resourceId) ?? 0) + 1);
}

function decrementRef(node: TaxonomyTrieNode, resourceId: string): void {
  const next = (node.resourceCounts.get(resourceId) ?? 0) - 1;
  if (next <= 0) {
    node.resourceCounts.delete(resourceId);
  } else {
    node.resourceCounts.set(resourceId, next);
  }
}

function splitStoredPath(path: string): string[] {
  return path
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

export class TaxonomyTrie {
  readonly root: TaxonomyTrieNode;
  /** O(1) reverse index: resourceId -> exact tag paths bound to that resource. */
  readonly resourcePaths: Map<string, Set<string>>;

  constructor() {
    this.root = createNode("", "", []);
    this.resourcePaths = new Map();
  }

  /** Ensure all nodes along `parts` exist and return the target node (null for empty path). */
  ensurePath(parts: ReadonlyArray<string>): TaxonomyTrieNode | null {
    if (parts.length === 0) return null;
    const labels: string[] = [];
    for (let i = 0; i < parts.length; i += 1) {
      const label = parts[i]!.trim();
      if (!label) return null;
      labels.push(label);
    }
    let currentNode = this.root;
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i]!;
      let child = currentNode.children.get(label);
      if (!child) {
        const nextPath = currentNode.path ? `${currentNode.path}/${label}` : label;
        child = createNode(label, nextPath, [...currentNode.parts, label]);
        currentNode.children.set(label, child);
      }
      currentNode = child;
    }
    return currentNode;
  }

  navigate(parts: ReadonlyArray<string>): TaxonomyTrieNode | null {
    if (parts.length === 0) return this.root;
    let currentNode = this.root;
    for (const rawPart of parts) {
      const child = currentNode.children.get(rawPart.trim());
      if (!child) return null;
      currentNode = child;
    }
    return currentNode;
  }

  hasPath(parts: ReadonlyArray<string>): boolean {
    return this.navigate(parts) !== null && parts.length > 0;
  }

  /** Set a decoupled UI display label on an existing non-root node. */
  setDisplayLabel(parts: ReadonlyArray<string>, label: string): void {
    if (parts.length === 0) return;
    const node = this.navigate(parts);
    if (!node) return;
    node.displayLabel = label;
  }

  /**
   * Bind a resource to an exact tag path (auto-creating missing nodes).
   * Returns `true` when a new direct binding was added; duplicate binds are no-ops.
   */
  addResource(resourceId: string, parts: ReadonlyArray<string>): boolean {
    if (!resourceId || parts.length === 0) return false;
    const labels: string[] = [];
    for (let i = 0; i < parts.length; i += 1) {
      const label = parts[i]!.trim();
      if (!label) return false;
      labels.push(label);
    }
    let currentNode = this.root;
    const chain: TaxonomyTrieNode[] = [];
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i]!;
      let child = currentNode.children.get(label);
      if (!child) {
        const nextPath = currentNode.path ? `${currentNode.path}/${label}` : label;
        child = createNode(label, nextPath, [...currentNode.parts, label]);
        currentNode.children.set(label, child);
      }
      chain.push(child);
      currentNode = child;
    }
    if (currentNode.directResources.has(resourceId)) return false;

    currentNode.directResources.add(resourceId);
    let pathsForResource = this.resourcePaths.get(resourceId);
    if (!pathsForResource) {
      pathsForResource = new Set();
      this.resourcePaths.set(resourceId, pathsForResource);
    }
    pathsForResource.add(currentNode.path);
    incrementRef(this.root, resourceId);
    for (let i = 0; i < chain.length; i += 1) {
      incrementRef(chain[i]!, resourceId);
    }
    return true;
  }

  /**
   * Unbind a resource from an exact tag path. Shared ancestor prefixes keep the resource while
   * any other descendant path still references it. Never removes tag nodes.
   */
  removeResource(resourceId: string, parts: ReadonlyArray<string>): boolean {
    if (!resourceId || parts.length === 0) return false;
    const target = this.navigate(parts);
    if (!target || !target.directResources.has(resourceId)) return false;

    target.directResources.delete(resourceId);
    const pathsForResource = this.resourcePaths.get(resourceId);
    if (pathsForResource) {
      pathsForResource.delete(target.path);
      if (pathsForResource.size === 0) {
        this.resourcePaths.delete(resourceId);
      }
    }
    decrementRef(this.root, resourceId);
    let currentNode = this.root;
    for (const rawPart of parts) {
      const child = currentNode.children.get(rawPart.trim());
      if (!child) break;
      currentNode = child;
      decrementRef(currentNode, resourceId);
    }
    return true;
  }

  /** Distinct resources in the selected tag's subtree; empty path = all tagged resources. */
  countFor(parts: ReadonlyArray<string>): number {
    const node = this.navigate(parts);
    return node ? node.resourceCounts.size : 0;
  }

  /** Resource IDs under the selected tag's subtree (empty path = all). */
  resourcesUnder(parts: ReadonlyArray<string>): string[] {
    const node = this.navigate(parts);
    return node ? Array.from(node.resourceCounts.keys()) : [];
  }

  /** O(1) reverse lookup of all exact tag paths bound to a resource (lexicographically sorted). */
  tagsFor(resourceId: string): string[] {
    const set = this.resourcePaths.get(resourceId);
    if (!set || set.size === 0) return [];
    return Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Total distinct tagged resources across all tags. */
  totalTaggedCount(): number {
    return this.root.resourceCounts.size;
  }

  /** Flat preorder snapshot of all nodes (children sorted by label for deterministic output). */
  listPreorder(): TaxonomyNodeSnapshot[] {
    const out: TaxonomyNodeSnapshot[] = [];
    const visit = (node: TaxonomyTrieNode, depth: number) => {
      const children = Array.from(node.children.values()).sort((a, b) =>
        a.label < b.label ? -1 : a.label > b.label ? 1 : 0,
      );
      for (const child of children) {
        out.push({
          path: child.path,
          label: child.label,
          parentPath: depth === 0 ? null : node.path,
          depth: depth + 1,
          parts: [...child.parts],
          count: child.resourceCounts.size,
          directCount: child.directResources.size,
        });
        visit(child, depth + 1);
      }
    };
    visit(this.root, 0);
    return out;
  }

  /**
   * Optional bottom-up physical cleanup of empty nodes (no resources, no direct bindings, no
   * children). Useful for ephemeral tries; persisted tag nodes normally stay until explicit delete.
   */
  pruneEmpty(parts?: ReadonlyArray<string>): void {
    const roots: TaxonomyTrieNode[] = [];
    if (parts && parts.length > 0) {
      const trimmedParts = parts.map((p) => p.trim());
      if (trimmedParts.some((p) => !p)) return;
      const node = this.navigate(trimmedParts);
      if (node) roots.push(node);
    } else {
      roots.push(...this.root.children.values());
    }

    const prune = (node: TaxonomyTrieNode): boolean => {
      for (const child of Array.from(node.children.values())) {
        if (prune(child)) node.children.delete(child.label);
      }
      return (
        node.resourceCounts.size === 0 &&
        node.directResources.size === 0 &&
        node.children.size === 0
      );
    };

    if (parts && parts.length > 0) {
      if (roots.length === 0) return;
      const trimmedParts = parts.map((p) => p.trim());
      if (!prune(roots[0]!)) return;
      for (let i = trimmedParts.length - 1; i >= 0; i -= 1) {
        const parent = i === 0 ? this.root : this.navigate(trimmedParts.slice(0, i));
        const label = trimmedParts[i]!;
        const target = parent?.children.get(label);
        if (!parent || !target) break;
        if (
          target.resourceCounts.size === 0 &&
          target.directResources.size === 0 &&
          target.children.size === 0
        ) {
          parent.children.delete(label);
        } else {
          break;
        }
      }
      return;
    }
    for (const child of roots) {
      if (prune(child)) this.root.children.delete(child.label);
    }
  }
}

export interface TaxonomyTrieBuildInput {
  /** Existing tag paths (including empty user-created tags with zero bindings). */
  paths?: ReadonlyArray<string>;
  /** Resource bindings: resourceId + display/key tag path. */
  bindings?: ReadonlyArray<{ path: string; resourceId: string }>;
}

/** Rebuild an ephemeral taxonomy Trie from persisted node paths and bindings. */
export function buildTaxonomyTrie(input: TaxonomyTrieBuildInput): TaxonomyTrie {
  const trie = new TaxonomyTrie();
  for (const path of input.paths ?? []) {
    trie.ensurePath(splitStoredPath(path));
  }
  for (const binding of input.bindings ?? []) {
    trie.addResource(binding.resourceId, splitStoredPath(binding.path));
  }
  return trie;
}

/** O(1) query for distinct resources in the subtree of `path` (empty path = root). */
export function queryNodeResources(trie: TaxonomyTrie, path: string): Set<string> {
  const parts = splitStoredPath(path);
  const node = trie.navigate(parts);
  if (!node) return new Set();
  return new Set(node.resourceCounts.keys());
}

/** O(1) reverse lookup returning all exact Trie paths bound to `resourceId` (sorted). */
export function listResourceTags(trie: TaxonomyTrie, resourceId: string): string[] {
  return trie.tagsFor(resourceId);
}

/**
 * Multi-dimensional intersection across Trie paths (`O(min(|S_i|) * k)` by starting from the
 * smallest node cardinality). Returns an empty set when `paths` is empty or any node is missing.
 */
export function intersectPaths(
  trie: TaxonomyTrie,
  paths: ReadonlyArray<string>,
): Set<string> {
  if (paths.length === 0) return new Set();
  const sets: Array<ReadonlyMap<string, number>> = [];
  for (const rawPath of paths) {
    const node = trie.navigate(splitStoredPath(rawPath));
    if (!node || node.resourceCounts.size === 0) return new Set();
    sets.push(node.resourceCounts);
  }
  sets.sort((a, b) => a.size - b.size);
  const [smallest, ...rest] = sets;
  const out = new Set<string>();
  for (const id of smallest!.keys()) {
    if (rest.every((m) => m.has(id))) {
      out.add(id);
    }
  }
  return out;
}

/** Multi-branch union of distinct resource IDs across all specified Trie paths. */
export function unionPaths(trie: TaxonomyTrie, paths: ReadonlyArray<string>): Set<string> {
  const out = new Set<string>();
  for (const rawPath of paths) {
    const node = trie.navigate(splitStoredPath(rawPath));
    if (!node) continue;
    for (const id of node.resourceCounts.keys()) {
      out.add(id);
    }
  }
  return out;
}
