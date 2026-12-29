import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { Spinner } from './Spinner.tsx';

const meta = preview.meta({
  title: '原子/Spinner',
  component: Spinner,
  args: {
    size: 'sm',
  },
});

export const Sizes = meta.story({
  render: () => (
    <div className="flex items-center gap-[16px] p-[20px] text-aui-ink">
      <Spinner size="xs" aria-label="极小加载中" />
      <Spinner size="sm" aria-label="默认加载中" />
      <Spinner size="md" aria-label="中等加载中" />
      <span className="inline-flex items-center gap-[6px] text-[12px] text-aui-accent">
        <Spinner size="sm" aria-label="加密同步中" />
        加密同步中…
      </span>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole('status', { name: '默认加载中' }),
    ).toBeVisible();
  },
});
