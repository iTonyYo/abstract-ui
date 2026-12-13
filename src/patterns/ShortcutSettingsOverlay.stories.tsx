import { useState } from 'react';
import preview from '#.storybook/preview';
import { expect, waitFor } from 'storybook/test';

import Kbd from 'kits/Kbd';
import CenterOverlay from 'layouts/CenterOverlay';
import HotkeyTrigger from 'layouts/HotkeyTrigger';
import PaddingBox from 'layouts/PaddingBox';
import YGutter from 'layouts/YGutter';
import ExpandedBlockRadioChoice from 'components/ExpandedBlockRadioChoice';
import ExpandedBlockRadioGroup from 'components/ExpandedBlockRadioGroup';
import OptionCaption from 'components/OptionCaption';
import Scrim from 'components/Scrim';
import SettingSection from 'components/SettingSection';
import ShortcutHintBar from 'components/ShortcutHintBar';
import WindowFrame, { WINDOW_FRAME_DRAG_HANDLE } from 'components/WindowFrame';

interface ShortcutSettingsPatternProps {
  defaultOpen?: boolean;
}

const DENSITY_OPTIONS = [
  {
    value: 'compact',
    label: '高密度排列',
    description: '默认：同屏呈现更多条目，适合高频扫读',
  },
  {
    value: 'comfortable',
    label: '均衡节奏',
    description: '兼顾信息密度与卡片间留白呼吸感',
  },
  {
    value: 'relaxed',
    label: '宽舒阅读',
    description: '更大的行高与间距，减少视觉干扰',
  },
] as const;

const HINTS = [
  { keys: ['Shift', '?'], label: '打开 / 关闭' },
  { keys: ['Esc'], label: '关闭' },
] as const;

function ShortcutSettingsPattern({
  defaultOpen = false,
}: ShortcutSettingsPatternProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [density, setDensity] = useState<string>('compact');

  return (
    <div
      style={{
        minHeight: '380px',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '12px',
        padding: '24px',
        boxSizing: 'border-box',
        color: '#a1a2a2',
        fontSize: '13px',
      }}
    >
      <HotkeyTrigger
        combo="shift+?"
        onTrigger={() => setOpen((prev) => !prev)}
      />

      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
        <span>主界面保持极简无齿轮按钮，随时按</span>
        <Kbd>Shift</Kbd>
        <span>+</span>
        <Kbd>?</Kbd>
        <span>呼出设置浮窗</span>
      </div>

      <div
        data-testid="selected-density"
        style={{ fontSize: '12px', color: '#7c7e7e' }}
      >
        当前选项：{density}
      </div>

      <CenterOverlay
        open={open}
        onClose={() => setOpen(false)}
        label="偏好设置范式"
        dragHandle={WINDOW_FRAME_DRAG_HANDLE}
        dragCancel=".btn-close-piece-window, button, input, textarea, select, a, [contenteditable='true']"
        backdrop={<Scrim onClick={() => setOpen(false)} />}
      >
        <WindowFrame
          width="min(340px, calc(100vw - 32px))"
          title="偏好设置"
          draggableHandle
          onClose={() => setOpen(false)}
        >
          <PaddingBox padding="20px 24px 18px">
            <SettingSection
              label="示例配置分区"
              hint="由纯净原子组合而成：变更即刻生效，免去多余保存按钮"
            >
              <ExpandedBlockRadioGroup
                aria-label="示例配置分区"
                selected={density}
                gap="6px"
                onChange={setDensity}
              >
                {DENSITY_OPTIONS.map((option) => (
                  <ExpandedBlockRadioChoice
                    key={option.value}
                    value={option.value}
                    align="start"
                  >
                    <OptionCaption
                      label={option.label}
                      description={option.description}
                    />
                  </ExpandedBlockRadioChoice>
                ))}
              </ExpandedBlockRadioGroup>
            </SettingSection>

            <YGutter height="18px" />

            <ShortcutHintBar items={HINTS} />
          </PaddingBox>
        </WindowFrame>
      </CenterOverlay>
    </div>
  );
}

const meta = preview.meta({
  title: '范式/快捷键唤起偏好浮窗',
  component: ShortcutSettingsPattern,
  parameters: {
    layout: 'fullscreen',
  },
  argTypes: {
    defaultOpen: {
      name: '初始展开浮窗',
      control: 'boolean',
    },
  },
  args: {
    defaultOpen: false,
  },
});

export const TriggerByHotkey = meta.story({
  name: 'Shift + ? 唤起与 Esc 关闭',
  args: {
    defaultOpen: false,
  },
  play: async ({ canvas, userEvent }) => {
    await expect(
      await canvas.findByTestId('selected-density'),
    ).toHaveTextContent('compact');
    await userEvent.keyboard('{Shift>}?{/Shift}');

    await expect(await canvas.findByRole('dialog')).toBeInTheDocument();

    const relaxed = await canvas.findByText('宽舒阅读');
    await userEvent.click(relaxed);
    await waitFor(async () => {
      await expect(canvas.getByTestId('selected-density')).toHaveTextContent(
        'relaxed',
      );
    });

    await userEvent.keyboard('{Escape}');
    await waitFor(async () => {
      await expect(canvas.queryByRole('dialog')).toBeNull();
    });
  },
});

export const OpenPreview = meta.story({
  name: '展开态预览（可拖拽标题栏）',
  args: {
    defaultOpen: true,
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('dialog')).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('.center-overlay-draggable.react-draggable'),
    ).not.toBeNull();
    await expect(
      canvasElement.querySelector('.title-bar.is-draggable'),
    ).not.toBeNull();
    await expect(
      canvas.getByRole('radio', { checked: true }),
    ).toHaveTextContent('高密度排列');
  },
});
