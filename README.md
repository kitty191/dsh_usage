# DSH Usage

> DeepSeek Harness 设置页里的 Token 用量面板：累计数字、12 个月活动热力图、用量洞察。

数据来自本机会话日志，在本机完成统计，不联网、不上传；面板只展示聚合结果。

## 功能

- **多时间窗口切换**：今日 / 近 7 天 / 近 30 天 / 全部历史一键切换指标卡、构成、活跃时段与洞察
- **5 张指标卡**：区间/累计 Token 与单日峰值采用 `M` / `B`（及 `K`）紧凑展示（悬停查看精确个位），另含最长单轮（附发生日期）、最长连续、当前连续
- **Token 构成、缓存命中率与参考费用**：展示缓存读取、缓存写入、未缓存输入、推理思考、常规输出占比条、总缓存命中率，以及按公开单价估算的参考花费与缓存节省金额
- **12 个月交互热力图**：每天 / 每周 / 累计总量三种视图，带星期刻度与视口防越界悬停提示框；**点击任意一天**可在下方展开当日详情卡片（构成、模型、项目、轮次与参考费用）
- **24 小时活跃时段分布**：按系统本机时区统计 00:00–23:00 的 Token 活跃柱图与峰值时段
- **多维洞察列表**：工作区/项目消耗、主对话 vs 子 Agent 消耗占比、常用 Agent 预设、推理强度分布、多模型占比条、会话/轮次/步数、常用工具排行
- **原生体验与导出**：通过 `settings.section.icon` 注册专属导航图标，中英双语自适应（侧栏「用量」/ `Usage`），支持页脚扫描异常提醒与一键导出 CSV / JSON
- **增量扫描与写入容错**：按 `(path, size, mtimeMs)` 缓存单会话摘要，活跃会话写入中遇到未完成尾帧自动保留已完整解码的前缀帧

## 安装

### 通过 DSH 插件管理器（推荐）

左侧边栏 → 插件 → 安装，填入：

```text
github:kitty191/dsh_usage
```

安装并启用组合包后，重启 Harness（`Ctrl/Cmd + Shift + R`）。

### 手动安装

```bash
cd "$DSH_PROFILE_DIR"
pnpm add github:kitty191/dsh_usage
```

然后把 `"@kitty191/dsh-usage"` 追加到同目录 `package.json` 的 `dsh.profile.bundles` 数组，重启 Harness。

> 包名使用 `@kitty191/dsh-usage`，避免与 npm 上同名的 `dsh-usage` 冲突。`DSH_PROFILE_DIR` 是当前 profile 的绝对路径，DSH Desktop 通常是
> `~/Library/Application Support/dsh-desktop/harness/profiles/desktop`。

### 本地开发安装

```bash
cd "$DSH_PROFILE_DIR"
pnpm add file:/absolute/path/to/dsh_usage
```

注意：profile 使用 `nodeLinker: hoisted` 时，`file:` 依赖会被复制进 `node_modules`。
改完代码后需要重新 `pnpm add`，或改用 `link:` 依赖做实时迭代。

## 使用

打开 **设置 → Usage**。

- 热力图列 = 周，行 = 周一…周日；悬停格子看日期与完整 token 数。
- 月份标在包含每月 1 日的那一列；开头残缺月份的标签若会重叠，只省略该旧标签，保留后续月份。
- 每天 / 每周 / 累计总量切换聚合方式。
- 底部「刷新」强制重新扫描，通常约 200ms。

## 数据口径（重要）

**这是本地日志口径，不是平台账单口径。**

- 统计来源：`$DSH_HOME/sessions` 下仍然存在的会话日志。
- 不包含：已删除会话、标题生成、联网搜索请求、失败重试、被压缩移除的早期消息。
- 实测差异（2026-10-23）：官方 9/24–10/23 为 `340,998,476`，本地同窗口为 `268,453,338`，差约 21%。当天的差距约 2.6%。
- 结论：累计 Token 用于观察趋势，**不要当作账单数字**。

## 刷新机制

| 层 | 行为 |
|---|---|
| 文件增量缓存 | 按 `(path, size, mtimeMs)` 缓存单会话按天摘要，未变动的历史日志不再重复解压 |
| 宿主快照缓存 | 60 秒。窗口内重复请求直接返回快照 |
| 客户端 | 进入页面时请求一次，不轮询；热力图网格通过 `useMemo` 隔离悬停重渲染 |
| 手动刷新 | 请求带 `?refresh=1`，跳过 60 秒快照并仅增量扫描有变动的日志文件 |

## 开发

要求 Node.js 22+，无运行时依赖、无构建步骤。

```bash
node --test          # 55 个测试
node --test --test-name-pattern=heatLevel
```

### 目录

```text
lib/
  index.js     宿主入口：两条只读路由
  scan.mjs     读取会话日志（多帧 zstd）
  stats.mjs    纯函数聚合
  service.mjs  60 秒缓存 + 并发去重
  client.js    浏览器半区（手写 bundle，无 JSX）
docs/
  modules/     每个源文件一份说明
  heatmap-color.md  颜色规格
  ARCHITECTURE.md   架构与数据流
  DEV_NOTES.md      踩坑与经验
test/          55 个测试，5 个测试文件
```

### 修改客户端后的生效方式

客户端 bundle 是纯脚本，不需要构建：

1. 把 `lib/client.js` 复制到 profile 的 `node_modules/@kitty191/dsh-usage/lib/client.js`
2. 刷新窗口（`Cmd/Ctrl + R`）

宿主代码（`lib/index.js` 等）改动需要重启 Harness。

## 文档

- [模块文档索引](docs/modules/README.md)
- [热力图颜色规格](docs/heatmap-color.md)
- [架构与数据流](docs/ARCHITECTURE.md)
- [开发笔记](docs/DEV_NOTES.md)

## 致谢

本项目的部分代码修复、测试与文档由 OpenAI Codex 协助完成。

## License

MIT，见 [LICENSE](LICENSE)。
