import preview from '#.storybook/preview';

import InputSingleChar from './InputSingleChar';

const meta = preview.meta({
  title: '组件/单字符输入框',
  component: InputSingleChar,
});

export const SingleCharInput = meta.story({
  name: '单字符输入框',
  render: () => <InputSingleChar tabIndex={0} />,
});
