import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render, fireEvent } from '@testing-library/react';
import {
  PieceStackProvider,
  PieceWindow,
  computeAnchoredPiecePosition,
  usePieceStack,
} from '../src/index.ts';

afterEach(() => {
  cleanup();
});

function StackHarness() {
  const stack = usePieceStack({ baseZIndex: 200 });
  return (
    <div>
      <button type="button" onClick={() => stack.openPiece('a')}>open-a</button>
      <button type="button" onClick={() => stack.openPiece('b')}>open-b</button>
      {stack.isOpen('a') && (
        <PieceWindow
          id="a"
          title="窗口 A"
          portal={false}
          zIndex={stack.zIndexOf('a')}
          isTopmost={stack.isTopmost('a')}
          onFocus={() => stack.focusPiece('a')}
          onClose={() => stack.closePiece('a')}
        >
          body-a
        </PieceWindow>
      )}
      {stack.isOpen('b') && (
        <PieceWindow
          id="b"
          title="窗口 B"
          portal={false}
          zIndex={stack.zIndexOf('b')}
          isTopmost={stack.isTopmost('b')}
          onFocus={() => stack.focusPiece('b')}
          onClose={() => stack.closePiece('b')}
        >
          body-b
        </PieceWindow>
      )}
    </div>
  );
}

