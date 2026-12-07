# Netcatty 厂商 AI 0.3.0

把厂商官方 AI 接进 **Netcatty 的 Catty Agent 侧边栏**，不再需要 DSH/MCP 配置。

## 结构

Netcatty 1.2.x 一个插件只能选一个运行时，所以拆成两个包：

- `com.linyin.vendor-ai`（浏览器运行时）：贡献「厂商 AI」页面，注册三个 Catty 工具；
- `com.linyin.vendor-ai.backend`（Node 运行时）：启动 `127.0.0.1:48765`，驱动无头 Edge 问厂商 AI。

两个都要安装并启用。

## 新增

- Catty 工具：
  - `vendor_assistant_list`
  - `vendor_assistant_ask`（30 秒内没答完返回 running + jobId）
  - `vendor_assistant_poll`（AI 自动继续等）
- 「厂商 AI」页面 + 右上角 Catty 侧边栏，带三个示例提示词。
- 命令：打开 Catty 助手、登录厂商助手、查看登录状态。
- 后台驱动：本机 HTTP、任务队列、登录态复用 `~/.aiterminal/assistant_profiles`。
- 移除 0.2.0 的 DSH `cordis.patch.yml` 写入；不再需要外部 MCP 客户端配置。

## 实测

- `vendor_assistant_list` 返回华为/锐捷已登录；
- `vendor_assistant_ask` 华为 S5735-L 光功率：约 30 秒返回 running，poll 后拿到官方回答；
- Catty 侧边栏显示「3 tools」，能自动调用 ask/poll。

## 安装

Release 里有两个资产：

```text
com.linyin.vendor-ai-0.3.0.ncpkg
com.linyin.vendor-ai-backend-0.3.0.ncpkg
```

分别导入 Netcatty，或在 Settings → Plugins 里安装。需要 `NETCATTY_PLUGIN_DEV=1`。

## 使用

1. 打开「厂商 AI」页面；
2. 点右上角 AI 按钮，或运行 `厂商 AI: 打开 Catty 助手`；
3. 直接问，例如：

```text
用 vendor_assistant_ask 问华为 S5735-L 怎么查看接口收发光功率
```

## 限制

- 插件页面在 Netcatty 1.2.1 部分构建里可能空白（host-drawn 视图问题）；Catty 侧边栏和工具不受影响。
- 锐捷 AZAI 登录态失效或站点改版时可能超时。
- 厂商网页改版需要更新选择器。
