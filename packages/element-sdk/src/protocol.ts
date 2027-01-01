/**
 * Host controller contracts, monetization/distribution seams (`EntitlementProvider` &
 * `ElementArtifactResolver`), and `QipaoElementBridge v1` MessageChannel RPC protocol types.
 */

import type { ElementArtifactDescriptor, ElementViewMode } from './manifest.ts';
import type { ElementBlockPayload } from './payload.ts';

export const QIPAO_ELEMENT_BRIDGE_VERSION = 1;

export interface ThemeTokenSnapshot {
  colorScheme: 'dark' | 'light';
  paletteId: string;
  editorStyle: 'default' | 'sketch';
  bg: string;
  surface: string;
  ink: string;
  inkMuted: string;
  accent: string;
  border: string;
}

export interface ElementEntitlementResult {
  allowed: boolean;
  reason?: string;
  upgradeUrl?: string;
}

/**
 * Future commercial/marketplace seam (no billing UI in current phase).
 * Default implementation `AllowAllFreeEntitlementProvider` grants access to every installed element.
 */
export interface EntitlementProvider {
  canUse(elementId: string, mode: 'viewer' | 'editor'): ElementEntitlementResult;
}

export const AllowAllFreeEntitlementProvider: EntitlementProvider = {
  canUse: () => ({ allowed: true }),
};

/**
 * Future signed/CDN immutable artifact resolver seam (content-hash paths + SRI verification).
 */
export interface ElementArtifactResolver {
  resolve(elementId: string, descriptor: ElementArtifactDescriptor): string;
  verifyIntegrity?(bytes: ArrayBuffer, expectedIntegrity: string): Promise<boolean>;
}

const VALID_SRI_SHA256_RE = /^sha256-[A-Za-z0-9+/=]{44}$/;

export const DefaultElementArtifactResolver: ElementArtifactResolver = {
  resolve: (_elementId, descriptor) => descriptor.path,
  async verifyIntegrity(bytes, expectedIntegrity) {
    if (!expectedIntegrity || !VALID_SRI_SHA256_RE.test(expectedIntegrity)) return false;
    if (typeof crypto === 'undefined' || !crypto.subtle) return false;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    let bin = '';
    for (let i = 0; i < digest.byteLength; i += 1) bin += String.fromCharCode(digest[i]!);
    return `sha256-${btoa(bin)}` === expectedIntegrity;
  },
};

export interface ElementSubAnnotationRequest {
  elementId: string;
  blockIndex: number;
  subKind: string;
  excerpt: string;
  meta: Record<string, unknown>;
  anchorRect?: { top: number; left: number; width: number; height: number };
}

export interface ElementRenderStatus {
  ready: boolean;
  fingerprint?: string;
  mirrorDataUrl?: string | null;
  naturalWidth?: number;
  naturalHeight?: number;
  error?: { message: string; line?: number; col?: number } | null;
}

export interface ElementCommandAction {
  action: string;
  payload?: Record<string, unknown>;
  nonce: number;
}

export interface SandboxElementMountProps {
  elementId: string;
  slug: string;
  blockIndex: number;
  blockKey: string;
  primaryHref?: string;
  primaryName?: string;
  payload: ElementBlockPayload;
  allowedAssetRefs: ReadonlyArray<string>;
  readOnly: boolean;
  isGuest: boolean;
  isProtected?: boolean;
  viewMode: ElementViewMode;
  theme: ThemeTokenSnapshot;
  sandboxOrigin?: string;
  privateConfig?: Record<string, unknown>;
  focusAnnotationMeta?: Record<string, unknown> | null;
  focusAnnotationNonce?: number;
  mirrorPosterSrc?: string | null;
  commandAction?: ElementCommandAction | null;
  onRenderStatus?: (status: ElementRenderStatus) => void;
  onPreferredHeight?: (height: number) => void;
  onCommitPayload: (nextPayload: ElementBlockPayload, undoKind?: 'typing' | 'boundary', coalesceKey?: string) => void;
  onRequestViewMode: (mode: ElementViewMode) => void;
  onRequestDelete?: () => void;
  onRequestSubAnnotation?: (req: ElementSubAnnotationRequest) => void;
  onDownloadAsset?: (assetRef: string, fileName?: string) => void;
  onToast?: (message: string) => void;
}

