import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';

import Circle from 'kits/Circle';
import Image from 'kits/Image';
import Kbd from 'kits/Kbd';
import SingleLineText from 'kits/SingleLineText';
import {
  DEFAULT_THEME_ID,
  DEFAULT_VISUAL_THEME,
  listThemes,
  resolveTheme,
  SKETCH_DARK_VISUAL_THEME,
  SKETCH_LIGHT_VISUAL_THEME,
  themeToCssVariables,
} from 'themes/index';
import {
  DESIGN_TOKENS,
  SHORTCUT_CONVENTIONS,
  STRUCTURAL_CONTRACTS,
  Z_INDEX_TOKENS,
} from 'tokens/index';

import AdaptiveShell from 'layouts/AdaptiveShell';
import CenterOverlay from 'layouts/CenterOverlay';
import CongruentGrid from 'layouts/CongruentGrid';
import DiyCell from 'layouts/CongruentGrid/DiyCell';
import DraggableBox from 'layouts/DraggableBox';
import Expanded2ColsLayout from 'layouts/Expanded2ColsLayout';
import HotkeyTrigger, { matchHotkey } from 'layouts/HotkeyTrigger';
import IdenticalGrid from 'layouts/IdenticalGrid';
import IGItem from 'layouts/IGItem';
import Masonry from 'layouts/Masonry';
import CellMeasurerCache from 'layouts/Masonry/CellMeasurerCache';
import Measure from 'layouts/Measure';
import {
  isDrawerSidebarViewport,
  resolveMasonryTrack,
  resolveSidebarWidth,
  resolveViewportTier,
} from 'layouts/Responsive';
import ResponsiveTrack from 'layouts/ResponsiveTrack';
import SlideOverDrawer from 'layouts/SlideOverDrawer';
import Stack from 'layouts/Stack';
import ViewportObserver from 'layouts/ViewportObserver';
import VirtualList, {
  computeScrollOffsetForIndex,
  normalizeStickyIndices,
  resolveFixedVirtualRange,
  type VirtualListHandle,
} from 'layouts/VirtualList';
import YGutter from 'layouts/YGutter';

import Alert from 'components/Alert';
import BitmapIcon from 'components/BitmapIcon';
import DrawerToggleButton from 'components/DrawerToggleButton';
import ElasticHeightPanel from 'components/ElasticHeightPanel';
import ExpandedBlockRadioChoice from 'components/ExpandedBlockRadioChoice';
import ExpandedBlockRadioGroup from 'components/ExpandedBlockRadioGroup';
import FieldLabel from 'components/FieldLabel';
import InputGroupSingleChar from 'components/InputGroupSingleChar';
import InputSingleChar from 'components/InputSingleChar';
import List from 'components/List';
import OptionCaption from 'components/OptionCaption';
import PieceWindow from 'components/PieceWindow';
import Scrim from 'components/Scrim';
import SettingSection from 'components/SettingSection';
import ShortcutHintBar from 'components/ShortcutHintBar';
import IconClose from 'components/SvgIcon/IconClose';
import IconEdit from 'components/SvgIcon/IconEdit';
import IconPublic from 'components/SvgIcon/IconPublic';
import WindowFrame, { WINDOW_FRAME_DRAG_HANDLE } from 'components/WindowFrame';

import EditCollectionPiece from 'pieces/EditCollectionPiece';
import LetItBePublicPiece from 'pieces/LetItBePublicPiece';

let errorSpy: ReturnType<typeof spyOn>;
let warnSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  errorSpy = spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  expect(errorSpy).not.toHaveBeenCalled();
  expect(warnSpy).not.toHaveBeenCalled();
  errorSpy.mockRestore();
  warnSpy.mockRestore();
});

