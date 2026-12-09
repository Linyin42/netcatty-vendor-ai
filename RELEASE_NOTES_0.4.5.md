# Netcatty 厂商 AI 0.4.5

## 0.4.5 修复 / 变更

- **锐捷**：AZAI 旧入口 `/fw/` 已改版，切换到新的 **OCS 智能客服 AI闪电侠**：
  - `https://ocs.ruijie.com.cn/chat/#/ai`
  - 游客也能提问；答案从 `.content .markdown-body` 提取，不再把“思考过程”当成答案。
  - 实测 S5750 光功率：约 13 秒返回官方答案。
- **Cisco**：`search.cisco.com` 是客户端渲染的搜索结果页，不是对话 AI。增加通用搜索结果 settle 逻辑，等待 `#srp-container` 文本稳定后返回；实测 Catalyst 9300 查询约 10 秒返回官方文档结果。
- **Juniper / Aruba**：官方 Ask AI 页面已下线/被拦截：
  - Juniper `ask-ai.html` → 404；HPE Juniper 文档搜索 → CloudFront 403；
  - Aruba/HPE `ask-ai/` → 404/403。
  - 现在标记为“不可用”，状态里显示原因，登录按钮禁用，`vendor_assistant_ask` 立即返回原因，不再超时。
- 修正后端 `/health` 版本字符串（之前一直显示 0.4.2）。
- 登录前清理同厂商残留浏览器进程的 PowerShell 管道语法修正。

## 保留

- 0.4.4：登录时弹出**可见** Edge/Chrome 窗口并置前，不自动提交账号密码；`Page.bringToFront`。
- 0.4.3：全局 Catty 工具 **`console_execute`**，可在串口/console 下发命令并读回屏幕。
- 0.4.x：全局 Catty 补丁、厂商 AI 工具、手动登录、本机 HTTP 后台。

## 各厂商

| 厂商 | 状态 |
|---|---|
| 华为 WeiKnow | ✅ 可用（已登录） |
| H3C 知了 | 🔐 需登录 |
| 锐捷 AI闪电侠 (AZAI) | ✅ 可用（游客可问） |
| Cisco Search | ✅ 文档搜索（非对话 AI） |
| Juniper Ask AI | ❌ 官方页面 404 / 文档 403 |
| Aruba Ask AI | ❌ 官方页面 404/403 |

## 安装

```text
com.linyin.vendor-ai-0.4.5.ncpkg
com.linyin.vendor-ai-backend-0.4.5.ncpkg
```

两个都要安装并启用；装完运行一次 `厂商 AI: 让全局 Catty 调用厂商 AI`，重启 Netcatty。

## 实测

- 锐捷 S5750 光功率：✅ 13 秒，`show interfaces GigabitEthernet 0/1 transceiver diagnosis`
- Cisco Catalyst 9300 搜索：✅ 10 秒，返回 Release Notes / Configuration Guides
- 华为 S5735-L 光功率：✅ 官方回答
- H3C：需登录后复测
- Juniper / Aruba：立即返回“官方页面不可用”，不再超时
