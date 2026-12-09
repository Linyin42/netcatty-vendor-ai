# Netcatty 厂商 AI 插件

在 **Netcatty 的 Catty Agent 侧边栏** 里直接问厂商官方 AI——普通终端、SSH、串口 COM 会话都可用：

```text
Catty Agent（串口/SSH/终端侧边栏）──插件 AI 工具──> 厂商 AI 后台驱动 ──无头 Edge──> 华为 WeiKnow / H3C 知了 / 锐捷 AZAI ...
```

- 不打开终端，不创建主机；
- 工具直接出现在 Catty 侧边栏；
- 串口/console 会话是只读的，Catty 不能 `terminal_execute` 写命令，正好用厂商 AI 工具查型号、命令和报错；
- 浏览器默认无头运行，登录态复用 `~/.aiterminal/assistant_profiles`。

> 版本 `0.5.1` · GPL-3.0-or-later · 浏览器驱动与站点选择器改编自 Netcatty 的 GPL-3.0 vendor-assistant 实现。

## 两个插件包

Netcatty 1.2.x 一个插件只能选一个运行时：页面需要浏览器运行时，浏览器自动化需要 Node 运行时。因此拆成两个插件：

| 插件 | 包 | 作用 |
|---|---|---|
| 厂商 AI | `com.linyin.vendor-ai-0.5.1.ncpkg` | 贡献「厂商 AI」页面、视图工具、命令 |
| 厂商 AI 后台驱动 | `com.linyin.vendor-ai-backend-0.5.1.ncpkg` | Node 运行时，启动 `127.0.0.1:48765`，注册全局 Catty 工具 |

**两个都要安装并启用。**

## 让全局 Catty 调用厂商 AI

Netcatty 1.2.x 原生只把插件工具放进**插件页面的侧边栏**；普通串口/SSH 会话的 Catty 看不到。插件通过一个小的宿主编译补丁解决：

1. 运行命令：

```text
厂商 AI: 让全局 Catty 调用厂商 AI
```

2. 确认 UAC（修改 Netcatty 渲染资源需要管理员权限）；
3. 完全退出并重新打开 Netcatty；
4. 重连串口/SSH 会话，打开 Catty 侧边栏，直接问。

补丁做三件事：

- 把全局插件工具同步到 `globalThis.__netcattyVendorTools`；
- 让 `globalAgentRuntime` 把厂商工具加入**所有** Catty 工具集；
- 在 Catty 系统提示词里加一条：华为/华三/锐捷/Cisco/Juniper/Aruba 的型号、命令、告警、版本问题，优先调用 `vendor_assistant_ask`；只读串口/console 会话不要用 `terminal_execute` 写命令，改用 `terminal_poll` 读现有输出，并让用户输入厂商 AI 给出的命令。

补丁会备份原文件到：

```text
%APPDATA%\netcatty\vendor-ai-patch\backup-<时间戳>\
```

Netcatty 升级后补丁会失效，再运行一次上面的命令即可。

## 安装

Release 里有两个资产：

```text
com.linyin.vendor-ai-0.5.1.ncpkg
com.linyin.vendor-ai-backend-0.5.1.ncpkg
```

分别导入 Netcatty，或在 Settings → Plugins 里安装。需要 `NETCATTY_PLUGIN_DEV=1`。

## 真实设备用法

串口 COM5 连上锐捷交换机后，Catty 侧边栏里问：

```text
查看当前交换机是什么型号
```

或者直接问厂商命令：

```text
用 vendor_assistant_ask 问锐捷 RG-S5750 怎么查看版本和光功率
```

0.5.1 的 Catty 对串口/console 会话会使用插件全局工具 **`console_execute`** 下发命令并读回屏幕，不依赖 Netcatty 原生 `terminal_execute`（后者对串口会话可能只读）。厂商型号/命令/报错/版本问题仍会先调 `vendor_assistant_ask`。

实测：在串口 COM5 的 Catty 里说「用 console_execute 执行 show version」，插件向锐捷 S2928G-E 下发命令并返回：

```text
System description      : Ruijie Full Gigabit Security & Intelligence Access Switch (S2928G-E)
System software version : RGOS 10.4(2b12) Release(154722)
System serial number    : G1G304J002013
```

## 各厂商状态（0.5.1 实测）

