import { useState } from 'react';
import { expect, fn } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { HeadingLevelBadge, HeadingLevelMenu } from './HeadingLevelBadge.tsx';
import './editor.css';

const meta = preview.meta({
  component: HeadingLevelBadge,
  args: {
    level: 1,
    menuOpen: false,
    onToggleMenu: fn(),
  },
});

export const H1Badge = meta.story({
  render: (args) => {
    const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
    return (
      <div className="qe-root" style={{ padding: 24, background: '#1e1f21', minHeight: 160 }}>
        <HeadingLevelBadge
          {...args}
          menuOpen={Boolean(anchor)}
          onToggleMenu={(el) => {
            setAnchor((cur) => (cur ? null : el));
            args.onToggleMenu(el);
          }}
        />
        {anchor && (
          <HeadingLevelMenu
            anchorEl={anchor}
            currentLevel={args.level}
            onSelect={() => setAnchor(null)}
            onDismiss={() => setAnchor(null)}
          />
        )}
      </div>
    );
  },
  play: async ({ canvas, args }) => {
    const btn = canvas.getByRole('button');
    await expect(btn).toBeVisible();
    await expect(args.onToggleMenu).not.toHaveBeenCalled();
  },
});