describe('kits & layouts', () => {
  test('Circle, Image, SingleLineText render cleanly without style errors', () => {
    const { container } = render(
      <>
        <Circle size="40px" />
        <Image src="https://example.com/a.png" size="100px" alt="sample" />
        <SingleLineText size="12px">单行文本</SingleLineText>
      </>,
    );
    expect(container.querySelector<HTMLElement>('.circle')?.style.width).toBe(
      '40px',
    );
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('sample');
  });

  test('Stack and BitmapIcon assign string width/height for single-value size', () => {
    const { container } = render(
      <>
        <Stack size="120px">
          <div>a</div>
        </Stack>
        <BitmapIcon size="24px" src="a.png" xsrc="a@2x.png" />
      </>,
    );
    expect(container.querySelector<HTMLElement>('.stack')?.style.width).toBe(
      '120px',
    );
    expect(
      container.querySelector<HTMLElement>('.bitmap-icon')?.style.width,
    ).toBe('24px');
  });

  test('CongruentGrid recognizes DiyCell and filters float/width/height', () => {
    const { container } = render(
      <CongruentGrid width="210px" rowHeight="100px" columnWidth="70px">
        <div>normal</div>
        <DiyCell
          className="custom-cell"
          style={{ width: '999px', background: 'rgb(0, 0, 0)' }}
        >
          diy
        </DiyCell>
      </CongruentGrid>,
    );
    const customCell = container.querySelector<HTMLElement>('.custom-cell');
    expect(customCell).not.toBeNull();
    expect(customCell?.style.width).toBe('70px');
    expect(customCell?.style.background).toContain('rgb(0, 0, 0)');
  });

  test('IdenticalGrid does not mutate passed style object', () => {
    const outerStyle = { background: 'red' };
    const itemStyle = { color: 'blue' };
    render(
      <IdenticalGrid width={200} columnCount={2} gap={10} style={outerStyle}>
        <IGItem style={itemStyle}>1</IGItem>
        <IGItem>2</IGItem>
      </IdenticalGrid>,
    );
    expect(outerStyle).toEqual({ background: 'red' });
    expect(itemStyle).toEqual({ color: 'blue' });
  });

  test('Expanded2ColsLayout handles sparse children and YGutter keeps height', () => {
    const { container } = render(
      <>
        <Expanded2ColsLayout split={0.6}>
          <span>only-left</span>
        </Expanded2ColsLayout>
        <YGutter height="24px" style={{ background: 'red' }} />
      </>,
    );
    expect(container.querySelector('.left')?.textContent).toBe('only-left');
    expect(
      container.querySelector<HTMLElement>('.y-gutter')?.style.height,
    ).toBe('24px');
  });

  test('Masonry imports via barrel and renders with CellMeasurerCache & Measure', () => {
    const cache = new CellMeasurerCache({
      defaultWidth: 200,
      fixedWidth: true,
      fixedHeight: false,
    });
    const { container } = render(
      <Masonry
        cache={cache}
        identity="test-1"
        cellCount={3}
        initialWidth={640}
        columnWidth={200}
        gap={10}
      >
        {({ key, cellIndex, style }) => (
          <Measure
            key={key}
            style={style}
            onMeasure={({ clientHeight }) => {
              if (!cache.has(cellIndex, 0)) {
                cache.set(cellIndex, 0, cache.defaultWidth, clientHeight);
              }
            }}
          >
            <div>item-{cellIndex}</div>
          </Measure>
        )}
      </Masonry>,
    );
    expect(container.querySelectorAll('.measure').length).toBe(3);
  });

  test('Responsive track & breakpoints resolve mobile, small/large tablet, and desktop geometry cleanly', () => {
    expect(resolveViewportTier(390)).toBe('mobile');
    expect(resolveViewportTier(744)).toBe('tablet-sm');
    expect(resolveViewportTier(1024)).toBe('tablet-lg');
    expect(resolveViewportTier(1440)).toBe('desktop');

    expect(isDrawerSidebarViewport(768)).toBe(true);
    expect(isDrawerSidebarViewport(1024)).toBe(false);
    expect(resolveSidebarWidth(390)).toBe(0);
    expect(resolveSidebarWidth(1024)).toBe(280);
    expect(resolveSidebarWidth(1440)).toBe(337);

    const mobile = resolveMasonryTrack(390);
    expect(mobile.columnCount).toBe(1);
    expect(mobile.columnWidth).toBe(358);
    expect(mobile.insetX).toBe(16);

    const tabletSm = resolveMasonryTrack(744);
    expect(tabletSm.columnCount).toBe(2);
    expect(tabletSm.columnWidth).toBe(340);

    const tabletLg = resolveMasonryTrack(1024);
    expect(tabletLg.columnCount).toBe(4);
    expect(tabletLg.columnWidth).toBe(228);

    const desktop = resolveMasonryTrack(1440);
    expect(desktop.columnCount).toBe(5);
    expect(desktop.columnWidth).toBe(228);
  });

  test('Masonry preserves cached heights across fluid columnWidth changes without collapsing', () => {
    const cache = new CellMeasurerCache({
      defaultWidth: 228,
      fixedWidth: false,
      fixedHeight: false,
    });
    cache.set(0, 0, 251, 180);
    cache.set(1, 0, 251, 120);

    const { rerender, container } = render(
      <Masonry
        cache={cache}
        identity="fluid-1"
        cellCount={2}
        columnCount={1}
        initialWidth={251}
        columnWidth={251}
        gap={16}
      >
        {({ key, style }) => (
          <div key={key} className="fluid-cell" style={style} />
        )}
      </Masonry>,
    );

    rerender(
      <Masonry
        cache={cache}
        identity="fluid-1"
        cellCount={2}
        columnCount={1}
        initialWidth={252}
        columnWidth={252}
        gap={16}
      >
        {({ key, style }) => (
          <div key={key} className="fluid-cell" style={style} />
        )}
      </Masonry>,
    );

    // 高度缓存不应被清空回退到默认 30px
    expect(cache.getHeight(0, 0)).toBe(180);
    const cells = container.querySelectorAll<HTMLElement>('.fluid-cell');
    expect(cells[1]?.style.top).toBe('196px');
  });

  test('ResponsiveTrack, ViewportObserver, AdaptiveShell, SlideOverDrawer, Scrim & DrawerToggleButton compose cleanly', () => {
    let closed = false;
    const { container } = render(
      <ViewportObserver>
        {() => (
          <AdaptiveShell
            sidebarVisible
            sidebarMode="drawer"
            drawerOpen
            onDrawerClose={() => {
              closed = true;
            }}
            drawerBackdrop={
              <Scrim
                onClick={() => {
                  closed = true;
                }}
              />
            }
            drawerTrigger={<DrawerToggleButton expanded onClick={() => {}} />}
            sidebar={<div>sidebar-body</div>}
            main={
              <ResponsiveTrack insetX={16} contentWidth={358}>
                <div>track-body</div>
              </ResponsiveTrack>
            }
          />
        )}
      </ViewportObserver>,
    );

    expect(container.querySelector('.responsive-track-lane')).not.toBeNull();
    expect(
      container.querySelector('.slide-over-drawer-panel.is-open'),
    ).not.toBeNull();
    const scrim = container.querySelector<HTMLElement>('.scrim');
    expect(scrim).not.toBeNull();
    if (scrim) {
      fireEvent.click(scrim);
    }
    expect(closed).toBe(true);

    const drawerOnly = render(
      <SlideOverDrawer open onClose={() => {}}>
        <div>drawer</div>
      </SlideOverDrawer>,
    );
    expect(
      drawerOnly.container.querySelector('.slide-over-drawer-panel.is-open'),
    ).not.toBeNull();
  });
});