describe('@qipao/piece-window', () => {
  test('renders non-blocking floating window with title, body, and close button', () => {
    let closed = 0;
    const { container, getByRole, getByText } = render(
      <PieceWindow
        title="导入文档"
        portal={false}
        defaultPosition={{ x: 40, y: 60 }}
        onClose={() => {
          closed += 1;
        }}
      >
        <span>内容区</span>
      </PieceWindow>,
    );

    expect(container.querySelector('.qpw-backdrop')).toBeNull();
    expect(getByText('导入文档')).toBeTruthy();
    expect(getByText('内容区')).toBeTruthy();
    fireEvent.click(getByRole('button', { name: '关闭' }));
    expect(closed).toBe(1);
  });

  test('usePieceStack raises clicked window to top and Escape closes only the topmost piece', () => {
    const { getByText, queryByText, container } = render(<StackHarness />);

    fireEvent.click(getByText('open-a'));
    fireEvent.click(getByText('open-b'));

    const winA = container.querySelector<HTMLElement>('[data-qpw-id="a"]')!;
    const winB = container.querySelector<HTMLElement>('[data-qpw-id="b"]')!;
    expect(Number(winB.style.zIndex)).toBeGreaterThan(Number(winA.style.zIndex));

    // Focus A -> A rises above B
    fireEvent.pointerDown(winA);
    expect(Number(winA.style.zIndex)).toBeGreaterThan(Number(winB.style.zIndex));

    // Escape closes ONLY A (the topmost), keeping B open
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(queryByText('窗口 A')).toBeNull();
    expect(queryByText('窗口 B')).not.toBeNull();
  });

  test('persists dragged position to localStorage when storageKey is set', () => {
    window.localStorage.removeItem('qpw-test-pos');
    const { container } = render(
      <PieceWindow
        title="拖拽测试"
        portal={false}
        defaultPosition={{ x: 100, y: 100 }}
        storageKey="qpw-test-pos"
      >
        <span>body</span>
      </PieceWindow>,
    );
    const bar = container.querySelector<HTMLElement>('.qpw-titlebar')!;
    const win = container.querySelector<HTMLElement>('.qpw-window')!;
    // happy-dom lacks setPointerCapture by default
    bar.setPointerCapture = () => {};
    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 110, clientY: 110 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 210, clientY: 160 });
    expect(win.style.transform).toBe('translate3d(100px, 50px, 0)');
    fireEvent.pointerUp(bar, { pointerId: 1 });

    expect(win.style.left).toBe('200px');
    expect(win.style.top).toBe('150px');
    expect(win.style.transform).toBe('');
    const saved = JSON.parse(window.localStorage.getItem('qpw-test-pos') ?? '{}') as { x?: number; y?: number };
    expect(saved.x).toBe(200);
    expect(saved.y).toBe(150);
  });

  test('snaps beside anchor rect when snapToAnchor is enabled', () => {
    const { container } = render(
      <PieceWindow
        title="重命名标签"
        portal={false}
        width={300}
        anchor={{ top: 120, left: 20, right: 200, bottom: 152, width: 180, height: 32 }}
        snapToAnchor
        anchorPlacement="right"
        anchorGap={14}
      >
        <span>rename</span>
      </PieceWindow>,
    );
    const win = container.querySelector<HTMLElement>('.qpw-window')!;
    expect(win.getAttribute('data-qpw-snapped')).toBe('true');
    expect(win.style.left).toBe('214px');
    expect(win.style.top).toBe('110px');
    expect(win.style.transform).toBe('');
  });

  test('supports 8-direction resize with min clamping, opposite-edge locking, and persistence', () => {
    window.localStorage.removeItem('qpw-test-resize');
    const sizes: Array<{ width: number; height: number }> = [];
    const { container } = render(
      <PieceWindow
        title="缩放测试"
        portal={false}
        width={400}
        height={300}
        minWidth={260}
        minHeight={180}
        defaultPosition={{ x: 120, y: 100 }}
        storageKey="qpw-test-resize"
        onSizeChange={(s) => sizes.push(s)}
      >
        <span>resizable</span>
      </PieceWindow>,
    );
    const win = container.querySelector<HTMLElement>('.qpw-window')!;
    const se = container.querySelector<HTMLElement>('[data-qpw-resize="se"]')!;
    const nw = container.querySelector<HTMLElement>('[data-qpw-resize="nw"]')!;
    se.setPointerCapture = () => {};
    nw.setPointerCapture = () => {};

    // Drag bottom-right corner outward (+120w, +80h)
    fireEvent.pointerDown(se, { button: 0, pointerId: 1, clientX: 520, clientY: 400 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 640, clientY: 480 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(win.style.width).toBe('520px');
    expect(win.style.height).toBe('380px');
    expect(sizes[0]).toEqual({ width: 520, height: 380 });

    // Drag top-left corner inward past minWidth -> right edge stays anchored at 120+520=640
    fireEvent.pointerDown(nw, { button: 0, pointerId: 2, clientX: 120, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 500, clientY: 360 });
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(win.style.width).toBe('260px');
    expect(win.style.height).toBe('180px');
    expect(win.style.left).toBe('380px');
    expect(win.style.top).toBe('300px');
    expect(win.style.transform).toBe('');

    const saved = JSON.parse(window.localStorage.getItem('qpw-test-resize') ?? '{}') as {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    };
    expect(saved).toEqual({ x: 380, y: 300, width: 260, height: 180 });
  });

  test('supports auto placement with avoidRects, PieceStackProvider, IME-safe Escape, and outside click', () => {
    const pos = computeAnchoredPiecePosition(
      { left: 465, top: 820, right: 660, bottom: 850, width: 195, height: 30 },
      420,
      620,
      1440,
      900,
      'auto',
      14,
      [{ left: 0, top: 0, right: 448, bottom: 900, width: 448, height: 900 }],
    );
    expect(pos).toEqual({ x: 674, y: 268 });

    let closedA = 0;
    let closedB = 0;
    function ProviderHarness() {
      const stack = usePieceStack({ baseZIndex: 190 });
      return (
        <PieceStackProvider value={stack}>
          <button type="button" className="ignored-trigger">trigger</button>
          <PieceWindow
            id="pa"
            title="面板 A"
            portal={false}
            dir="rtl"
            dataAttrs={{ 'data-test-piece': 'a' }}
            onClose={() => { closedA += 1; }}
          >
            <span>a</span>
          </PieceWindow>
          <PieceWindow
            id="pb"
            title="面板 B"
            portal={false}
            closeOnOutsideClick
            ignoreOutsideSelector=".ignored-trigger"
            onClose={() => { closedB += 1; }}
          >
            <span>b</span>
          </PieceWindow>
        </PieceStackProvider>
      );
    }

    const { container, getByText } = render(<ProviderHarness />);
    const winA = container.querySelector<HTMLElement>('[data-qpw-id="pa"]')!;
    const winB = container.querySelector<HTMLElement>('[data-qpw-id="pb"]')!;
    expect(winA.getAttribute('dir')).toBe('rtl');
    expect(winA.getAttribute('data-test-piece')).toBe('a');
    expect(winA.getAttribute('aria-modal')).toBe('false');
    expect(Number(winB.style.zIndex)).toBeGreaterThan(Number(winA.style.zIndex));

    // IME composition Escape must NOT close topmost piece
    fireEvent.keyDown(window, { key: 'Escape', keyCode: 229 });
    expect(closedB).toBe(0);

    // Ignored outside trigger does NOT close B
    fireEvent.pointerDown(getByText('trigger'));
    expect(closedB).toBe(0);

    // Clicking outside closes topmost B only
    fireEvent.pointerDown(document.body);
    expect(closedB).toBe(1);
    expect(closedA).toBe(0);

    // Plain Escape closes topmost B (still mounted in this harness) without touching A
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closedB).toBe(2);
    expect(closedA).toBe(0);
  });

  test('restores initialOrder immediately and honors preferInitialGeom over stale localStorage', () => {
    window.localStorage.setItem('test-pw-geom', JSON.stringify({ x: 10, y: 10, width: 300, height: 200 }));
    function RestoreHarness() {
      const stack = usePieceStack({ initialOrder: ['settings', 'inspector', 'settings'] });
      return (
        <div data-order={stack.order.join(',')}>
          {stack.isOpen('settings') && (
            <PieceWindow
              id="settings"
              title="设置"
              portal={false}
              noInitialFade
              storageKey="test-pw-geom"
              initialGeom={{ x: 120, y: 90, width: 720, height: 540 }}
              preferInitialGeom
              zIndex={stack.zIndexOf('settings')}
              isTopmost={stack.isTopmost('settings')}
            >
              <span>body</span>
            </PieceWindow>
          )}
        </div>
      );
    }
    const { container } = render(<RestoreHarness />);
    expect(container.firstElementChild?.getAttribute('data-order')).toBe('settings,inspector');
    const win = container.querySelector<HTMLElement>('[data-qpw-id="settings"]')!;
    expect(win.style.left).toBe('120px');
    expect(win.style.top).toBe('90px');
    expect(win.style.width).toBe('720px');
    expect(win.style.height).toBe('540px');
    expect(JSON.parse(window.localStorage.getItem('test-pw-geom')!)).toEqual({
      x: 120,
      y: 90,
      width: 720,
      height: 540,
    });
  });

  test('dismisses on outside tap on mobile/touch viewports while staying persistent on desktop', () => {
    const origMatchMedia = window.matchMedia;
    let isMobile = false;
    window.matchMedia = ((query: string) => ({
      matches: isMobile,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    try {
      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      let closed = 0;

      // Desktop: stays open on outside pointerdown
      const { unmount } = render(
        <PieceWindow id="desk" title="偏好" portal={false} anchor={anchor} onClose={() => { closed += 1; }}>
          <span>body</span>
        </PieceWindow>,
      );
      fireEvent.pointerDown(document.body);
      expect(closed).toBe(0);
      unmount();

      // Mobile/touch: closes on outside tap, ignores anchor tap
      isMobile = true;
      const r2 = render(
        <PieceWindow id="mob" title="偏好" portal={false} anchor={anchor} onClose={() => { closed += 1; }}>
          <span>body</span>
        </PieceWindow>,
      );
      fireEvent.pointerDown(anchor);
      expect(closed).toBe(0);
      fireEvent.pointerDown(document.body);
      expect(closed).toBe(1);
      r2.unmount();

      // Explicit false opts out even on mobile
      const r3 = render(
        <PieceWindow
          id="mob-lock"
          title="锁定"
          portal={false}
          closeOnOutsideClick={false}
          onClose={() => { closed += 1; }}
        >
          <span>body</span>
        </PieceWindow>,
      );
      fireEvent.pointerDown(document.body);
      expect(closed).toBe(1);
      r3.unmount();
      anchor.remove();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
