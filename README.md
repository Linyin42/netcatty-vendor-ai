# Netcatty 厂商官方 AI 助手插件

在 Netcatty 里把华为、H3C、锐捷、Cisco、Juniper、Aruba 的**官方网页 AI 助手**接成普通终端主机：

- 打开主机就是一个 `vendor-ai>` 聊天终端；
- 输入问题回车，插件用系统 Edge/Chrome 打开厂商官网、提交问题、等回答；
- 回答原样写回终端，标题显示 `厂商 AI / <厂商名>`；
- 登录一次长期复用，默认优先复用 `~/.aiterminal/assistant_profiles` 里已有的 NetOpsTerminal 登录态。

> 版本 `0.1.0` · GPL-3.0-or-later · 浏览器驱动与站点选择器改编自 Netcatty 自带的 vendor-assistant 实现。

## 安装

### 从 GitHub 安装

Netcatty → **Settings → Plugins → Install from GitHub**：

```text
Linyin42/netcatty-vendor-ai
```

或者下载 Release 里的 `.ncpkg`，用 **Import** 导入。

> 需要以 `NETCATTY_PLUGIN_DEV=1` 启动 Netcatty，因为插件使用 Node 高级运行时和本机浏览器。

## 导入厂商 AI 主机

1. 打开 **Vault（主机库）→ Import**。
2. 选择 **Vendor AI assistants / 厂商 AI 助手** 导入器。
3. 选择任意一个文件作为导入令牌（插件不读取内容）。
4. 预览会生成六个主机，分组默认为 `厂商 AI`：
   - 厂商 AI: Huawei WeiKnow
   - 厂商 AI: Ruijie AZAI
   - 厂商 AI: H3C Zhiliao
   - 厂商 AI: Juniper Ask AI
   - 厂商 AI: Aruba Ask AI
   - 厂商 AI: Cisco Search
5. 确认导入。

也可以手动新建主机，在 **Plugin connection** 选择 `厂商官方 AI 助手`，配置：

```json
{"vendor":"huawei"}
```

可用 vendor：`huawei`、`h3c`、`ruijie`、`cisco`、`juniper`、`aruba`。

## 使用

打开某个厂商 AI 主机后，终端会显示：

```text
============================================================
厂商官方 AI 助手：Huawei WeiKnow (huawei)
直接输入问题，回车发送。回答来自厂商官方站点，不是大模型记忆。
命令：/help 帮助  /status 登录态  /login 打开登录窗口  /vendor <key> 切换厂商
============================================================
[huawei] vendor-ai>
```

直接输入问题，例如：

```text
S5735-L 怎么查看接口收发光功率？
```

插件会显示“正在查询...”，通常 30–60 秒后返回厂商官方回答。

| 命令 | 作用 |
|---|---|
| `/help` | 显示帮助 |
| `/status` | 查看六家厂商登录态和浏览器 |
| `/login` | 打开可见浏览器，登录当前厂商（最多 10 分钟） |
| `/vendor <key>` | 切换当前会话的厂商 |
| `/clear` | 清屏 |
| `/exit` | 关闭会话 |

## 厂商登录

- 命令面板：`厂商 AI: 登录厂商助手`，选择厂商后完成浏览器登录。
- 终端里输入 `/login`，适合需要较长时间登录（SSO、验证码）的场景。
- 登录态保存在浏览器 profile 目录，长期复用。
- 默认优先使用 `~/.aiterminal/assistant_profiles/<vendor>`，可以直接复用 NetOpsTerminal 已经登录过的厂商。

## 让 Netcatty AI 使用它

插件把厂商 AI 做成**普通终端主机**，所以 Netcatty 自带的 AI 可以用已有的终端工具调用它：

1. 先按上面的方法导入“厂商 AI”主机。
2. 在 Netcatty AI 里直接说：

   ```text
   用「厂商 AI: 华为 WeiKnow」这个主机查一下 S5735-L 怎么查看接口收发光功率。
   ```

3. AI 会通过 `vault_hosts_list` 找到该主机，用 `terminal_execute` / `terminal_start` 打开并发送问题，再从终端读取厂商回答。

> Netcatty 的插件平台目前不支持给内置 AI 注册新的专用工具（`vendor_assistant_ask` 是宿主自带能力，1.2.1 没有）。本插件用“终端主机”的方式复用现有的 `terminal_execute` 工具，所以不需要改宿主。

## 设置

| 设置 | 默认 | 说明 |
|---|---|---|
| 厂商回答超时（毫秒） | `180000` | 单次等待厂商回答的时长，15–600 秒 |
| 导入分组 | `厂商 AI` | 导入主机的分组 |
| 浏览器配置目录 | 空 | 留空则优先复用 `~/.aiterminal/assistant_profiles` |
| 浏览器路径 | 空 | 留空自动检测 Edge/Chrome |

## 已知限制

- 厂商网页改版会导致选择器失效；插件会返回 `selector` 状态，需要更新 `src/vendor/specs.cjs`。
- 当前实测：
  - **华为 WeiKnow** 可用，已成功返回官方回答；
  - **锐捷 AZAI** 当前站点在无有效登录态时可能超时（`timeout`），登录后再试；选择器可能需要随站点更新。
- 厂商 AI 是浏览器自动化，单次 30–180 秒；Netcatty AI 调用时建议用 `terminal_start` + `terminal_poll`，避免一次命令等待过久。
- Juniper / Aruba / Cisco 站点可能需要登录或验证码，失败时会给出对应状态。
- 插件运行在 Node 高级运行时，会启动系统 Edge/Chrome；只安装可信插件。

## 构建

```powershell
cd D:\github_ku\netcatty-vendor-ai
node build.mjs
node D:\github_ku\Netcatty\packages\plugin-cli\dist\cli.js pack .package --out .\com.linyin.vendor-ai-0.1.0.ncpkg
```

## 许可与来源

GPL-3.0-or-later。

浏览器驱动 `src/vendor/cdp.cjs`、`driver.cjs`、`specs.cjs` 改编自 Netcatty 的 GPL-3.0
`electron/bridges/aiBridge/vendorAssistant/`。厂商站点选择器以各厂商公开页面为准，
商标归各厂商所有。
