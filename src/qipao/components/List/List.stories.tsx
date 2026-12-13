import preview from '#.storybook/preview';
import { expect, fn } from 'storybook/test';
import cn from 'classnames';

import PaddingBox from 'layouts/PaddingBox';

import ButtonOpenCollection from 'components/ButtonOpenCollection';
import List from 'components/List';

import collections from './collections';

const meta = preview.meta({
  title: '气泡/组件/列表',
  component: List,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    defaultHighlight: {
      name: '默认高亮行索引',
      control: { type: 'range', min: 0, max: collections.length - 1, step: 1 },
    },
    scrollToDefaultHighlight: {
      name: '自动滚至高亮项',
      control: 'boolean',
    },
    className: {
      name: '自定义类名',
      control: 'text',
    },
    collections: {
      control: false,
    },
    children: {
      control: false,
    },
    onClick: {
      table: { category: '事件' },
    },
  },
  args: {
    className: 'list-demo',
    collections,
    defaultHighlight: 2,
    scrollToDefaultHighlight: true,
    children: () => null,
    onClick: fn(),
  },
});

export const Default = meta.story({
  name: '默认',
  render: (args) => (
    <List {...args}>
      {({ index, highlight, getHighlight, rowData }) => {
        const item = rowData as { title: string };
        return (
          <PaddingBox
            padding="0 18px"
            key={`list-row-${index}`}
            className="list-row"
          >
            <ButtonOpenCollection
              className={cn({
                highlight: index === getHighlight(),
              })}
              onClick={() => highlight(index)}
            >
              {item.title}
            </ButtonOpenCollection>
          </PaddingBox>
        );
      }}
    </List>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const list = canvasElement.querySelector<HTMLElement>('.list');
    await expect(list).toHaveAttribute('data-initial-scroll-top', '58');
    const buttons = canvasElement.querySelectorAll<HTMLElement>(
      '.btn-open-collection',
    );
    await expect(buttons.length).toBeGreaterThan(3);
    await expect(buttons[args.defaultHighlight ?? 0]).toHaveClass('highlight');
    await userEvent.click(buttons[0]);
    await expect(buttons[0]).toHaveClass('highlight');
    await expect(args.onClick).toHaveBeenCalled();
  },
});

export const AlignRight = meta.story({
  name: '右对齐',
  args: {
    className: 'align-right list-demo',
  },
  render: (args) => (
    <List {...args}>
      {({ index, highlight, getHighlight, rowData }) => {
        const item = rowData as { title: string };
        return (
          <PaddingBox
            padding="0 18px"
            key={`list-row-${index}`}
            className="list-row"
          >
            <ButtonOpenCollection
              className={cn('flex-width', {
                highlight: index === getHighlight(),
              })}
              onClick={() => highlight(index)}
            >
              {item.title}
            </ButtonOpenCollection>
          </PaddingBox>
        );
      }}
    </List>
  ),
  play: async ({ canvasElement, args, userEvent }) => {
    const list = canvasElement.querySelector<HTMLElement>('.list');
    await expect(list).toHaveClass('align-right');
    const buttons = canvasElement.querySelectorAll<HTMLElement>(
      '.btn-open-collection',
    );
    await userEvent.click(buttons[1]);
    await expect(buttons[1]).toHaveClass('highlight');
    await expect(args.onClick).toHaveBeenCalled();
  },
});