export interface ElementHostController {
  enabledElements?: ReadonlySet<string>;
  elementViewModes?: Readonly<Record<string, ElementViewMode>>;
  isGuest?: boolean;
  isProtected?: boolean;
  sandboxOrigin?: string;
  privateElementConfigs?: Readonly<Record<string, Record<string, unknown>>>;
  entitlements?: EntitlementProvider;
  onEnableElement?: (elementId: string) => void;
  onElementViewModeChange?: (key: string, mode: ElementViewMode) => void;
  onRequestSubAnnotation?: (req: ElementSubAnnotationRequest) => void;
  onActiveElementChange?: (elementId: string | null) => void;
  onToast?: (message: string) => void;
  /** Optional host-level scope guard checking whether an asset reference belongs to the active doc/share. */
  isAssetRefAllowed?: (assetRef: string) => boolean | Promise<boolean>;
  /** Host-injected renderer for isolated Tier-2 `<iframe sandbox="allow-scripts">` elements. */
  renderSandboxElement?: (props: SandboxElementMountProps) => unknown;
}

/* -------------------------------------------------------------------------- */
/* QipaoElementBridge v1 MessageChannel RPC                                   */
/* -------------------------------------------------------------------------- */

export interface BridgeInitMessage {
  type: 'init';
  protocolVersion: typeof QIPAO_ELEMENT_BRIDGE_VERSION;
  elementId: string;
  blockId: string;
  primaryHref?: string;
  primaryName?: string;
  mode: 'viewer' | 'editor';
  readOnly: boolean;
  isGuest: boolean;
  isProtected?: boolean;
  viewMode: ElementViewMode;
  theme: ThemeTokenSnapshot;
  payload: ElementBlockPayload;
  privateConfig?: Record<string, unknown>;
  locale: string;
}

export type BridgeHostEvent =
  | { type: 'theme:changed'; theme: ThemeTokenSnapshot }
  | { type: 'state:remoteUpdated'; payload: ElementBlockPayload }
  | { type: 'viewMode:changed'; viewMode: ElementViewMode }
  | { type: 'command:action'; action: string; payload?: Record<string, unknown> }
  | { type: 'lifecycle:capturePoster'; requestId: string }
  | { type: 'lifecycle:focusAnnotation'; meta: Record<string, unknown> };

export type BridgeRpcMethod =
  | 'host.state.commit'
  | 'host.assets.readChunk'
  | 'host.assets.upload'
  | 'host.runtime.fetchArtifact'
  | 'host.ui.requestViewMode'
  | 'host.ui.reportPreferredHeight'
  | 'host.ui.renderStatus'
  | 'host.ui.exportFile'
  | 'host.ui.requestDownloadAsset'
  | 'host.ui.toast'
  | 'host.annotations.requestSubAnnotation'
  | 'sandbox.poster.captured';

export interface BridgeRpcRequest {
  kind: 'rpc-req';
  id: string;
  method: BridgeRpcMethod;
  params: Record<string, unknown>;
}

export interface BridgeRpcResponse {
  kind: 'rpc-res';
  id: string;
  ok: boolean;
  status?: number;
  result?: unknown;
  error?: string;
}

export interface BridgeEventEnvelope {
  kind: 'event';
  event: BridgeHostEvent;
}

export interface BridgeConnectHandshake {
  type: 'qipao:element:connect';
  protocolVersion: typeof QIPAO_ELEMENT_BRIDGE_VERSION;
}

export interface ReadChunkResult {
  buffer: ArrayBuffer;
  offset: number;
  totalPlainBytes: number;
  mimeType: string;
  originalName: string;
  eof: boolean;
}