describe('qipao components & pieces', () => {
  test('PieceWindow renders with nodeRef and TitleBar triggers onClose', () => {
    let closed = false;
    const { container } = render(
      <PieceWindow
        w="280px"
        h="200px"
        name="测试窗口"
        onClose={() => {
          closed = true;
        }}
      >
        <div>body</div>
      </PieceWindow>,
    );
    const closeBtn = container.querySelector('.btn-close-piece-window');
    expect(closeBtn).not.toBeNull();
    if (closeBtn) {
      fireEvent.click(closeBtn);
    }
    expect(closed).toBe(true);
  });

  test('ElasticHeightPanel handles default size="auto" and explicit maxHeight', () => {
    const { container } = render(
      <>
        <ElasticHeightPanel size="auto">auto content</ElasticHeightPanel>
        <ElasticHeightPanel size="240px 480px">bounded</ElasticHeightPanel>
      </>,
    );
    expect(container.querySelectorAll('.elastic-height-panel').length).toBe(2);
  });

  test('List renders visibly by default and invokes render prop', () => {
    const { container } = render(
      <List collections={[{ title: 'A' }, { title: 'B' }]}>
        {({ index, rowData }) => (
          <div key={index} className="row">
            {rowData.title}
          </div>
        )}
      </List>,
    );
    expect(container.querySelectorAll('.row').length).toBe(2);
  });

  test('Alert and SvgIcon family respect size props', () => {
    const { container } = render(
      <>
        <Alert padding="8px">错误提示</Alert>
        <IconClose size="12px" />
        <IconEdit size="14px" />
        <IconPublic size="16px" />
      </>,
    );
    expect(container.querySelector('.alert')?.textContent).toBe('错误提示');
    expect(
      container.querySelector<HTMLElement>('.icon-close')?.style.width,
    ).toBe('12px');
    expect(
      container.querySelector<HTMLElement>('.icon-edit')?.style.width,
    ).toBe('14px');
    expect(
      container.querySelector<HTMLElement>('.icon-public')?.style.width,
    ).toBe('16px');
  });

  test('InputSingleChar and InputGroupSingleChar handle typing, backspace, and sync reset', () => {
    let deletedIndex = -1;
    let submitted = '';
    const { container } = render(
      <>
        <InputSingleChar
          tabIndex={2}
          onDelete={({ tabIndex }) => {
            deletedIndex = tabIndex;
          }}
        />
        <InputGroupSingleChar
          charCount={4}
          width={200}
          gap={8}
          then={({ value, actions }) => {
            submitted = value;
            actions.reset();
          }}
        />
      </>,
    );
    const firstInput = container.querySelector('.input-single-char');
    expect(firstInput).not.toBeNull();
    if (firstInput) {
      fireEvent.keyDown(firstInput, { key: 'Backspace' });
    }
    expect(deletedIndex).toBe(2);

    const groupInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        '.ipts-group-single-char input',
      ),
    );
    expect(groupInputs).toHaveLength(4);
    for (const [idx, ch] of ['1', '2', '3', '4'].entries()) {
      fireEvent.change(groupInputs[idx], { target: { value: ch } });
    }
    expect(submitted).toBe('1234');

    const resetInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        '.ipts-group-single-char input',
      ),
    );
    expect(resetInputs.map((el) => el.value)).toEqual(['', '', '', '']);
  });

  test('EditCollectionPiece and LetItBePublicPiece render under React 19 cleanly', () => {
    const collections = [
      {
        userId: 'u1',
        collectionId: 'c1',
        visibleType: 'public',
        title: '我的清单',
        description: '描述文本',
      },
    ];
    const { container } = render(
      <>
        <EditCollectionPiece
          collectionIndex={0}
          collections={collections}
          remoteSave={() => {}}
          closePieceLetItBePublic={() => {}}
        />
        <LetItBePublicPiece
          collectionIndex={0}
          collections={collections}
          host="https://qipao.app"
          closePieceLetItBePublic={() => {}}
          updateCollectionVisibleType={() => {}}
        />
      </>,
    );
    expect(container.querySelector('.edit-collection-piece')).not.toBeNull();
    expect(
      container.querySelector('.let-it-be-public-piece svg'),
    ).not.toBeNull();
  });

  test('HotkeyTrigger, CenterOverlay, DraggableBox, Kbd, and WindowFrame compose cleanly', () => {
    expect(
      matchHotkey({ key: '?', code: 'Slash', shiftKey: true }, 'shift+?'),
    ).toBe(true);
    expect(
      matchHotkey({ key: '？', code: 'Slash', shiftKey: true }, 'shift+?'),
    ).toBe(true);
    expect(
      matchHotkey(
        {
          key: '?',
          code: 'Slash',
          shiftKey: true,
          target: document.createElement('input'),
        },
        'shift+?',
      ),
    ).toBe(false);

    let triggered = 0;
    let closed = 0;
    const { container } = render(
      <>
        <HotkeyTrigger
          combo="shift+?"
          onTrigger={() => {
            triggered += 1;
          }}
        />
        <CenterOverlay
          open
          label="原子测试弹窗"
          dragHandle={WINDOW_FRAME_DRAG_HANDLE}
          dragBounds={false}
          backdrop={
            <Scrim
              onClick={() => {
                closed += 1;
              }}
            />
          }
          onClose={() => {
            closed += 1;
          }}
        >
          <WindowFrame
            width="280px"
            title="原子窗体"
            draggableHandle
            onClose={() => {
              closed += 1;
            }}
          >
            <Kbd>Esc</Kbd>
          </WindowFrame>
        </CenterOverlay>
        <DraggableBox width="160px" defaultPosition={{ x: 10, y: 20 }}>
          <span>drag-content</span>
        </DraggableBox>
        <DraggableBox positioning="relative" width="160px" className="rel-drag">
          <span>rel-drag-content</span>
        </DraggableBox>
      </>,
    );

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '?',
        code: 'Slash',
        shiftKey: true,
        bubbles: true,
      }),
    );
    expect(triggered).toBe(1);

    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.querySelector('.kit-kbd')?.textContent).toBe('Esc');
    expect(
      container.querySelector('.center-overlay-draggable.react-draggable'),
    ).not.toBeNull();
    expect(
      container.querySelector<HTMLElement>('.rel-drag')?.style.position,
    ).toBe('relative');

    // 验证通过标题栏句柄拖拽模态浮窗可产生相对位移，且关闭按钮不受拖拽拦截
    const dragHost = container.querySelector<HTMLElement>(
      '.center-overlay-draggable',
    );
    const dragHandleEl = container.querySelector<HTMLElement>('.piece-name');
    expect(dragHost).not.toBeNull();
    expect(dragHandleEl).not.toBeNull();
    if (dragHandleEl && dragHost) {
      fireEvent.mouseDown(dragHandleEl, {
        clientX: 100,
        clientY: 100,
        button: 0,
      });
      fireEvent.mouseMove(document, { clientX: 160, clientY: 145 });
      fireEvent.mouseUp(document, { clientX: 160, clientY: 145 });
      expect(dragHost.style.transform).toMatch(/translate\(60px,\s*45px\)/);
    }

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(closed).toBe(1);
  });

  test('FieldLabel, OptionCaption, SettingSection, ShortcutHintBar, RadioGroup onChange, and controlled List activeIndex', () => {
    let selected = 'a';
    const { container, rerender } = render(
      <>
        <SettingSection label="分组标题" hint="分组提示">
          <ExpandedBlockRadioGroup
            selected={selected}
            gap="6px"
            onChange={(value) => {
              selected = value;
            }}
          >
            <ExpandedBlockRadioChoice value="a" align="start">
              <OptionCaption label="项 A" description="说明 A" />
            </ExpandedBlockRadioChoice>
            <ExpandedBlockRadioChoice value="b" align="start">
              <OptionCaption label="项 B" description="说明 B" />
            </ExpandedBlockRadioChoice>
          </ExpandedBlockRadioGroup>
        </SettingSection>
        <FieldLabel>独立标签</FieldLabel>
        <ShortcutHintBar items={[{ keys: ['Shift', '?'], label: '切换' }]} />
        <List activeIndex={1} collections={[{ title: '一' }, { title: '二' }]}>
          {({ index, getHighlight, rowData }) => (
            <div
              key={index}
              data-active={index === getHighlight() ? 'yes' : 'no'}
              className="controlled-row"
            >
              {rowData.title}
            </div>
          )}
        </List>
      </>,
    );

    expect(container.querySelectorAll('.field-label')).toHaveLength(2);
    expect(container.querySelectorAll('.shortcut-hint-bar kbd')).toHaveLength(
      2,
    );
    const radios = container.querySelectorAll<HTMLElement>('[role="radio"]');
    expect(radios).toHaveLength(2);
    expect(radios[0].getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radios[1]);
    expect(selected).toBe('b');

    const rows = container.querySelectorAll('.controlled-row');
    expect(rows[0].getAttribute('data-active')).toBe('no');
    expect(rows[1].getAttribute('data-active')).toBe('yes');

    rerender(
      <List activeIndex={0} collections={[{ title: '二' }, { title: '一' }]}>
        {({ index, getHighlight, rowData }) => (
          <div
            key={index}
            data-active={index === getHighlight() ? 'yes' : 'no'}
            className="controlled-row"
          >
            {rowData.title}
          </div>
        )}
      </List>,
    );
    const reorderedRows = container.querySelectorAll('.controlled-row');
    expect(reorderedRows[0].getAttribute('data-active')).toBe('yes');
  });

  test('themes layer isolates default and sketch visual themes from theme-invariant structural contracts', () => {
    expect(DEFAULT_VISUAL_THEME.id).toBe(DEFAULT_THEME_ID);
    expect(resolveTheme('default')).toBe(DEFAULT_VISUAL_THEME);
    expect(resolveTheme('sketch-light')).toBe(SKETCH_LIGHT_VISUAL_THEME);
    expect(resolveTheme('sketch-dark')).toBe(SKETCH_DARK_VISUAL_THEME);
    expect(resolveTheme('unregistered-theme')).toBe(DEFAULT_VISUAL_THEME);
    expect(listThemes()).toEqual([
      DEFAULT_VISUAL_THEME,
      SKETCH_LIGHT_VISUAL_THEME,
      SKETCH_DARK_VISUAL_THEME,
    ]);

    const cssVars = themeToCssVariables(DEFAULT_VISUAL_THEME);
    expect(cssVars['--aui-accent-primary']).toBe('#ea514e');
    expect(cssVars['--aui-radius-window']).toBe('6px');
    expect(Object.keys(cssVars).length).toBeGreaterThanOrEqual(20);

    expect(STRUCTURAL_CONTRACTS.zIndex).toBe(Z_INDEX_TOKENS);
    expect(Z_INDEX_TOKENS.centerOverlay).toBeGreaterThan(
      Z_INDEX_TOKENS.pieceWindow,
    );
    expect(Z_INDEX_TOKENS.pieceWindow).toBeGreaterThan(Z_INDEX_TOKENS.drawer);
    expect(Z_INDEX_TOKENS.drawer).toBeGreaterThan(Z_INDEX_TOKENS.drawerTrigger);
    expect(DESIGN_TOKENS.theme).toBe(DEFAULT_VISUAL_THEME);
    expect(DESIGN_TOKENS.accent.primary).toBe('#ea514e');
    expect(SHORTCUT_CONVENTIONS.map((item) => item.combo)).toEqual([
      'shift+?',
      'escape',
    ]);
  });

  test('zero-flicker SSR & pre-paint contracts: Masonry ready gate, ViewportObserver initialWidth, List scroll-top metadata, and RadioGroup columns grid', () => {
    // 1. Masonry: unmeasured SSR emits data-masonry-ready="false" + geometry metadata; client mount settles synchronously to "true"
    const coldCache = new CellMeasurerCache({
      defaultWidth: 228,
      fixedWidth: false,
      fixedHeight: false,
    });
    const ssrMasonryHtml = renderToStaticMarkup(
      <Masonry
        cache={coldCache}
        identity="ssr-zero-flicker"
        cellCount={2}
        columnCount={2}
        initialWidth={472}
        columnWidth={228}
        gap={16}
      >
        {({ key, cellIndex, style }) => (
          <div key={key} data-masonry-index={cellIndex} style={style} />
        )}
      </Masonry>,
    );
    expect(ssrMasonryHtml).toContain('data-masonry-ready="false"');
    expect(ssrMasonryHtml).toContain('data-masonry-columns="2"');
    expect(ssrMasonryHtml).toContain('data-masonry-column-width="228"');
    expect(ssrMasonryHtml).toContain('data-masonry-gap="16"');

    const { container: mountedMasonry } = render(
      <Masonry
        cache={coldCache}
        identity="ssr-zero-flicker"
        cellCount={2}
        columnCount={2}
        initialWidth={472}
        columnWidth={228}
        gap={16}
      >
        {({ key, cellIndex, style }) => (
          <div key={key} data-masonry-index={cellIndex} style={style} />
        )}
      </Masonry>,
    );
    expect(
      mountedMasonry
        .querySelector('.masonry')
        ?.getAttribute('data-masonry-ready'),
    ).toBe('true');

    // 2. ViewportObserver respects initialWidth on SSR
    const ssrViewportHtml = renderToStaticMarkup(
      <ViewportObserver initialWidth={720}>
        {({ width, tier }) => <div data-width={width} data-tier={tier} />}
      </ViewportObserver>,
    );
    expect(ssrViewportHtml).toContain('data-width="720"');
    expect(ssrViewportHtml).toContain('data-tier="tablet-sm"');

    // 3. List exposes deterministic data-initial-scroll-top for pre-paint positioning
    const ssrListHtml = renderToStaticMarkup(
      <List
        scrollToDefaultHighlight
        defaultHighlight={4}
        collections={[
          { title: '1' },
          { title: '2' },
          { title: '3' },
          { title: '4' },
          { title: '5' },
        ]}
      >
        {({ index, rowData }) => <div key={index}>{rowData.title}</div>}
      </List>,
    );
    expect(ssrListHtml).toContain('data-initial-scroll-top="154"');

    // 4. ExpandedBlockRadioGroup supports multi-column grid layout
    const { container: gridContainer } = render(
      <ExpandedBlockRadioGroup selected="a" columns={2} gap="6px">
        <ExpandedBlockRadioChoice value="a" align="start">
          <OptionCaption label="项 A" description="正序" />
        </ExpandedBlockRadioChoice>
        <ExpandedBlockRadioChoice value="b" align="start">
          <OptionCaption label="项 B" description="倒序" />
        </ExpandedBlockRadioChoice>
      </ExpandedBlockRadioGroup>,
    );
    const gridEl = gridContainer.querySelector<HTMLElement>(
      '.expanded-block-radio-group-grid',
    );
    expect(gridEl).not.toBeNull();
    expect(gridEl?.style.getPropertyValue('--radio-columns')).toBe('2');
  });

  test('VirtualList renders only visible window + overscan, preserves ascending DOM order with native CSS sticky rows, and supports imperative scrollToIndex & variable heights', () => {
    // 1. Pure range & scroll alignment calculations
    expect(resolveFixedVirtualRange(10_000, 40, 4, 0, 320, 5)).toEqual({
      startIndex: 0,
      endIndex: 13,
      totalHeight: 10_000 * 44 - 4,
    });
    expect(resolveFixedVirtualRange(0, 40, 4, 0, 320, 5)).toEqual({
      startIndex: 0,
      endIndex: 0,
      totalHeight: 0,
    });
    expect(normalizeStickyIndices([42, -1, 5, 42, 999, 5], 100)).toEqual([
      5, 42,
    ]);
    expect(
      computeScrollOffsetForIndex({
        itemOffset: 4400,
        itemSize: 40,
        baseOffset: 0,
        currentScrollTop: 0,
        viewportHeight: 320,
        totalScrollableHeight: 44_000,
        align: 'start',
      }),
    ).toBe(4400);

    // 2. Fixed-height 10,000-row list mounts only a tiny slice + sticky row in strict ascending DOM order
    let handle: VirtualListHandle | null = null;
    const { container, rerender } = render(
      <VirtualList
        listRef={(instance) => {
          handle = instance;
        }}
        count={10_000}
        itemSize={40}
        gap={4}
        overscan={3}
        initialViewportHeight={220}
        stickyIndices={[350]}
        getItemKey={(index) => `row-${index}`}
      >
        {({ index, isSticky }) => (
          <div data-row-id={index} data-is-sticky={String(isSticky)}>
            Row {index}
          </div>
        )}
      </VirtualList>,
    );

    const listEl = container.querySelector<HTMLElement>('.aui-virtual-list');
    expect(listEl).not.toBeNull();
    const initialIndices = Array.from(
      container.querySelectorAll<HTMLElement>('[data-virtual-index]'),
    ).map((el) => Number(el.getAttribute('data-virtual-index')));
    expect(initialIndices.length).toBeLessThan(20);
    expect(initialIndices[0]).toBe(0);
    // Sticky row #350 sits after the initial [0..7] window in exact ascending DOM order
    expect(initialIndices[initialIndices.length - 1]).toBe(350);
    const stickyWrapper = container.querySelector<HTMLElement>(
      '[data-virtual-sticky="true"]',
    );
    expect(stickyWrapper?.style.position).toBe('sticky');
    expect(stickyWrapper?.style.top).toBe('0px');
    expect(stickyWrapper?.style.bottom).toBe('0px');

    // 3. Scroll past sticky row #350 -> #350 stays mounted and moves BEFORE the visible window in DOM order
    expect(handle).not.toBeNull();
    handle!.scrollToIndex(500, { align: 'start' });
    fireEvent.scroll(listEl!);
    const afterScrollIndices = Array.from(
      container.querySelectorAll<HTMLElement>('[data-virtual-index]'),
    ).map((el) => Number(el.getAttribute('data-virtual-index')));
    expect(afterScrollIndices[0]).toBe(350);
    expect(afterScrollIndices.includes(500)).toBe(true);
    // Strictly ascending DOM order with zero duplicates
    for (let i = 1; i < afterScrollIndices.length; i += 1) {
      expect(afterScrollIndices[i]!).toBeGreaterThan(
        afterScrollIndices[i - 1]!,
      );
    }

    // 4. Sticky row inside the visible window splits slices cleanly without duplicating the sticky row
    rerender(
      <VirtualList
        count={10_000}
        itemSize={40}
        gap={4}
        overscan={3}
        initialViewportHeight={220}
        stickyIndices={[500]}
        getItemKey={(index) => `row-${index}`}
      >
        {({ index, isSticky }) => (
          <div data-row-id={index} data-is-sticky={String(isSticky)}>
            Row {index}
          </div>
        )}
      </VirtualList>,
    );
    const inWindowIndices = Array.from(
      container.querySelectorAll<HTMLElement>('[data-virtual-index]'),
    ).map((el) => Number(el.getAttribute('data-virtual-index')));
    expect(inWindowIndices.filter((n) => n === 500)).toHaveLength(1);
    for (let i = 1; i < inWindowIndices.length; i += 1) {
      expect(inWindowIndices[i]!).toBeGreaterThan(inWindowIndices[i - 1]!);
    }

    // 5. Variable-height list + SSR static markup safety
    const ssrHtml = renderToStaticMarkup(
      <VirtualList
        count={200}
        itemSize={(index) => (index % 2 === 0 ? 50 : 30)}
        gap={2}
        overscan={2}
        initialViewportHeight={200}
      >
        {({ index }) => <div>Var {index}</div>}
      </VirtualList>,
    );
    expect(ssrHtml).toContain('data-virtual-count="200"');
    expect(ssrHtml).toContain('Var 0');
    expect(ssrHtml).not.toContain('Var 150');
  });

  test('CellMeasurerCache maintains exact columnWidth/rowHeight across O(1) growth, shrink-max, and clear', () => {
    const cache = new CellMeasurerCache({
      defaultWidth: 100,
      defaultHeight: 40,
    });

    cache.set(0, 0, 120, 80);
    cache.set(1, 0, 200, 60);
    cache.set(2, 0, 150, 90);
    expect(cache.columnWidth({ index: 0 })).toBe(200);
    expect(cache.rowHeight({ index: 1 })).toBe(60);

    // Updating a non-max cell preserves current column max
    cache.set(2, 0, 160, 110);
    expect(cache.columnWidth({ index: 0 })).toBe(200);
    expect(cache.rowHeight({ index: 2 })).toBe(110);

    // Shrinking the current max triggers rescan to next largest cell (160)
    cache.set(1, 0, 110, 50);
    expect(cache.columnWidth({ index: 0 })).toBe(160);
    expect(cache.rowHeight({ index: 1 })).toBe(50);

    // Clearing the current max cell falls back to remaining max (120)
    cache.clear(2, 0);
    expect(cache.columnWidth({ index: 0 })).toBe(120);
  });
});
