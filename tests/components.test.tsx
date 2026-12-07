import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';

import Circle from 'kits/Circle';
import Image from 'kits/Image';
import SingleLineText from 'kits/SingleLineText';

import CongruentGrid from 'layouts/CongruentGrid';
import DiyCell from 'layouts/CongruentGrid/DiyCell';
import Expanded2ColsLayout from 'layouts/Expanded2ColsLayout';
import IdenticalGrid from 'layouts/IdenticalGrid';
import IGItem from 'layouts/IGItem';
import Masonry from 'layouts/Masonry';
import CellMeasurerCache from 'layouts/Masonry/CellMeasurerCache';
import Measure from 'layouts/Measure';
import Stack from 'layouts/Stack';
import YGutter from 'layouts/YGutter';

import Alert from 'components/Alert';
import BitmapIcon from 'components/BitmapIcon';
import ElasticHeightPanel from 'components/ElasticHeightPanel';
import InputGroupSingleChar from 'components/InputGroupSingleChar';
import InputSingleChar from 'components/InputSingleChar';
import List from 'components/List';
import PieceWindow from 'components/PieceWindow';
import IconClose from 'components/SvgIcon/IconClose';
import IconEdit from 'components/SvgIcon/IconEdit';
import IconPublic from 'components/SvgIcon/IconPublic';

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
});
