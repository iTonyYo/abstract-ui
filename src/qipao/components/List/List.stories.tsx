import preview from '#.storybook/preview';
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
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <List
      className="list-demo"
      collections={collections}
      defaultHighlight={2}
      scrollToDefaultHighlight
    >
      {({ index, getHighlight, rowData: { title } }) => (
        <PaddingBox
          padding="0 18px"
          key={`list-row-${index}`}
          className="list-row"
        >
          <ButtonOpenCollection
            className={cn({
              highlight: index === getHighlight(),
            })}
          >
            {title}
          </ButtonOpenCollection>
        </PaddingBox>
      )}
    </List>
  ),
});

export const AlignRight = meta.story({
  name: '右对齐',
  render: () => (
    <List
      className="align-right list-demo"
      collections={collections}
      defaultHighlight={2}
      scrollToDefaultHighlight
    >
      {({ index, getHighlight, rowData: { title } }) => (
        <PaddingBox
          padding="0 18px"
          key={`list-row-${index}`}
          className="list-row"
        >
          <ButtonOpenCollection
            className={cn('flex-width', {
              highlight: index === getHighlight(),
            })}
          >
            {title}
          </ButtonOpenCollection>
        </PaddingBox>
      )}
    </List>
  ),
});
