# `<IdenticalGrid />`

> 等距、等比例缩放网格。包括 `<IdenticalGrid />`、`<IGItem />` 两个组件。

## 目录

- [`<IdenticalGrid />` 属性](#identicalgrid--属性)
- [示例](#示例)

## `<IdenticalGrid />` 属性

| 属性            | 必须 | 描述         | 类型           |
| --------------- | ---- | ------------ | -------------- |
| style           |      | 内嵌样式     | Object         |
| className       |      | 样式类       | String         |
| children        |      | 子元素       | Array / Object |
| **width**       | ✓    | 网格区域宽度 | Number         |
| **columnCount** | ✓    | 列数         | Number         |
| **gap**         | ✓    | 网格间隙     | Number         |

## 示例

```jsx
import IdenticalGrid from 'layouts/IdenticalGrid';
import IGItem from 'layouts/IGItem';

const DATA = Array.from({ length: 20 }, (_, idx) => idx + 1);

function Demo() {
  return (
    <IdenticalGrid gap={13.5} columnCount={6} width={600}>
      {DATA.map((num) => (
        <IGItem
          key={`_${num}`}
          className="thumbnail"
          style={{ border: '1px solid #000' }}
        >
          <p>{num}</p>
        </IGItem>
      ))}
    </IdenticalGrid>
  );
}

export default Demo;
```
