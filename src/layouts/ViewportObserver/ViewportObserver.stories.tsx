import preview from '#.storybook/preview';
import { expect } from 'storybook/test';

import ViewportObserver from './ViewportObserver';

const meta = preview.meta({
  title: '布局/视口监听',
  component: ViewportObserver,
  argTypes: {
    children: {
      control: false,
    },
  },
  args: {
    children: () => null,
  },
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <ViewportObserver>
      {({ width, tier }) => (
        <div
          className="viewport-observer-demo"
          data-tier={tier}
          style={{
            padding: '16px 20px',
            borderRadius: '10px',
            background: '#2C2C2E',
            color: '#F5F5F7',
            fontSize: '14px',
            lineHeight: 1.6,
          }}
        >
          <div>当前视口宽度：{width}px</div>
          <div>响应档位：{tier}</div>
        </div>
      )}
    </ViewportObserver>
  ),
  play: async ({ canvasElement }) => {
    const demo = canvasElement.querySelector<HTMLElement>(
      '.viewport-observer-demo',
    );
    await expect(demo).not.toBeNull();
    await expect(demo?.dataset.tier).toMatch(
      /^(mobile|tablet-sm|tablet-lg|desktop)$/,
    );
  },
});
