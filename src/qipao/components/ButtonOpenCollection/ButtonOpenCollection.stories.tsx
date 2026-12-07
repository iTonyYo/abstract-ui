import preview from '#.storybook/preview';

import ButtonOpenCollection from './ButtonOpenCollection';

const meta = preview.meta({
  title: '气泡/组件/切换清单的按钮',
  component: ButtonOpenCollection,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <ButtonOpenCollection
      className="default"
      onClick={() => {
        console.log(123);
      }}
      onContextMenu={() => {
        console.log('右键');
      }}
      showNotifer
      showLogo
    >
      上次打开的清单
    </ButtonOpenCollection>
  ),
});

export const NoUpdate = meta.story({
  name: '没有更新',
  render: () => (
    <ButtonOpenCollection
      className="default"
      onClick={() => {
        console.log(123);
      }}
      onContextMenu={() => {
        console.log('右键');
      }}
      showLogo
    >
      上次打开的清单
    </ButtonOpenCollection>
  ),
});

export const NoLogo = meta.story({
  name: '没有标志',
  render: () => (
    <ButtonOpenCollection
      className="default"
      onClick={() => {
        console.log(123);
      }}
      onContextMenu={() => {
        console.log('右键');
      }}
    >
      上次打开的清单
    </ButtonOpenCollection>
  ),
});
