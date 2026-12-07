import preview from '#.storybook/preview';
import times from 'lodash-es/times.js';

import IGItem from 'layouts/IGItem';

import IdenticalGrid from './IdenticalGrid';

import './demo.css';

const meta = preview.meta({
  title: '布局/等距、等比例缩放',
  component: IdenticalGrid,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <IdenticalGrid gap={16} columnCount={6} width={380}>
      {times(16, (index) => (
        <IGItem key={`${index}-`} className="inputting">
          <div
            style={{ width: '100%', height: '100%', backgroundColor: 'orange' }}
          />
        </IGItem>
      ))}
    </IdenticalGrid>
  ),
});

export const NumberGroup = meta.story({
  name: '示例：一组数字',
  render: () => (
    <IdenticalGrid
      gap={7}
      columnCount={10}
      width={300}
      className="demo-numbers-group"
    >
      {times(10, (index) => (
        <IGItem key={`${index}-`}>{index}</IGItem>
      ))}
    </IdenticalGrid>
  ),
});