| 厂商 | 类型 | 状态 | 说明 |
|---|---|---|---|
| 华为 WeiKnow | 官方 AI | ✅ 可用 | 已登录；命令/光功率回答正常 |
| H3C 知了 | 官方 AI | 🔐 需登录 | 页面可打开；登录后可问 |
| 锐捷 AI闪电侠 (AZAI) | 官方 AI | ✅ 可用 | `ocs.ruijie.com.cn/chat/#/ai`，游客也能提问 |
| Cisco Search | 官方文档搜索 | ✅ 可用 | `search.cisco.com` 是搜索结果页，不是对话式 AI |
| Extreme EXOS | 官方文档搜索 | ✅ 可用 | `ExtrSearch` 的 Coveo 结果，实测 X870 光模块/端口查询 |
| NVIDIA Spectrum | 官方文档搜索 | ✅ 可用 | `docs.nvidia.com` 搜索，实测 SN5600 光模块查询 |
| Nokia SR Linux | 官方文档搜索 | ✅ 可用 | SR Linux 26.10 文档搜索，实测 show interface transceiver |
| Fortinet FortiSwitch | 官方文档搜索 | ✅ 可用 | `docs.fortinet.com` 语义搜索，实测 diagnose hardware deviceinfo |
| Allied Telesis | 官方文档搜索 | ✅ 可用 | 新加坡站 `?keywords=` 搜索，实测 AT-SP10T / 接口指南 |
| Juniper Ask AI | 官方 AI | ❌ 不可用 | HPE 文档站可打开，但站内 Ask AI 有 hCaptcha，自动提交被拦 |
| Aruba Ask AI | 官方 AI | ❌ 不可用 | HPE 文档站可打开，但站内 Ask AI 有 hCaptcha，自动提交被拦 |
| Arista EOS | 官方文档 | ❌ 不可用 | 官网 CAPTCHA；`docs.arista.com` 需 Arista 员工登录 |
| Dell PowerSwitch | 官方文档 | ❌ 不可用 | 搜索页/API 被 Akamai 403 拦截（代理+正常 UA 仍拦截） |
| ZTE ZXR10 | 官方文档 | ❌ 不可用 | 文档库需登录 ZTE Support 账号 |
| Maipu MyPower | 官方文档 | ❌ 不可用 | 官网仅产品/新闻搜索，文档库没有 CLI 手册 |
| Fiberhome | 官方文档 | ❌ 不可用 | 官网没有公开文档搜索入口 |

不可用厂商在页面里显示“不可用”，登录按钮禁用，`vendor_assistant_ask` 会立即返回原因，不再等待超时。Fortinet/Allied 在 0.5.1 通过正常桌面 UA 修复；如果所在网络仍拦截厂商站点，可在后台设置里填 **浏览器代理**（如 `http://127.0.0.1:7897`）。

## Catty 工具

### `vendor_assistant_list`

返回全部厂商、类型（官方 AI / 官方文档搜索）、登录态和不可用原因。

### `vendor_assistant_ask`

```json
{
  "vendor": "ruijie",
  "question": "RG-S5750 怎么查看版本和光功率",
  "model": "RG-S5750"
}
```

厂商查询通常 30–120 秒。Netcatty 单次工具调用上限 45 秒，所以：

- 赶上就返回 `{ status: "ok", answer: "..." }`；
- 赶不上返回 `{ status: "running", jobId: "..." }`；
- Catty 会自动继续调用 `vendor_assistant_poll`，直到 `ok` / `error`。

### `vendor_assistant_poll`

```json
{ "jobId": "v_xxx" }
```

最多等约 30 秒；Catty 按工具描述自动重复调用。

### `console_execute`

```json
{
  "sessionId": "b6d9ef65-...",
  "command": "show version",
  "waitMs": 1500
}
```

向打开的串口/console（COM）或终端会话发送一条命令，等待 `waitMs`，返回可见屏幕输出。`sessionId` 可省略；如果当前只有一个串口会话，插件会自动选中它。遇到 `--More--` 分页时再调用一次，`command` 传空格；需要退回上级视图时传 `exit`。

## 登录（手动流程）

登录是**手动流程**。0.4.4 起修复了登录窗口被 `windowsHide` 隐藏的问题：会真正弹出可见的 Edge/Chrome 窗口并置前。`windowsHide` 只在无头查询时使用；登录时会先清理同厂商配置目录的残留浏览器进程，避免配置目录被占用。

