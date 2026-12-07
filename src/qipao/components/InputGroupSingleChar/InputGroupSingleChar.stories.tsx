import preview from '#.storybook/preview';

import InputGroupSingleChar from './InputGroupSingleChar';

const meta = preview.meta({
  title: '组件/单字符输入组',
  component: InputGroupSingleChar,
});

export const Default = meta.story({
  name: '默认',
  render: () => (
    <InputGroupSingleChar
      charCount={10}
      width={520}
      gap={8}
      then={({ value, actions: { reset } }) => {
        console.log(value);

        setTimeout(() => {
          reset();
        }, 3000);
      }}
    />
  ),
});
