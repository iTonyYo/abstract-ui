# Abstract UI

实现 2 大类组件：布局组件、元素组件。

## 组件设计原则

- 禁止元素（是什么）的实现包含布局（怎么摆放）的声明
- ECMA 规范下的原生 API 优先
- 单一职责
- 最少功能
- 组合优先
- 主题化

## 运行时环境

- **Bun**：`>= 1.4.5`（一等运行时与默认包管理器）
- **Node.js**：`>= 26.14.0`（支持原生 ESM 消费与工具链兼容）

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

构建 Storybook 静态展示站点至 `storybook-static/`：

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
