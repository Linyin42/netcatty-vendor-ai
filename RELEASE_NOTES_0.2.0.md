# Netcatty 厂商 AI MCP 工具 0.2.0

把厂商官方 AI 助手改成**后台 MCP 工具**，不再需要终端主机。

## 变更

- 新增独立 MCP stdio server：`dist/vendor-ai-mcp.cjs`。
- 工具：
  - `vendor_assistant_list`：六家厂商 + 登录态 + 浏览器路径；
  - `vendor_assistant_ask`：`vendor + question + model? + timeoutMs?`，后台无头浏览器问厂商 AI，返回官方回答。
- 新增命令 `厂商 AI: 把 MCP 工具加入 DSH / apiAI`：
  - 自动备份并写入两处 DSH 配置（存在就写）：
    `~/.dsh/profiles/desktop/cordis.patch.yml`（DSH NEXT 桌面版 / apiAI）和
    `~/.dsh/cordis.patch.yml`（DSH 命令行默认 profile）；
  - 写入 `mcp-vendor-ai` 客户端块；
  - 重启 DSH / 新会话后 apiAI 看到 `mcp__vendor_ai__vendor_assistant_ask`。
- 新增命令 `厂商 AI: 从 DSH / apiAI 移除 MCP 工具`。
- 保留登录/状态命令；登录态优先复用 `~/.aiterminal/assistant_profiles`。
- 移除 0.1.0 的终端主机 Provider/Importer；不需要打开终端，也不创建主机。
- 修复 Netcatty/DSH 最小环境下找不到 Edge/Chrome、找不到用户 profile 的问题。

## 实测

- 独立 MCP server：`tools/list` 正常；`vendor_assistant_list` 正常。
- 华为 WeiKnow：`vendor_assistant_ask` 成功返回 S5735-L 查看接口收发光功率的官方回答。
- 锐捷 AZAI：当前站点在未有效登录时可能超时；登录后重试，站点改版需更新选择器。

## 使用

1. 安装插件（需要 `NETCATTY_PLUGIN_DEV=1`）。
2. 命令面板运行 `厂商 AI: 登录厂商助手`，登录需要的厂商。
3. 命令面板运行 `厂商 AI: 把 MCP 工具加入 DSH / apiAI`。
4. 重启 DSH 或新开会话。
5. 让 apiAI 查命令，例如：

```text
用 vendor_assistant_ask 问华为 S5735-L 怎么查看接口收发光功率。
```

## 限制

- MCP 客户端工具超时要 ≥ 300 秒（DSH 配置已写 300000）。
- 厂商站点改版会导致 `selector` 失败，需要更新 `src/vendor/specs.cjs`。
- 厂商 AI 是浏览器自动化，单次 30–180 秒。
