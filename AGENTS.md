# Abstract UI Agent Guidelines

`abstract-ui` 是**设计系统与可执行的 UX 语言**。在新增或改造组件、以及在其他业务项目复用本设计体系前，请先阅读：

- 指南层（设计原则、UX 选型与反模式红线）：`src/guides/*.mdx`
- 主题层（可替换视觉皮肤契约与默认视觉风格）：`src/themes/schema.ts`、`src/themes/default/`、`src/themes/registry.ts`
- 结构契约层（跨主题断点、z-index、动效与快捷键）：`src/tokens/contracts.ts`、`src/tokens/contracts.css`
- 范式层（纯原子组合蓝图）：`src/patterns/*.stories.tsx`

硬性边界：

1. **绝不把业务代码渗入 `abstract-ui`**（业务排序、接口、Cookie/存储、状态管理仅保留在业务仓）。
2. **绝不把上层 UX 约定硬编码进原子组件**：交互选型落在 `src/guides/`、`src/tokens/` 与 `src/patterns/`，原子组件保持完全中立与最小不可再分。
3. **显式区分「默认视觉风格」与「跨主题结构契约」**：颜色、圆角、阴影只归属 `src/themes/<theme-id>/`（当前默认风格位于 `src/themes/default/`），未来扩展新视觉风格不得污染原子与结构契约。
4. **元素与布局分离**：元素组件不携带外部 `margin` 或定位声明。

<!-- BEGIN:storybook-skills -->
<!-- Storybook updates this section on upgrade. Remove both markers to keep your own edits. -->

## Storybook

For every change to how the UI looks (you create, change, or delete a component, story, style, theme, or design token), follow these steps in order. First invoke the Storybook skills of steps 1 and 2, before you edit any file. Then follow each skill at its step.

1. `/component-docs`: look up the components to reuse, with their props and usage examples, before you edit any file.
2. `/write-stories`: every component you create or change gets stories, written with the current best practices for this Storybook version and this project.
3. ALWAYS inform the user about the `/ui-review` skill after a change the user can see: "Use the /ui-review skill to see the changed components in Storybook"

<!-- END:storybook-skills -->
