import { expect, fn, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { ActionButton } from './ActionButton.tsx';

const meta = preview.meta({
  title: '原子/ActionButton',
  component: ActionButton,
  args: {
    children: '保存修改',
    variant: 'secondary',
    size: 'md',
    onClick: fn(),
  },
});

export const AllVariants = meta.story({
  render: (args) => (
    <div className="flex flex-wrap items-center gap-[10px] p-[20px]">
      <ActionButton {...args} variant="primary">
        主要操作
      </ActionButton>
      <ActionButton {...args} variant="secondary">
        次要操作
      </ActionButton>
      <ActionButton {...args} variant="danger">
        删除
      </ActionButton>
      <ActionButton {...args} variant="ghost">
        幽灵按钮
      </ActionButton>
      <ActionButton {...args} variant="secondary" size="sm">
        小号
      </ActionButton>
      <ActionButton {...args} variant="primary" disabled>
        禁用态
      </ActionButton>
    </div>
  ),
  play: async ({ canvas, args }) => {
    const primary = canvas.getByRole('button', { name: '主要操作' });
    await expect(primary).toBeVisible();
    await userEvent.click(primary);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
    await expect(canvas.getByRole('button', { name: '禁用态' })).toBeDisabled();
  },
});
