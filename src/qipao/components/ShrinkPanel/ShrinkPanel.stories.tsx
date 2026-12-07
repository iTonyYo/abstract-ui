import preview from '#.storybook/preview';

import ShrinkPanel from './ShrinkPanel';

const meta = preview.meta({
  title: '组件/收缩面板',
  component: ShrinkPanel,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <ShrinkPanel radius="6px" padding="15px" bgColor="#2D2F2F">
      <div
        style={{ width: '100px', height: '100px', backgroundColor: 'orange' }}
      />
    </ShrinkPanel>
  ),
});
