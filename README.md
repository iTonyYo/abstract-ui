# Abstract UI

**设计系统（Design System）与可执行的 UX 语言**。

`abstract-ui` 不只是 UI 组件套件，它用最合适的载体统一沉淀**设计原则、明确的 UI/UX 选型、可执行设计令牌、不可再分的纯净原子组件，以及可交互的组合范式**——既可直接被业务项目复用，也是人与 AI 协作时的单一事实来源。

线上展示与交互文档：**[ui.qipao.world](https://ui.qipao.world/storybook/)**

---

## 四层体系架构

不同性质的规则落在最适合它的载体里，避免纯文本规范漂移，也避免把交互偏好硬编码进原子组件：

| 层级                                      | 目录                                                 | 承载内容                                                                                                                                        | Storybook 分类               |
| :---------------------------------------- | :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------- |
| **1. 指南层（Guidelines）**               | `src/guides/*.mdx`                                   | 设计哲学、UX 选型决策（Why / When）与反模式红线                                                                                                 | `指南/*`                     |
| **2. 令牌与主题层（Contracts & Themes）** | `src/tokens/` + `src/themes/`                        | 显式分隔**跨主题结构契约**（断点、z-index、动效、快捷键）与**可替换视觉主题**（当前内置默认风格 `src/themes/default/`，未来可扩展其他视觉风格） | `令牌/*`                     |
| **3. 纯净原子层（Atoms）**                | `src/kits/`、`src/layouts/`、`src/qipao/components/` | 不可再分的基础件、布局容器与纯元素组件（零业务假设）                                                                                            | `组件/*`、`布局/*`、`气泡/*` |
| **4. 范式层（Patterns）**                 | `src/patterns/*.stories.tsx`                         | 用纯原子拼装的高频 UX 交互蓝图（带实时可试手感与 `play` 断言）                                                                                  | `范式/*`                     |

### 核心 UX 选型文档索引

- [设计哲学与原子边界](./src/guides/01-DesignPhilosophy.mdx)：四层分工、六条设计原则与反模式红线
- [响应式与瀑布流几何](./src/guides/02-ResponsiveGeometry.mdx)：手机 / 小平板 / 大平板 / 桌面 4 档分级、侧边栏 `1024px` 抽屉停靠切换、瀑布流零闪烁与滚动条边界约束
- [交互克制与快捷键体系](./src/guides/03-InteractionAndShortcuts.mdx)：「藏低频入口」原则、`Shift + ?` 偏好浮窗 / `Esc` 关闭约定、中英文输入法兼容与三类浮层分工
- [视觉材质、层级与动效](./src/guides/04-VisualSurfaceAndMotion.mdx)：默认视觉主题边界（`src/themes/default/`）、跨主题 z-index 分层契约、动效曲线与无障碍底线
- [信号经济与视觉静默](./src/guides/05-QuietInformationDensity.mdx)：单一信号编码（省略冗余零值）、零幽灵占宽原地显隐、非冗余标识节奏与辅助提示贴底收口

---

## 组件设计原则与红线

- **禁止元素（是什么）的实现包含布局（怎么摆放）的声明**
- **ECMA 与 Web 原生 API 优先**
- **单一职责与不可再分颗粒度**（存在正交变化轴即拆分，如 `PieceWindow = DraggableBox + WindowFrame`）
- **最少功能**
- **组合优先**
- **主题边界清晰、业务彻底解耦**（当前暗色材质仅为默认视觉风格 `src/themes/default/`，与跨主题结构契约 `src/tokens/contracts.ts` 严格分离；业务排序、接口、存储、状态管理只留在业务仓；UX 约定沉淀于指南/契约/范式，绝不硬编码进原子组件）

---

## 运行时环境

- **Bun**：`>= 1.5.0`（一等运行时与默认包管理器）
- **Node.js**：`>= 26.14.0`（支持原生 ESM 消费与工具链兼容）

---

## 参与开发

#### 熟悉工作方式

[`abstract-ui`][abstract-ui] 的工作方式主要涉及 [CDD](https://blog.hichroma.com/component-driven-development-ce1109d56c8e)、[TDD](https://zh.wikipedia.org/zh-cn/%E6%B5%8B%E8%AF%95%E9%A9%B1%E5%8A%A8%E5%BC%80%E5%8F%91)、[Gitflow](https://github.com/nvie/gitflow)。

#### 安装依赖

[`abstract-ui`][abstract-ui] 以 [`Bun`][bun] 作为一等运行时与包管理器，执行以下命令安装依赖：

```shell
bun install
```

#### 开发模式

启动 Storybook 开发预览服务（默认端口 `9009`）：

```shell
bun run dev
# 或
bun start
```

#### 构建

构建 Storybook 静态展示站点并预压缩至 `dist/storybook/`：

```shell
bun run build
```

#### 预览

> 预览前必需先构建。

使用 Bun 内置静态服务在 `8080` 端口预览构建产物（可通过 `PORT` 环境变量覆盖端口）：

```shell
bun run serve
```

#### Podman 容器化部署

仓库内置单文件多目标 [Containerfile](./Containerfile)（默认 `runtime` 独立多阶段构建，另含 `prebuilt` 预构建极速目标）与 [compose.yaml](./compose.yaml)（默认非 root 只读文件系统运行，启动时将预压缩 `.br`/`.gz` 静态资产全量常驻内存并提供 `/healthz` 探针与 ETag 304）：

```shell
# 推荐：本地极速构建 + 预压缩 + rsync 同步至 woz 并通过 Podman 启动（耗时仅数秒）
bun run deploy:woz

# 独立环境：直接多阶段构建并后台启动（默认监听 127.0.0.1:8080）
podman compose up -d --build

# 如需指定端口或对外网网卡监听
HOST_BIND=0.0.0.0 PORT=8080 podman compose up -d --build

# 停止并清理容器
podman compose down

# 可选：启动容器化 Storybook 开发预览（端口 9009）
podman compose --profile dev up storybook-dev
```

#### 测试、类型检查、代码检查与格式化

```shell
bun test
bun run typecheck
bun run lint
bun run format
```

#### 重置工程

```shell
bun run remount
```

> 包括：删除构建产物、缓存、测试报告、`node_modules` 并重新执行 `bun install`。

[abstract-ui]: https://github.com/iTonyYo/abstract-ui
[bun]: https://bun.sh/docs
