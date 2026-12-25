# collab-wasm (自研 CRDT WASM 核心)

零外部 crate 的 Rust 核心，编译为 `wasm32-unknown-unknown`，实现 ADR 0006 的 GPCR v1
RGA 文本 CRDT 热点函数。TS 参考实现在 `packages/kernel/src/collab/core/`，两者输出必须逐字节相等。

## 构建

```bash
bash scripts/build-collab-wasm.sh
# 或
bun run build:collab-wasm
```

- 需要 `rustc`/`cargo` 与 `wasm32-unknown-unknown` target；**不联网**、不装 npm 依赖、不使用
  wasm-bindgen/wasm-pack/wasm-opt。
- `Cargo.lock` 纳入版本库；`profile.release` 固定 `opt-level="z"`、`lto=true`、`panic="abort"`、
  `codegen-units=1`、`strip=true`，链接参数 `--no-entry`。
- 产物：`packages/kernel/src/collab/wasm/collab_core.wasm` + 同名 `.sha256` 校验文件。
- 输出确定性：不使用 HashMap 影响字节序（`BTreeMap`/显式排序）；TS/Rust 共享 GPCR 规范。

## 手写 ABI（v1，无 bindgen）

导出：

| export | 说明 |
|---|---|
| `memory` | 线性内存 |
| `abi_version() -> i32` | 1 |
| `gpcr_format_version() -> i32` | 1 |
| `alloc(len) -> ptr` / `dealloc(ptr,len)` | JS 写入输入缓冲区 |
| `out_ptr() -> ptr` / `out_len() -> len` | 最近一次成功调用的输出（JS 需立即复制） |
| `last_error_code() -> i32` | 最近一次失败的结构化错误码 |
| `op_create_state() -> i32` | 空 state envelope |
| `op_apply_update(sPtr,sLen,uPtr,uLen) -> i32` | 合并 delta/state/checkpoint，返回新 state envelope |
| `op_project_text(sPtr,sLen) -> i32` | 投影文本（UTF-8 bytes，不带信封） |
| `op_state_vector(sPtr,sLen) -> i32` | state-vector envelope |
| `op_encode_delta_since(sPtr,sLen,svPtr,svLen) -> i32` | 差量 delta envelope |
| `op_encode_state(sPtr,sLen) -> i32` | 规范化 state envelope |
| `op_compact(sPtr,sLen) -> i32` | GC checkpoint envelope |
| `op_local_edits(sPtr,sLen,actor,ePtr,eLen) -> i32` | 批量本地 splice；输入 edits 为 `count(u32le) + [index(u32le), deleteCount(u32le), byteLen(u32le), utf8]`；输出为 `[stateLen(u32le)][stateEnvelope][deltaEnvelope]` |

返回 `0` 成功；`1` BAD_INPUT、`2` UPDATE_TOO_LARGE/LIMIT、`3` UNKNOWN/INTERNAL。
所有整数为小端；varint 为规范无符号 LEB128 u32（拒绝 overlong）。

## 数据模型要点

- 文本按 Unicode 标量值（Rust `char` / JS code point）索引；run 为连续时钟区间的文本块。
- RGA 集成：插入到 origin 字符之后，跳过首 ID 更大的现有 run（ID 全序 `(actor, clock)`）。
- 去重：按 actor 维护 seen 区间；state-vector 是连续 frontier（`clock = 1..N`），乱序缺口
  不会推进 frontier，避免丢失更早的 delta。
- 未满足因果的插入/删除缓冲为 pending；pending insert 不推进 state-vector，origin 到达后解析。
- 规范化：合并相邻同 actor/连续时钟/同删除态且 origin 连续的 run，使 state 字节与集成历史无关。
- 规范化 state 中 deleted run 文本统一为 1-byte/cp 占位（删除文本永不投影），使 canonical state
  与原始删除内容/GC 历史无关。
- Checkpoint（kind 4）：保留全部 run 的时钟区间与 origin（离线分支 origin 仍可解析），deleted run
  采用紧凑零文本编码（`byteLen=0` + `len` varint，仅 `flags=1` 合法）；合并相邻兼容 run。
- 删除并集：state 合并对已 seen 时钟也落 tombstone；`encodeDeltaSince`/`localEdits` delta 携带全部
  tombstone/pending 删除区间；`finalize` 会修剪与现有 run 交叠的陈旧 pendingDeletes。
