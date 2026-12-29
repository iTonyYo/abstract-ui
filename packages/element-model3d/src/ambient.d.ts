declare module 'laz-perf' {
  export interface LazPerfInstance {
    _malloc(size: number): number;
    _free(ptr: number): void;
    HEAPU8: Uint8Array;
    LASZip: new () => {
      open(ptr: number, length: number): void;
      getPoint(ptr: number): void;
      getCount(): number;
      getPointLength(): number;
      getPointFormat(): number;
      delete(): void;
    };
  }
  export function createLazPerf(opts: { wasmBinary?: ArrayBuffer }): Promise<LazPerfInstance>;
}

declare module 'occt-import-js' {
  interface OcctMesh {
    name?: string;
    color?: [number, number, number];
    attributes: {
      position: { array: ArrayLike<number> };
      normal?: { array: ArrayLike<number> };
    };
    index: { array: ArrayLike<number> };
  }
  interface OcctResult {
    success: boolean;
    meshes: OcctMesh[];
  }
  interface OcctInstance {
    ReadStepFile(buf: Uint8Array, params: Record<string, unknown>): OcctResult;
    ReadIgesFile(buf: Uint8Array, params: Record<string, unknown>): OcctResult;
  }
  export default function occtimportjs(opts?: {
    wasmBinary?: ArrayBuffer;
  }): Promise<OcctInstance>;
}
