import { expect, fn, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { GlassIconButton } from './GlassIconButton.tsx';

function PlusIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const meta = preview.meta({
  title: '原子/GlassIconButton',
  component: GlassIconButton,
  args: {
    'aria-label': '新建',
    onClick: fn(),
  },
});

export const SurfacesAndStates = meta.story({
  render: (args) => (
    <div className="flex items-center gap-[12px] p-[20px]">
      <GlassIconButton {...args} surface="frosted" aria-label="毛玻璃按钮">
        <PlusIcon />
      </GlassIconButton>
      <GlassIconButton {...args} surface="frosted" active aria-label="激活态">
        <PlusIcon />
      </GlassIconButton>
      <GlassIconButton {...args} surface="bare" aria-label="裸态按钮">
        <PlusIcon />
      </GlassIconButton>
      <GlassIconButton
        {...args}
        surface="frosted"
        size="sm"
        aria-label="小号按钮"
      >
        <PlusIcon />
      </GlassIconButton>
    </div>
  ),
  play: async ({ canvas, args }) => {
    const activeBtn = canvas.getByRole('button', { name: '激活态' });
    await expect(activeBtn).toHaveAttribute('data-active', 'true');
    await expect(activeBtn).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(activeBtn);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
  },
});
