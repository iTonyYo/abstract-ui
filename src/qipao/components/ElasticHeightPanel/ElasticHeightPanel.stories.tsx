import preview from '#.storybook/preview';

import Circle from 'kits/Circle';

import ElasticHeightPanel from './ElasticHeightPanel';
import './Demo.css';

const meta = preview.meta({
  title: '组件/弹性高度面板',
  component: ElasticHeightPanel,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <ElasticHeightPanel
      size="244px 500px"
      className="scroll-panel-corner-radius-6 left st-mgn"
    >
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
      <Circle size="100px" style={{ background: '#000' }} />
    </ElasticHeightPanel>
  ),
});
