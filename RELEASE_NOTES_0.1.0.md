# Netcatty 厂商 AI 助手插件 0.1.0

第一个版本：把六家网络厂商的官方网页 AI 助手接成 Netcatty 终端主机。

## 功能

- 六家厂商：华为 WeiKnow、H3C 知了、锐捷 AZAI、Cisco、Juniper、Aruba。
- 终端式聊天：打开主机后直接输入问题，回答由厂商官方 AI 返回。
- 命令：`/help`、`/status`、`/login`、`/vendor <key>`、`/clear`、`/exit`。
- 导入器：一次生成六个厂商 AI 主机，分组默认 `厂商 AI`。
- 登录一次长期复用；默认优先复用 `~/.aiterminal/assistant_profiles` 里已有的登录态。
- 终端标题显示 `厂商 AI / <厂商名>`。
- 浏览器自动检测：修复 Netcatty 插件运行时最小环境导致找不到 Edge/Chrome 的问题。
- 供 Netcatty AI 使用：厂商 AI 是普通终端主机，内置 AI 可以用 `vault_hosts_list` + `terminal_execute` / `terminal_start` 调用。

## 实测

- 华为 WeiKnow：成功返回官方回答（S5735-L 查看接口收发光功率）。
- 锐捷 AZAI：当前站点在未有效登录时可能超时；登录后重试，站点改版时需更新选择器。
- Edge/Chrome 自动检测在 Netcatty 插件运行时下已修复。

## 安装

需要 `NETCATTY_PLUGIN_DEV=1`。导入 `com.linyin.vendor-ai-0.1.0.ncpkg`，启用插件，然后在 Vault 的 Import 里选择“厂商 AI 助手”生成主机。

## 限制

- 插件平台不能给内置 AI 注册新的专用工具；本插件通过“终端主机”复用现有终端工具。
- 厂商网页是浏览器自动化，单次 30–180 秒；建议 AI 用 `terminal_start` + `terminal_poll`。
- 站点改版会导致选择器失效，需要更新 `src/vendor/specs.cjs`。
