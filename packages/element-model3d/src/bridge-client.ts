/**
 * Zero-knowledge sandbox-side `QipaoElementBridge v1` MessageChannel RPC client.
 * Communicates strictly over the transferred `MessagePort` (never touches parent window,
 * cookies, localStorage, IndexedDB, or `fetch()` — compatible with `connect-src 'none'`).
 */

import type {
  BridgeHostEvent,
  BridgeInitMessage,
  BridgeRpcMethod,
  BridgeRpcResponse,
  ElementBlockPayload,
  ElementViewMode,
  ReadChunkResult,
} from '@qipao/element-sdk';

type EventHandler = (event: BridgeHostEvent) => void;

export class SandboxBridgeClient {
  private port: MessagePort | null = null;
  private reqSeq = 0;
  private readonly pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (err: Error) => void }
  >();
  private readonly listeners = new Set<EventHandler>();
  public readonly initPromise: Promise<BridgeInitMessage>;
  private resolveInit!: (msg: BridgeInitMessage) => void;

  constructor() {
    this.initPromise = new Promise<BridgeInitMessage>((resolve) => {
      this.resolveInit = resolve;
    });

    window.addEventListener('message', (ev) => {
      const data = ev.data as { type?: string; protocolVersion?: number } | null;
      if (data?.type !== 'qipao:element:connect' || !ev.ports?.[0]) return;
      if (this.port) return;
      const port = ev.ports[0];
      this.port = port;
      port.onmessage = (portEv) => this.handlePortMessage(portEv.data);
      port.start();
    });

    // Signal readiness to parent host (parent has zero access into opaque null-origin DOM).
    window.parent.postMessage({ type: 'qipao:element:ready', protocolVersion: 1 }, '*');
  }

  private handlePortMessage(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    if (msg.type === 'init') {
      this.resolveInit(raw as BridgeInitMessage);
      return;
    }
    if (msg.kind === 'rpc-res' && typeof msg.id === 'string') {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      const res = raw as BridgeRpcResponse;
      if (res.ok) entry.resolve(res.result);
      else entry.reject(new Error(res.error || `RPC failed (${res.status ?? 500})`));
      return;
    }
    if (msg.kind === 'event' && msg.event && typeof msg.event === 'object') {
      const ev = msg.event as BridgeHostEvent;
      for (const fn of this.listeners) fn(ev);
    }
  }

  onEvent(handler: EventHandler): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  call<T = unknown>(
    method: BridgeRpcMethod,
    params: Record<string, unknown>,
    transfer: Transferable[] = [],
  ): Promise<T> {
    if (!this.port) return Promise.reject(new Error('Sandbox MessagePort not connected'));
    const id = `rpc-${++this.reqSeq}`;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      this.port!.postMessage({ kind: 'rpc-req', id, method, params }, transfer);
    });
  }

  async readAllAssetBytes(
    assetRef: string,
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; mimeType: string; originalName: string }> {
    const CHUNK = 2 * 1024 * 1024;
    let offset = 0;
    let total = 0;
    let mimeType = 'application/octet-stream';
    let originalName = 'model';
    const chunks: Uint8Array[] = [];

    for (;;) {
      if (signal?.aborted) throw new Error('ABORTED');
      const res = await this.call<ReadChunkResult>('host.assets.readChunk', {
        assetRef,
        offset,
        length: CHUNK,
      });
      mimeType = res.mimeType || mimeType;
      originalName = res.originalName || originalName;
      total = res.totalPlainBytes || total;
      const piece = new Uint8Array(res.buffer);
      chunks.push(piece);
      offset += piece.byteLength;
      onProgress?.(offset, total || offset);
      if (res.eof || piece.byteLength === 0 || (total > 0 && offset >= total)) break;
    }

    if (chunks.length === 1) {
      return { bytes: chunks[0]!, mimeType, originalName };
    }
    const merged = new Uint8Array(offset);
    let cursor = 0;
    for (const c of chunks) {
      merged.set(c, cursor);
      cursor += c.byteLength;
    }
    return { bytes: merged, mimeType, originalName };
  }

  fetchRuntimeArtifact(name: string): Promise<ArrayBuffer> {
    return this.call<ArrayBuffer>('host.runtime.fetchArtifact', { name });
  }

  commitState(payloadPatch: {
    state?: Record<string, unknown>;
    height?: number;
    title?: string;
    undoKind?: 'typing' | 'boundary';
    coalesceKey?: string;
  }): Promise<void> {
    return this.call('host.state.commit', payloadPatch);
  }

  uploadPoster(buffer: ArrayBuffer, mimeType: string, fileName: string): Promise<{ url: string }> {
    return this.call('host.assets.upload', { buffer, mimeType, fileName, purpose: 'poster' }, [
      buffer,
    ]);
  }

  reportPosterCaptured(requestId: string, url: string | null): void {
    void this.call('sandbox.poster.captured', { requestId, url }).catch(() => {});
  }

  requestViewMode(viewMode: ElementViewMode): void {
    void this.call('host.ui.requestViewMode', { viewMode }).catch(() => {});
  }

  requestDownloadAsset(assetRef: string, fileName?: string): void {
    void this.call('host.ui.requestDownloadAsset', { assetRef, fileName }).catch(() => {});
  }

  toast(message: string): void {
    void this.call('host.ui.toast', { message }).catch(() => {});
  }

  requestSubAnnotation(params: {
    subKind: string;
    excerpt: string;
    meta: Record<string, unknown>;
    anchorRect?: { top: number; left: number; width: number; height: number };
  }): void {
    void this.call('host.annotations.requestSubAnnotation', params).catch(() => {});
  }
}

export type { BridgeInitMessage, ElementBlockPayload };
