# Netcatty 厂商 AI MCP 工具

让 apiAI（DSH / Codex / Claude / 任何 MCP 客户端）在**后台**直接向厂商官方 AI 助手提问：

```text
apiAI ──MCP stdio──> vendor-ai-mcp.cjs ──无头 Edge/Chrome──> 华为 WeiKnow / H3C 知了 / 锐捷 AZAI ...
```

- 不打开 Netcatty 终端，不创建主机；
- AI 直接传 `vendor`、`question`（可带 `model`），拿回厂商官方回答；
- 浏览器默认无头运行，登录态复用 `~/.aiterminal/assistant_profiles`；
- 单次首次查询约 30–180 秒，之后由厂商站点响应速度决定。

> 版本 `0.2.0` · GPL-3.0-or-later · 浏览器驱动与站点选择器改编自 Netcatty 的 GPL-3.0 vendor-assistant 实现。

## 安装

Netcatty → **Settings → Plugins → Install from GitHub**：

```text
Linyin42/netcatty-vendor-ai
```

或下载 Release 里的 `.ncpkg` 导入。需要以 `NETCATTY_PLUGIN_DEV=1` 启动 Netcatty。

## 接入 DSH / apiAI（一条命令）

在 Netcatty 命令面板运行：

```text
厂商 AI: 把 MCP 工具加入 DSH / apiAI
```

插件会：

1. 找到 DSH 的两处配置（存在就都写）：
   - `~/.dsh/profiles/desktop/cordis.patch.yml`：DSH NEXT 桌面版 / apiAI；
   - `~/.dsh/cordis.patch.yml`：DSH 命令行默认 profile；
2. 逐个备份原文件；
3. 写入/更新 `mcp-vendor-ai` 客户端块：

```yaml
- insert:
    - id: mcp-vendor-ai
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: vendor_ai
        transport: stdio
        command: '<node.exe>'
        args:
          - '<插件目录>\dist\vendor-ai-mcp.cjs'
        cwd: '<插件目录>\dist'
        toolCallTimeoutMs: 300000
        failOnStartupError: true
```

4. 提示重启 DSH 或新开一个会话。桌面版和命令行哪个在用，就重启哪个。

重启后，apiAI 会看到：

```text
mcp__vendor_ai__vendor_assistant_list
mcp__vendor_ai__vendor_assistant_ask
```

需要撤销时运行 `厂商 AI: 从 DSH / apiAI 移除 MCP 工具`。

## 工具

### `vendor_assistant_list`

无参数。返回六家厂商、登录态和浏览器路径。先调用它确认 vendor key。

### `vendor_assistant_ask`

```json
{
  "vendor": "huawei",
  "question": "S5735-L 怎么查看接口收发光功率",
  "model": "S5735-L",
  "timeoutMs": 180000
}
```

参数：

| 参数 | 必填 | 说明 |
|---|---|---|
| `vendor` | 是 | `huawei` / `h3c` / `ruijie` / `cisco` / `juniper` / `aruba` |
| `question` | 是 | 问题；最好带型号、版本、现象 |
| `model` | 否 | 设备型号；如果问题里没有会自动前缀“设备型号：…” |
| `timeoutMs` | 否 | 单次超时，15–600 秒，默认 180 秒 |

返回：`【厂商名】官方回答：...`；失败时返回 `isError: true` 和状态说明（`need_login` / `captcha` / `timeout` / `selector` 等）。

## 登录

在 Netcatty 命令面板运行：

```text
厂商 AI: 登录厂商助手
```

选择厂商，在弹出的可见浏览器里完成登录。登录态长期复用。

插件默认优先使用 `~/.aiterminal/assistant_profiles/<vendor>`，可以直接复用你 NetOpsTerminal 已登录过的华为/锐捷。

## 手动配置其他 MCP 客户端

如果不用 DSH，任何支持 stdio MCP 的客户端都可以直接运行：

```text
<node.exe> "<插件目录>\dist\vendor-ai-mcp.cjs"
```

标准 MCP 配置示例：

```json
{
  "mcpServers": {
    "vendor_ai": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\Users\\<you>\\AppData\\Roaming\\netcatty\\plugins\\packages\\com.linyin.vendor-ai\\0.2.0\\package\\dist\\vendor-ai-mcp.cjs"],
      "env": {
        "VENDOR_AI_TIMEOUT_MS": "180000"
      }
    }
  }
}
```

可选环境变量：

| 变量 | 说明 |
|---|---|
| `VENDOR_AI_TIMEOUT_MS` | 默认单次超时 |
| `VENDOR_AI_PROFILE_ROOT` | 浏览器 profile 根目录 |
| `VENDOR_AI_BROWSER_PATH` | 指定 Edge/Chrome 路径 |

## 实测

- **华为 WeiKnow**：成功返回 S5735-L 查看接口收发光功率的官方回答。
- **锐捷 AZAI**：当前站点在未有效登录时可能超时；登录后重试，站点改版时需要更新选择器。
- **H3C / Juniper / Aruba / Cisco**：需要对应登录/验证码；失败会返回状态，不阻塞 AI。

## 已知限制

- 厂商网页改版会导致选择器失效；插件会返回 `selector` 状态，需要更新 `src/vendor/specs.cjs`。
- 厂商 AI 是浏览器自动化，单次 30–180 秒；MCP 客户端工具超时要 ≥ 300 秒。
- 0.1.0 的“终端主机”方案已被 0.2.0 取代；如果之前导入过“厂商 AI”主机，可以删除。
- 插件会启动系统 Edge/Chrome；只安装可信插件。

## 构建

```powershell
cd D:\github_ku\netcatty-vendor-ai
node build.mjs
node D:\github_ku\Netcatty\packages\plugin-cli\dist\cli.js pack .package --out .\com.linyin.vendor-ai-0.2.0.ncpkg
```

`build.mjs` 会生成两个文件：

- `dist/index.js`：Netcatty 插件（登录/状态/DSH 安装命令）；
- `dist/vendor-ai-mcp.cjs`：独立 MCP stdio server（apiAI 直接运行）。

## 许可与来源

GPL-3.0-or-later。

`src/vendor/cdp.cjs`、`driver.cjs`、`specs.cjs` 改编自 Netcatty 的 GPL-3.0
`electron/bridges/aiBridge/vendorAssistant/`。厂商站点选择器以各厂商公开页面为准，
商标归各厂商所有。
