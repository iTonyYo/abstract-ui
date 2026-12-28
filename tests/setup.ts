import { plugin } from 'bun';
import { Window } from 'happy-dom';

// 在 Bun 测试环境中为 CSS 副作用导入提供空模块
plugin({
  name: 'css-noop-loader',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, () => ({
      contents: '',
      loader: 'js',
    }));
  },
});

if (typeof globalThis.window === 'undefined') {
  const window = new Window({ url: 'http://localhost:9009/' });
  Object.defineProperty(window.document, 'compatMode', {
    value: 'CSS1Compat',
    configurable: true,
  });
  Object.assign(globalThis, {
    window,
    document: window.document,
    navigator: window.navigator,
    DOMParser: window.DOMParser,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    SVGElement: window.SVGElement,
    EventTarget: window.EventTarget,
    Event: window.Event,
    CustomEvent: window.CustomEvent,
    MouseEvent: window.MouseEvent,
    KeyboardEvent: window.KeyboardEvent,
    ClipboardEvent: window.ClipboardEvent,
    ResizeObserver: window.ResizeObserver,
    MutationObserver: window.MutationObserver,
    getComputedStyle: window.getComputedStyle.bind(window),
    matchMedia: window.matchMedia.bind(window),
    requestAnimationFrame: (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  });
}
