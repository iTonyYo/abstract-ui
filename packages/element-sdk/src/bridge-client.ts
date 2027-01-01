/**
 * Zero-knowledge sandbox-side `QipaoElementBridge v1` MessageChannel RPC client.
 * Communicates strictly over the transferred `MessagePort` (never touches parent window,
 * cookies, localStorage, IndexedDB, or `fetch()` — compatible with `connect-src 'none'`).
 */

import type { ElementViewMode } from './manifest.ts';
import type { ElementBlockPayload } from './payload.ts';
import type {
  BridgeHostEvent,
  BridgeInitMessage,
  BridgeRpcMethod,
  BridgeRpcResponse,
  ElementRenderStatus,
  ReadChunkResult,
} from './protocol.ts';

type EventHandler = (event: BridgeHostEvent) => void;

export class SandboxBridgeClient {
  private port: MessagePort | null = null;
  private reqSeq = 0;
  private readonly pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (err: Error) => void; timer: number }
  >();
  private readonly listeners = new Set<EventHandler>();
  public readonly initPromise: Promise<BridgeInitMessage>;
  private resolveInit!: (msg: BridgeInitMessage) => void;

  private readonly onWindowMessage = (ev: MessageEvent) => {
    if (ev.source !== window.parent) return;
    const data = ev.data as { type?: string; protocolVersion?: number } | null;
    if (
      data?.type !== 'qipao:element:connect' ||
      data.protocolVersion !== 1 ||
      !ev.ports?.[0]
    ) {
      return;
    }
    if (this.port) return;
    const port = ev.ports[0];
    this.port = port;
    port.onmessage = (portEv) => this.handlePortMessage(portEv.data);
    port.start();
  };
  private rejectInit!: (err: Error) => void;
  private disposed = false;

  constructor() {
    this.initPromise = new Promise<BridgeInitMessage>((resolve, reject) => {
      this.resolveInit = resolve;
      this.rejectInit = reject;
    });

    window.addEventListener('message', this.onWindowMessage);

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
    const timeoutMs = method === 'host.assets.readChunk' ? 60_000 : 30_000;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? window.setTimeout(() => {
              if (!this.pending.has(id)) return;
              this.pending.delete(id);
              reject(new Error(`RPC timeout: ${method}`));
            }, timeoutMs)
          : 0;
      this.pending.set(id, {
        timer,
        resolve: (v) => {
          if (timer) window.clearTimeout(timer);
          resolve(v as T);
        },
        reject: (err) => {
          if (timer) window.clearTimeout(timer);
          reject(err);
        },
      });
      try {
        this.port!.postMessage({ kind: 'rpc-req', id, method, params }, transfer);
      } catch (err) {
        if (timer) window.clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.onWindowMessage);
    }
    const err = new Error('SandboxBridgeClient disposed');
    // Prevent unhandled rejection when disposed before callers await initPromise.
    this.initPromise.catch(() => {});
    this.rejectInit?.(err);
    for (const [, entry] of this.pending) {
      if (entry.timer) window.clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
    if (this.port) {
      try {
        this.port.onmessage = null;
        this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }
    this.listeners.clear();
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
      const chunkPromise = this.call<ReadChunkResult>('host.assets.readChunk', {
        assetRef,
        offset,
        length: CHUNK,
      });
      const res = signal
        ? await new Promise<ReadChunkResult>((resolve, reject) => {
            const onAbort = () => reject(new Error('ABORTED'));
            signal.addEventListener('abort', onAbort, { once: true });
            chunkPromise.then(
              (val) => {
                signal.removeEventListener('abort', onAbort);
                resolve(val);
              },
              (err) => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
              },
            );
          })
        : await chunkPromise;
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

  reportRenderStatus(status: ElementRenderStatus): void {
    void this.call('host.ui.renderStatus', { ...status }).catch(() => {});
  }

  reportPreferredHeight(height: number): void {
    void this.call('host.ui.reportPreferredHeight', { height }).catch(() => {});
  }

  exportFile(params: {
    buffer: ArrayBuffer;
    mimeType: string;
    fileName: string;
    optimizeLossless?: boolean;
  }): Promise<{ ok: boolean; bytes?: number }> {
    return this.call('host.ui.exportFile', params, [params.buffer]);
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

export type { BridgeInitMessage, ElementBlockPayload, ElementRenderStatus };
