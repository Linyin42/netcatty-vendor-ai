# Netcatty 厂商 AI 插件

在 **Netcatty 的 Catty Agent 侧边栏** 里直接问厂商官方 AI：

```text
Netcatty Catty Agent ──插件 AI 工具──> 厂商 AI 前端插件 ──本机 HTTP──> 厂商 AI 后台驱动 ──无头 Edge──> 华为 WeiKnow / H3C 知了 / 锐捷 AZAI ...
```

- 不打开终端，不创建主机；
- 工具出现在 Catty 侧边栏，AI 直接调用；
- 浏览器默认无头运行，登录态复用 `~/.aiterminal/assistant_profiles`。

> 版本 `0.3.0` · GPL-3.0-or-later · 浏览器驱动与站点选择器改编自 Netcatty 的 GPL-3.0 vendor-assistant 实现。

## 两个插件包

Netcatty 1.2.x 一个插件只能选一个运行时：页面需要浏览器运行时，浏览器自动化需要 Node 运行时。因此拆成两个插件：

| 插件 | 包 | 作用 |
|---|---|---|
| 厂商 AI | `com.linyin.vendor-ai-0.3.0.ncpkg` | 贡献「厂商 AI」页面、注册 Catty AI 工具 |
| 厂商 AI 后台驱动 | `com.linyin.vendor-ai-backend-0.3.0.ncpkg` | Node 运行时，启动 `127.0.0.1:48765` 并驱动厂商浏览器 |

**两个都要安装并启用。**

## 安装

在 Netcatty → **Settings → Plugins → Install from GitHub** 安装 `Linyin42/netcatty-vendor-ai`，或从 Release 下载两个 `.ncpkg` 分别导入。

需要以 `NETCATTY_PLUGIN_DEV=1` 启动 Netcatty（第三方插件需要开发者模式）。

## 使用

1. 打开侧边栏里的 **「厂商 AI」** 页面；
2. 点右上角的 **AI 助手按钮**，或运行命令：

```text
厂商 AI: 打开 Catty 助手
```

3. 在 Catty 侧边栏里直接问，例如：

```text
用 vendor_assistant_ask 问华为 S5735-L 怎么查看接口收发光功率
```

侧边栏会显示「3 tools」，并带三个示例提示词。

> Netcatty 1.2.1 的部分构建里，插件页面本身可能显示空白（host-drawn 视图问题）。这不影响 Catty 侧边栏和 AI 工具；用右上角 AI 按钮或上面的命令打开侧边栏即可。

## Catty 工具

### `vendor_assistant_list`

无参数。返回六家厂商、登录态和浏览器路径。

### `vendor_assistant_ask`

```json
{
  "vendor": "huawei",
  "question": "S5735-L 怎么查看接口收发光功率",
  "model": "S5735-L"
}
```

厂商查询通常要 30–120 秒。Netcatty 的插件工具单次调用有 45 秒上限，所以：

- 能赶上就返回 `{ status: "ok", answer: "..." }`；
- 赶不上就返回 `{ status: "running", jobId: "..." }`；
- AI 会立即调用 `vendor_assistant_poll` 继续等，直到 `ok` / `error`。

### `vendor_assistant_poll`

```json
{ "jobId": "v_xxx" }
```

最多等约 30 秒；AI 会按工具描述自动重复调用。无需用户手动轮询。

## 命令

| 命令 | 说明 |
|---|---|
| `厂商 AI: 打开 Catty 助手` | 在当前「厂商 AI」页打开侧边栏 |
| `厂商 AI: 登录厂商助手` | 选择厂商，弹出可见浏览器完成登录 |
| `厂商 AI: 查看厂商登录状态` | 查看六家厂商登录态 |

后台驱动插件的设置：

- **浏览器配置目录**：留空复用 `~/.aiterminal/assistant_profiles`；
- **浏览器路径**：Edge/Chrome 可执行文件，留空自动检测。

## 后台 API（本机）

后台驱动只监听 `127.0.0.1:48765`，并要求请求头：

```text
x-vendor-ai-token: linyin-vendor-ai-2026
```

接口：

- `GET /health`
- `GET /vendors`
- `POST /ask` `{ vendor, question, model?, timeoutMs? }`
- `GET /job/:id?waitMs=30000`
- `POST /login` `{ vendor }`

## 实测

- 通过插件 AI 工具调用：`vendor_assistant_list` 正常返回华为/锐捷已登录；
- `vendor_assistant_ask` 华为 S5735-L 光功率：首次调用约 30 秒返回 `running`，`poll` 后返回官方回答；
- Catty 侧边栏能识别「3 tools」并自动调用 `vendor_assistant_ask` / `vendor_assistant_poll`。

## 限制

- 锐捷 AZAI 在登录态失效或站点改版时可能超时；失败会返回 `error`，不阻塞 AI。
- 厂商网页改版会导致选择器失效，需要更新 `src/vendor/specs.cjs`。
- 插件页面在 Netcatty 1.2.1 部分构建里可能空白；侧边栏和工具不受影响。
- 浏览器自动化单次 30–120 秒；工具采用 running/poll 两段式适配 Netcatty 的 45 秒工具上限。

## 构建

```powershell
cd D:\github_ku\netcatty-vendor-ai
node build.mjs
node ..\Netcatty\packages\plugin-cli\dist\cli.js pack .package-frontend --out .\com.linyin.vendor-ai-0.3.0.ncpkg
node ..\Netcatty\packages\plugin-cli\dist\cli.js pack .package-backend --out .\com.linyin.vendor-ai-backend-0.3.0.ncpkg
```

`build.mjs` 生成：

- `dist/frontend.js`：浏览器运行时，页面 + Catty 工具；
- `dist/backend.js`：Node 运行时，厂商浏览器驱动 + 本机 HTTP。

## 许可与来源

GPL-3.0-or-later。

`src/vendor/cdp.cjs`、`driver.cjs`、`specs.cjs` 改编自 Netcatty 的 GPL-3.0
`electron/bridges/aiBridge/vendorAssistant/`。厂商站点选择器以各厂商公开页面为准，
商标归各厂商所有。
