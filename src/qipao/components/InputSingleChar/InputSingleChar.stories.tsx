import preview from '#.storybook/preview';

import InputSingleChar from './InputSingleChar';

const meta = preview.meta({
  title: '组件/单字符输入框',
  component: InputSingleChar,
});

export const SingleCharInput = meta.story({
  name: '单字符输入框',
  render: () => (
    <div style={{ width: '52px', height: '52px' }}>
      <InputSingleChar tabIndex={0} />
    </div>
  ),
});
