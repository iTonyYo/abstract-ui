import { useState } from 'react';
import { expect, fn } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { MarkdownEditor } from './MarkdownEditor.tsx';
import './editor.css';

const SAMPLE_MD = `# 我是谁？

*hello* **我怎么知道** 唉...

~下划线~、~~删除线~~、==高亮重点== 与 **~==嵌套组合==~**

> ddsdd fff

- [ ] 待办事项一
- [x] 已完成事项

参阅 [[协同架构设计|CRDT 方案]][^1] 与 #project plan#

| 维度 | 状态 |
| :--- | ---: |
| Bear 2 语法 | 100% |

\`\`\`ts
const synced = true; // 实时协同
\`\`\`

[^1]: 脚注示例内容`;

const meta = preview.meta({
  component: MarkdownEditor,
  args: {
    value: SAMPLE_MD,
    mode: 'live',
    readOnly: false,
    onChange: fn(),
  },
});

export const Bear2DarkLive = meta.story({
  render: (args) => {
    const [val, setVal] = useState(args.value);
    return (
      <div style={{ background: '#1e1f21', minHeight: 540, padding: '16px 36px' }}>
        <MarkdownEditor
          {...args}
          value={val}
          onChange={(next) => {
            setVal(next);
            args.onChange(next);
          }}
        />
      </div>
    );
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText('我是谁？')).toBeVisible();
    await expect(canvas.getByText('高亮重点')).toBeVisible();
  },
});

export const LightSourceMode = meta.story({
  args: {
    mode: 'source',
    colorScheme: 'light',
  },
  render: (args) => {
    const [val, setVal] = useState(args.value);
    return (
      <div style={{ background: '#fcfcfa', minHeight: 420, padding: 24 }}>
        <MarkdownEditor
          {...args}
          value={val}
          onChange={(next) => {
            setVal(next);
            args.onChange(next);
          }}
        />
      </div>
    );
  },
});
