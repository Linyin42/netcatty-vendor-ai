# Netcatty 厂商 AI 0.4.2

让**普通终端、SSH、串口 COM 会话**里的 Catty Agent 也能调用厂商官方 AI。

## 0.4.2 新增

- 登录改为**手动流程**：后台只打开可见 Edge/Chrome 登录页，不再自动提交保存的账号密码；用户手动完成登录后点「刷新状态」。`/login` 约 15 秒确认窗口启动后返回，登录窗口保持 10 分钟。

- 后端插件把 `vendor_assistant_ask` / `list` / `poll` 注册为**全局插件 AI 工具**（无 viewId）。
- 新增宿主补丁命令：

  ```text
  厂商 AI: 让全局 Catty 调用厂商 AI
  ```

  - 把全局插件工具同步到 `globalThis.__netcattyVendorTools`；
  - 让 `globalAgentRuntime` 把厂商工具加入所有 Catty 工具集；
  - 在 Catty 系统提示词里加入：厂商型号/命令/告警/版本问题优先用 `vendor_assistant_ask`；只读串口/console 不要用 `terminal_execute` 写命令，改用 `terminal_poll` 读现有输出，并让用户输入厂商 AI 给出的命令。
- 补丁会备份原渲染文件到 `%APPDATA%\netcatty\vendor-ai-patch\backup-<时间戳>\`。
- 保留 0.3.0 的「厂商 AI」页面、登录/状态命令和本机 HTTP 后台。

## 为什么需要补丁

Netcatty 1.2.x 原生只把插件 AI 工具放进插件页面的 Catty 侧边栏；串口/SSH 会话的 Catty 看不到。插件页面本身又需要浏览器运行时，而厂商浏览器自动化需要 Node 运行时，所以仍是两个插件。

## 真实设备

串口 COM5 连锐捷交换机后，在 Catty 侧边栏问：

```text
查看当前交换机是什么型号
```

Catty 会优先调用 `vendor_assistant_ask`，而不是尝试在只读串口里执行 `show version`。

## 安装

两个资产都要装：

```text
com.linyin.vendor-ai-0.4.2.ncpkg
com.linyin.vendor-ai-backend-0.4.2.ncpkg
```

装完后运行一次宿主补丁命令，重启 Netcatty。

## 实测

- `getPluginAiSidebarState()` 中有 3 个全局工具；
- 补丁后 `globalThis.__netcattyVendorTools` 包含 3 个工具；
- `vendor_assistant_ask` + `poll` 问华为 S5735-L 光功率成功返回官方回答。

## 限制

- 补丁需要管理员权限和一次重启；Netcatty 升级后需重新运行。
- 串口会话对 AI 是只读的，不能执行 `terminal_execute`；这正是需要厂商 AI 工具的原因。
- 锐捷 AZAI 登录态失效或站点改版时可能超时。
- 「厂商 AI」页面在 1.2.1 部分构建里可能空白；全局 Catty 和工具不受影响。