1. 点「厂商 AI」页面里的「登录」，或运行 `厂商 AI: 登录厂商助手`；
2. 后台打开一个**可见的 Edge/Chrome 窗口**，停在厂商登录页；
3. 用户自己完成账号/SSO/验证码登录；
4. 回到「厂商 AI」页面点「刷新状态」。

后台不会自动提交保存的账号密码；`/login` 只负责打开浏览器，最多等约 15 秒确认窗口已启动就返回。登录窗口会保持打开，用户在 10 分钟内完成即可。登录态保存在 `~/.aiterminal/assistant_profiles`，之后查询直接复用。

## 命令

| 命令 | 说明 |
|---|---|
| `厂商 AI: 让全局 Catty 调用厂商 AI` | 应用/检查宿主补丁（管理员权限） |
| `厂商 AI: 打开 Catty 助手` | 在「厂商 AI」页打开侧边栏 |
| `厂商 AI: 登录厂商助手` | 选择厂商，打开可见浏览器，用户手动登录 |
| `厂商 AI: 查看厂商登录状态` | 查看各厂商登录态 |

后台驱动插件设置：

- **浏览器配置目录**：留空复用 `~/.aiterminal/assistant_profiles`；
- **浏览器路径**：Edge/Chrome 可执行文件，留空自动检测；
- **浏览器代理**：可选 HTTP/SOCKS 代理，用于访问被网络拦截的厂商站点；
- **自定义厂商 JSON**：可增删官方文档搜索厂商（`key`、`name`、`searchUrl`、`answer`、`aliases`、`unavailable`）。

## 后台 API（本机）

后台驱动只监听 `127.0.0.1:48765`，请求头：

```text
x-vendor-ai-token: linyin-vendor-ai-2026
```

接口：`/health`、`/vendors`、`/ask`、`/job/:id`、`/login`。

## 实测

- 后端全局工具注册成功：`vendor_assistant_ask` / `vendor_assistant_list` / `vendor_assistant_poll` / `console_execute`；
- `vendor_assistant_ask` 的厂商枚举包含 16 家；
- 华为 S5735-L 光功率：官方 AI 正常回答；
- 锐捷 S5750 光功率：约 23 秒返回官方答案；
- Cisco Catalyst 9300：约 14 秒返回官方文档结果；
- Extreme X870：约 19 秒返回 Coveo 文档结果；
- NVIDIA Spectrum SN5600：约 60 秒返回 `docs.nvidia.com` 结果；
- Nokia SR Linux：约 5 秒返回文档搜索结果；
- Fortinet FortiSwitch：约 5 秒返回 `docs.fortinet.com` 结果；
- Allied Telesis：约 23 秒返回官方文档结果；
- 不可用厂商（Arista/Dell/Juniper/Aruba/ZTE 等）：立即返回原因，不再超时。

## 限制

- 宿主补丁需要管理员权限和一次重启；Netcatty 升级后需重新运行。
- 厂商网页改版会导致选择器失效，需要更新 `src/vendor/specs.cjs` 或后台的自定义厂商 JSON。
- Dell 搜索页/API 被 Akamai 403；Arista 有 CAPTCHA；Juniper/Aruba 的 HPE Ask AI 有 hCaptcha；这些暂无法自动查询。
- 「厂商 AI」插件页面在 Netcatty 1.2.1 部分构建里可能空白；全局 Catty 和工具不受影响。

## 构建

```powershell
cd D:\github_ku\netcatty-vendor-ai
node build.mjs
node ..\Netcatty\packages\plugin-cli\dist\cli.js pack .package-frontend --out .\com.linyin.vendor-ai-0.5.1.ncpkg
node ..\Netcatty\packages\plugin-cli\dist\cli.js pack .package-backend --out .\com.linyin.vendor-ai-backend-0.5.1.ncpkg
```

## 许可与来源

GPL-3.0-or-later。

`src/vendor/cdp.cjs`、`driver.cjs`、`specs.cjs` 改编自 Netcatty 的 GPL-3.0
`electron/bridges/aiBridge/vendorAssistant/`。厂商站点选择器以各厂商公开页面为准，
商标归各厂商所有。









