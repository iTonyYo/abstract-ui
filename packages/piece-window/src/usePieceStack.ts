import { createContext, createElement, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { PiecePosition } from './types.ts';

export interface UsePieceStackOptions {
  /** Base z-index for stacked piece windows. Default: `10000`. */
  baseZIndex?: number;
  /** Pixel step for auto-staggering newly opened pieces. Default: `28`. */
  cascadeStep?: number;
  /** Initial SSR-safe open stack order (bottom to top) for zero-flash restoration. */
  initialOrder?: readonly string[];
}

export interface UsePieceStackResult {
  /** Ordered IDs from bottom to top (last element is topmost). */
  order: readonly string[];
  /** Bring an existing or newly opened piece to the front of the stack. */
  openPiece: (id: string) => void;
  /** Raise an already-open piece to the front. */
  focusPiece: (id: string) => void;
  /** Remove a piece from the stack. */
  closePiece: (id: string) => void;
  /** Check whether a piece is currently open in the stack. */
  isOpen: (id: string) => boolean;
  /** Check whether a piece is currently the topmost piece. */
  isTopmost: (id: string) => boolean;
  /** Get computed z-index for a piece ID. */
  zIndexOf: (id: string) => number;
  /** Get staggered default auto-center offset for a piece ID. */
  cascadeOffsetOf: (id: string) => PiecePosition;
  /** Get the ID of the topmost piece, or `null` if none open. */
  topId: string | null;
}

export type PieceStackController = UsePieceStackResult;

/**
 * Lightweight multi-window z-order & focus stack manager inspired by qipao.world `runningPieces`.
 */
export function usePieceStack(options: UsePieceStackOptions = {}): UsePieceStackResult {
  const baseZIndex = options.baseZIndex ?? 10000;
  const cascadeStep = options.cascadeStep ?? 28;
  const [order, setOrder] = useState<string[]>(() => {
    const seed = options.initialOrder;
    if (!seed || seed.length === 0) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of seed) {
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  });

  const focusPiece = useCallback((id: string) => {
    setOrder((prev) => {
      if (prev.length > 0 && prev[prev.length - 1] === id) return prev;
      return [...prev.filter((item) => item !== id), id];
    });
  }, []);

  const openPiece = useCallback((id: string) => {
    setOrder((prev) => {
      if (prev.includes(id)) {
        if (prev[prev.length - 1] === id) return prev;
        return [...prev.filter((item) => item !== id), id];
      }
      return [...prev, id];
    });
  }, []);

  const closePiece = useCallback((id: string) => {
    setOrder((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : prev));
  }, []);

  const topId = order.length > 0 ? order[order.length - 1]! : null;

  return useMemo(
    () => ({
      order,
      openPiece,
      focusPiece,
      closePiece,
      isOpen: (id: string) => order.includes(id),
      isTopmost: (id: string) => topId === id,
      zIndexOf: (id: string) => {
        const idx = order.indexOf(id);
        return idx >= 0 ? baseZIndex + idx * 2 : baseZIndex;
      },
      cascadeOffsetOf: (id: string) => {
        const idx = order.indexOf(id);
        if (idx <= 0) return { x: 0, y: 0 };
        const step = idx % 5;
        return { x: step * cascadeStep, y: step * cascadeStep };
      },
      topId,
    }),
    [baseZIndex, cascadeStep, closePiece, focusPiece, openPiece, order, topId],
  );
}

const PieceStackContext = createContext<UsePieceStackResult | null>(null);

export function PieceStackProvider({
  value,
  children,
}: {
  value: UsePieceStackResult;
  children: ReactNode;
}) {
  return createElement(PieceStackContext.Provider, { value }, children);
}

export function useOptionalPieceStack(): UsePieceStackResult | null {
  return useContext(PieceStackContext);
}
