# Netcatty 厂商 AI 0.5.1

## 0.5.1 修复：代理/UA 后重新启用厂商

0.5.0 里 Fortinet、Allied Telesis 被厂商 WAF 拦截，是因为无头浏览器的 `HeadlessChrome` UA 被识别。0.5.1 改用正常桌面 Edge UA，并保留代理设置，重新测通：

| 厂商 | 状态 | 实测 |
|---|---|---|
| Fortinet FortiSwitch | ✅ 新增可用 | `docs.fortinet.com/search`，约 5 秒返回 `diagnose hardware deviceinfo` 文档结果 |
| Allied Telesis | ✅ 新增可用 | `alliedtelesis.com/sg/en/search/?keywords=`，约 23 秒返回 AT-SP10T / 接口指南 |

同时复测 0.5.0 的厂商，均正常：

- 华为 WeiKnow：可用
- 锐捷 AI闪电侠：S5750 光功率约 23 秒
- Cisco Search：Catalyst 9300 约 14 秒
- Extreme EXOS：X870 约 19 秒
- NVIDIA Spectrum：SN5600 约 60 秒
- Nokia SR Linux：约 5 秒
- H3C：仍需手动登录

## 仍然不可用（已确认原因）

| 厂商 | 原因 |
|---|---|
| Dell PowerSwitch | 搜索页和 API 都被 Akamai 403，代理 + 正常 UA 仍 `Access Denied` |
| Arista EOS | 官网 CAPTCHA；`docs.arista.com` 需 Arista 员工登录 |
| Juniper / Aruba | HPE Networking 文档站可以打开，但站内 Ask AI 有 hCaptcha，自动提交被拦截 |
| ZTE ZXR10 | 文档库需登录 ZTE Support 账号 |
| Maipu MyPower | 官网只有产品/新闻搜索，文档库没有 CLI 手册 |
| Fiberhome | 官网没有公开文档搜索入口 |

不可用厂商仍会立即返回原因，不会等超时。

## 其他

- 新增正常桌面 UA，减少 Akamai/CloudFront/WAF 把自动化浏览器当成爬虫。
- 浏览器代理设置保留，支持 `http://127.0.0.1:7897` 这类本机 Clash/V2Ray 代理；系统代理开启时也会自动生效。
- 保留 0.5.0 的 16 家厂商、全局 Catty 工具、可见登录窗口、`console_execute` 串口命令。

## 安装

```text
com.linyin.vendor-ai-0.5.1.ncpkg
com.linyin.vendor-ai-backend-0.5.1.ncpkg
```

两个都要安装并启用；装完运行一次 `厂商 AI: 让全局 Catty 调用厂商 AI`，重启 Netcatty。
