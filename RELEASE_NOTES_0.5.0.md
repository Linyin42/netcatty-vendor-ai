# Netcatty 厂商 AI 0.5.0

## 0.5.0 新增：更多交换机厂商

在原有华为、H3C、锐捷、Cisco、Juniper、Aruba 之外，新增 10 家主流企业级交换机厂商：

| 厂商 | 类型 | 状态 |
|---|---|---|
| Extreme EXOS | 官方文档搜索 | ✅ 可用 |
| NVIDIA Spectrum | 官方文档搜索 | ✅ 可用 |
| Nokia SR Linux | 官方文档搜索 | ✅ 可用 |
| Cisco Search | 官方文档搜索 | ✅ 可用 |
| Arista EOS | 官方文档 | ❌ 官网 CAPTCHA / 员工登录 |
| Dell PowerSwitch | 官方文档 | ❌ Akamai 403 |
| Fortinet FortiSwitch | 官方文档 | ❌ 当前网络网关拦截 |
| ZTE ZXR10 | 官方文档 | ❌ 文档库需登录 |
| Allied Telesis | 官方文档 | ❌ CloudFront 403 |
| Maipu MyPower | 官方文档 | ❌ 官网无 CLI 文档库 |
| Fiberhome | 官方文档 | ❌ 官网无公开文档搜索 |

加上原有厂商，`vendor_assistant_ask` 现在支持 16 家。不可用厂商会在 `/vendors` 和「厂商 AI」页面显示原因，登录按钮禁用，`vendor_assistant_ask` 立即返回原因，不再等待 4 分钟超时。

## 实测

- 锐捷 S5750 光功率：约 13 秒，`show interfaces GigabitEthernet 0/1 transceiver diagnosis`
- Cisco Catalyst 9300：约 9 秒，返回官方文档结果
- Extreme X870：约 12 秒，返回 `ExtrSearch` Coveo 结果
- NVIDIA Spectrum SN5600：约 12 秒，返回 `docs.nvidia.com` 结果
- Nokia SR Linux：约 5–9 秒，返回 SR Linux 26.10 文档结果
- 华为 S5735-L 光功率：官方 AI 正常回答
- H3C：需用户手动登录后复测

## 修复 / 改进

- **Cisco** 标记为官方文档搜索，不再按对话式 AI 注入“设备型号：”前缀。
- 文档搜索厂商直接使用 `question` 检索，避免型号前缀导致 Nokia 等站点搜索卡死；型号可写在问题里。
- 文档搜索增加无结果检测：页面提示“没有找到/暂无/未上传”时立即返回，不再空等。
- 新增后台设置 **浏览器代理**，可访问被 403/网关拦截的厂商站点。
- 新增后台设置 **自定义厂商 JSON**，可增删官方文档搜索厂商、指定结果选择器或标记 `unavailable`。
- 修正后端 `/health` 版本字符串（之前一直显示 0.4.2）。
- 登录前清理同厂商残留浏览器进程的 PowerShell 管道语法修正。

## 保留

- 0.4.4：登录时弹出**可见** Edge/Chrome 窗口并置前，不自动提交账号密码。
- 0.4.3：全局 Catty 工具 **`console_execute`**，可在串口/console 下发命令并读回屏幕。
- 0.4.x：全局 Catty 补丁、厂商 AI 工具、手动登录、本机 HTTP 后台。

## 安装

```text
com.linyin.vendor-ai-0.5.0.ncpkg
com.linyin.vendor-ai-backend-0.5.0.ncpkg
```

两个都要安装并启用；装完运行一次 `厂商 AI: 让全局 Catty 调用厂商 AI`，重启 Netcatty。

## 已知限制

- 厂商站点改版会导致选择器失效；改 `src/vendor/specs.cjs` 或后台自定义厂商 JSON。
- Dell/Fortinet/Allied 在当前网络被拦截，需要配置浏览器代理。
- H3C 需要用户手动登录后才能提问。
