/**
 * Netcatty frontend plugin for the vendor official AI assistants.
 *
 * This half is browser-only so it can contribute the "厂商 AI" page and
 * register Catty AI tools. The actual browser automation runs in the companion
 * backend plugin (com.linyin.vendor-ai.backend); this page talks to it through
 * the host network broker.
 */

import { definePlugin } from "@netcatty/plugin-sdk";
import { registerHostDomView } from "@netcatty/plugin-sdk/host-dom";

const PLUGIN_ID = "com.linyin.vendor-ai";
const VIEW_ID = `${PLUGIN_ID}.panel`;
const BACKEND = "http://127.0.0.1:48765";
const LOCAL_TOKEN = "linyin-vendor-ai-2026";

const VENDORS = [
  { key: "huawei", name: "华为 WeiKnow" },
  { key: "h3c", name: "H3C 知了" },
  { key: "ruijie", name: "锐捷 AZAI" },
  { key: "cisco", name: "Cisco" },
  { key: "juniper", name: "Juniper" },
  { key: "aruba", name: "Aruba" },
  { key: "arista", name: "Arista" },
  { key: "extreme", name: "Extreme" },
  { key: "dell", name: "Dell" },
  { key: "nvidia", name: "NVIDIA" },
  { key: "fortinet", name: "Fortinet" },
  { key: "zte", name: "ZTE" },
  { key: "nokia", name: "Nokia" },
  { key: "allied", name: "Allied Telesis" },
  { key: "maipu", name: "Maipu" },
  { key: "fiberhome", name: "Fiberhome" },
];

type NetworkInit = {
  method?: "GET" | "POST";
  body?: Record<string, unknown>;
  timeoutMs?: number;
};

type JsonResult = Record<string, any>;

const html = `
<main class="page">
  <header>
    <p class="eyebrow">NETCATTY × 厂商官方 AI</p>
    <h1>厂商 AI</h1>
    <p class="lead">让 Netcatty 的 Catty 助手直接问华为 WeiKnow、H3C 知了、锐捷 AZAI、Cisco、Juniper、Aruba 的官方 AI，查型号命令、报错和版本行为。</p>
  </header>
  <section class="card">
    <div class="row">
      <div>
        <h2>Catty 助手</h2>
        <p class="muted">点右上角的 AI 按钮，或点下面的按钮打开侧边栏。然后直接问型号和问题。</p>
      </div>
      <button id="open-ai" class="primary" type="button">打开 Catty 助手</button>
    </div>
    <div class="examples">
      <button type="button" data-prompt="用 vendor_assistant_ask 问华为 S5735-L 怎么查看接口收发光功率">华为 S5735-L 查光功率</button>
      <button type="button" data-prompt="用 vendor_assistant_ask 问 H3C S5130 怎么查看 MAC 地址表">H3C 查 MAC 表</button>
      <button type="button" data-prompt="用 vendor_assistant_ask 问锐捷 RG-S5750 怎么查看 LLDP 邻居">锐捷查 LLDP</button>
    </div>
  </section>
  <section class="card">
    <div class="row">
      <div>
        <h2>后台驱动</h2>
        <p id="backend-status" class="muted">正在连接后台驱动…</p>
      </div>
      <button id="refresh" type="button">刷新状态</button>
    </div>
    <div id="vendors" class="vendors"></div>
    <p id="hint" class="hint"></p>
  </section>
  <footer class="muted">后台驱动插件：<code>com.linyin.vendor-ai.backend</code> · 本机 127.0.0.1:48765</footer>
</main>`;

const css = `
.page { max-width: 880px; margin: 0 auto; padding: 28px 24px 40px; color: hsl(var(--foreground)); font: 14px/1.6 system-ui, sans-serif; }
.eyebrow { margin: 0 0 4px; color: hsl(var(--primary)); font-size: 11px; font-weight: 700; letter-spacing: .14em; }
h1 { margin: 0; font-size: 28px; line-height: 1.2; }
h2 { margin: 0 0 4px; font-size: 15px; }
.lead { max-width: 680px; margin: 10px 0 0; color: hsl(var(--muted-foreground)); }
.card { margin-top: 18px; padding: 18px; border: 1px solid hsl(var(--border)); border-radius: 12px; background: hsl(var(--card)); }
.row { display: flex; gap: 16px; align-items: flex-start; justify-content: space-between; }
.muted { margin: 0; color: hsl(var(--muted-foreground)); font-size: 12.5px; }
button { border: 1px solid hsl(var(--border)); border-radius: 7px; padding: 8px 12px; background: hsl(var(--secondary)); color: inherit; cursor: pointer; font: inherit; }
button:hover { background: hsl(var(--muted)); }
button.primary { border-color: transparent; background: hsl(var(--primary)); color: hsl(var(--primary-foreground)); font-weight: 600; }
button:disabled { opacity: .5; cursor: default; }
.examples { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.examples button { font-size: 12.5px; padding: 6px 10px; }
.vendors { display: grid; gap: 8px; margin-top: 14px; }
.vendor { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border: 1px solid hsl(var(--border)); border-radius: 8px; background: hsl(var(--background)); }
.vendor .name { flex: 1; min-width: 0; font-weight: 500; }
.vendor .state { color: hsl(var(--muted-foreground)); font-size: 12px; }
.vendor .state.logged { color: hsl(var(--primary)); }
.vendor button { padding: 5px 9px; font-size: 12px; }
.hint { margin: 12px 0 0; color: hsl(var(--muted-foreground)); font-size: 12.5px; }
footer { margin-top: 18px; }
code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; }
.error { color: hsl(var(--destructive)); }
@media (max-width: 620px) { .row { flex-direction: column; } }
`;

function decodeBody(body: { encoding?: string; data?: string } | undefined): string {
  if (!body?.data) return "";
  try {
    if (body.encoding === "base64") {
      const bytes = Uint8Array.from(atob(body.data), (character) => character.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }
    return body.data;
  } catch {
    return "";
  }
}

function createBackendClient(context: any) {
  return async (pathname: string, init: NetworkInit = {}): Promise<JsonResult> => {
    try {
      const response = await context.network.request({
        url: `${BACKEND}${pathname}`,
        method: init.method ?? "GET",
        headers: {
          "x-vendor-ai-token": LOCAL_TOKEN,
          ...(init.body ? { "content-type": "application/json" } : {}),
        },
        ...(init.body ? { body: { encoding: "utf8", data: JSON.stringify(init.body) } } : {}),
        timeoutMs: init.timeoutMs ?? 15_000,
      });
      const text = decodeBody(response.body);
      let parsed: any = null;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if (response.status >= 400) {
        return { ok: false, status: "error", error: parsed?.error || text || `HTTP ${response.status}` };
      }
      return parsed && typeof parsed === "object" ? parsed : { ok: true, text };
    } catch (error) {
      return {
        ok: false,
        status: "offline",
        error: `后台驱动未连接：${error instanceof Error ? error.message : String(error)}`,
      };
    }
  };
}

function installView(context: any): void {
  context.subscriptions.add(registerHostDomView(context.views, VIEW_ID, (root: HTMLElement) => {
    root.innerHTML = html;
    const status = root.querySelector<HTMLElement>("#backend-status");
    const vendors = root.querySelector<HTMLElement>("#vendors");
    const hint = root.querySelector<HTMLElement>("#hint");
    const openButton = root.querySelector<HTMLButtonElement>("#open-ai");
    const refreshButton = root.querySelector<HTMLButtonElement>("#refresh");
    const request = createBackendClient(context);
    let disposed = false;

    const setBusy = (busy: boolean) => {
      if (refreshButton) refreshButton.disabled = busy;
    };

    const refresh = async () => {
      setBusy(true);
      if (status) status.textContent = "正在连接后台驱动…";
      if (hint) hint.textContent = "";
      const health = await request("/health", { timeoutMs: 6_000 });
      if (disposed) return;
      if (!health.ok) {
        if (status) status.textContent = "后台驱动未连接";
        if (vendors) vendors.innerHTML = "";
        if (hint) {
          hint.innerHTML = "请安装并启用 Netcatty 插件 <code>com.linyin.vendor-ai.backend</code>（厂商 AI 后台驱动），然后重启 Netcatty 或重新打开本页。";
        }
        setBusy(false);
        return;
      }
      if (status) status.textContent = `已连接 · v${health.version ?? "?"} · 127.0.0.1:48765`;
      const list = await request("/vendors", { timeoutMs: 20_000 });
      if (disposed) return;
      if (!list.ok) {
        if (hint) hint.textContent = list.error || "读取厂商登录状态失败。";
        setBusy(false);
        return;
      }
      if (vendors) {
        vendors.innerHTML = "";
        for (const vendor of list.vendors || []) {
          const row = document.createElement("div");
          row.className = "vendor";
          const name = document.createElement("span");
          name.className = "name";
          name.textContent = vendor.name || vendor.key;
          const unavailable = vendor.available === false;
          const docs = vendor.docs === true;
          const state = document.createElement("span");
          state.className = `state${!unavailable && !docs && vendor.login === "logged" ? " logged" : ""}`;
          state.textContent = unavailable
            ? "不可用"
            : docs
              ? "文档搜索"
              : (list.loginText?.[vendor.key] || (vendor.login === "logged" ? "已登录" : vendor.login === "unknown" ? "未确认" : "未登录"));
          if (vendor.note) state.title = vendor.note;
          const login = document.createElement("button");
          login.type = "button";
          login.textContent = unavailable ? "不可用" : docs ? "文档" : "登录";
          if (unavailable || docs) {
            login.disabled = true;
            if (vendor.note) login.title = vendor.note;
          }
          login.addEventListener("click", async () => {
            login.disabled = true;
            const result = await request("/login", { method: "POST", body: { vendor: vendor.key }, timeoutMs: 30_000 });
            if (hint) hint.textContent = result.ok
              ? (result.logged ? `${vendor.name} 已经登录。` : `已打开 ${vendor.name} 可见浏览器，请手动完成登录；登录后点“刷新状态”。`)
              : (result.error || "打开登录窗口失败。");
            login.disabled = false;
          });
          row.appendChild(name);
          row.appendChild(state);
          row.appendChild(login);
          vendors.appendChild(row);
        }
      }
      setBusy(false);
    };

    const openSidebar = async (prompt?: string) => {
      try {
        await context.ai.openSidebar({
          viewId: VIEW_ID,
          ...(prompt ? { prompt } : {}),
        });
      } catch (error) {
        if (hint) hint.textContent = `打开 Catty 助手失败：${error instanceof Error ? error.message : String(error)}`;
      }
    };

    openButton?.addEventListener("click", () => { void openSidebar("华为 S5735-L 怎么查看接口收发光功率"); });
    refreshButton?.addEventListener("click", () => { void refresh(); });
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-prompt]")) {
      button.addEventListener("click", () => { void openSidebar(button.dataset.prompt || ""); });
    }

    void refresh();
    return () => { disposed = true; };
  }, css));
}

function installCommands(context: any, request: (pathname: string, init?: NetworkInit) => Promise<JsonResult>): void {
  context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.open`, async () => {
    await (context.ai as any).openSidebar({
      viewId: VIEW_ID,
      prompt: "华为 S5735-L 怎么查看接口收发光功率",
    }).catch(() => undefined);
    return null;
  }));

  context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.status`, async () => {
    const list = await request("/vendors", { timeoutMs: 20_000 });
    const items = (list.vendors || []).map((vendor: any) => ({
      id: vendor.key,
      label: `${vendor.name || vendor.key} (${vendor.key})`,
      description: vendor.available === false
        ? "不可用"
        : vendor.docs === true
          ? "官方文档搜索"
          : (list.loginText?.[vendor.key] || (vendor.login === "logged" ? "已登录" : vendor.login === "unknown" ? "未确认" : "未登录")),
    }));
    if (list.status === "offline") items.unshift({ id: "__offline__", label: list.error || "后台驱动未连接", description: "请安装 com.linyin.vendor-ai.backend" });
    await context.ui.quickPick("厂商 AI 登录状态", items).catch(() => undefined);
    return null;
  }));

  context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.login`, async () => {
    const list = await request("/vendors", { timeoutMs: 20_000 });
    const selected = await context.ui.quickPick("选择要登录的厂商", (list.vendors || []).map((vendor: any) => ({
      id: vendor.key,
      label: vendor.name || vendor.key,
      description: vendor.available === false ? "不可用" : vendor.docs === true ? "官方文档搜索（无需登录）" : (list.loginText?.[vendor.key] || vendor.login || ""),
    }))).catch(() => undefined);
    if (!selected) return null;
    const result = await request("/login", { method: "POST", body: { vendor: selected }, timeoutMs: 30_000 });
    const vendor = (list.vendors || []).find((item: any) => item.key === selected);
    await context.ui.quickPick("厂商 AI 登录", [{
      id: "ok",
      label: result.ok
        ? (result.logged
          ? `${vendor?.name || selected} 已经登录。`
          : `已打开 ${vendor?.name || selected} 可见浏览器，请手动完成登录；登录后运行“查看登录状态”。`)
        : (result.error || "打开登录窗口失败。"),
    }]).catch(() => undefined);
    return null;
  }));
}

export default definePlugin({
  async activate(context) {
    installView(context);

    const request = createBackendClient(context);
    installCommands(context, request);
    let vendorKeys = VENDORS.map((vendor) => vendor.key);
    try {
      const list = await request("/vendors", { timeoutMs: 10_000 });
      if (Array.isArray(list.vendors) && list.vendors.length > 0) {
        vendorKeys = list.vendors.map((vendor: any) => String(vendor.key));
      }
    } catch {
      // Keep the built-in six when the backend is offline.
    }
    const tools = [
      {
        name: "vendor_assistant_list",
        description: "List the supported switch vendors, their sign-in state and whether each is an official AI assistant or an official documentation search. Call this before vendor_assistant_ask when the vendor key is unclear.",
        inputSchema: { type: "object", properties: {}, required: [] },
        risk: "read",
      },
      {
        name: "vendor_assistant_ask",
        description: "Ask a switch vendor's official AI assistant or official documentation search for command syntax, alarms, version behaviour or configuration. Put the device model and version in `question` (or pass `model`). Official AI answers often take 30-120 seconds; documentation search uses `question` directly (put the device model in the question for docs). If the result is {status:'running',jobId}, immediately call vendor_assistant_poll with that jobId and repeat until status is ok or error.",
        inputSchema: {
          type: "object",
          properties: {
            vendor: { type: "string", enum: vendorKeys, description: `Vendor key: ${vendorKeys.join(" / ")}` },
            question: { type: "string", description: "The question for the official assistant. Include device model and software version when known." },
            model: { type: "string", description: "Optional device model or version, prefixed to the question when absent." },
          },
          required: ["vendor", "question"],
        },
        risk: "read",
      },
      {
        name: "vendor_assistant_poll",
        description: "Wait up to about 30 seconds for a vendor query started by vendor_assistant_ask. Pass the jobId. Repeat while status is 'running'; stop when status is 'ok' or 'error'.",
        inputSchema: {
          type: "object",
          properties: {
            jobId: { type: "string", description: "The jobId returned by vendor_assistant_ask or a previous poll." },
          },
          required: ["jobId"],
        },
        risk: "read",
      },
    ];

    try {
      await (context.ai as any).registerTools(tools, async (toolName: string, args: Record<string, any>) => {
        if (toolName === "vendor_assistant_list") {
          return await request("/vendors", { timeoutMs: 20_000 });
        }
        if (toolName === "vendor_assistant_ask") {
          const vendor = typeof args?.vendor === "string" ? args.vendor : "";
          const question = typeof args?.question === "string" ? args.question.trim() : "";
          if (!vendor || !question) return { ok: false, status: "error", error: "vendor 和 question 必填" };
          const started = await request("/ask", {
            method: "POST",
            body: {
              vendor,
              question,
              ...(typeof args?.model === "string" && args.model.trim() ? { model: args.model.trim() } : {}),
            },
            timeoutMs: 15_000,
          });
          if (!started.ok || started.status !== "running" || typeof started.jobId !== "string") return started;
          const job = await request(`/job/${encodeURIComponent(started.jobId)}?waitMs=30000`, { timeoutMs: 35_000 });
          if (job.status === "offline") {
            return { ok: true, status: "running", jobId: started.jobId, vendor: started.vendor, vendorName: started.vendorName, hint: "后台驱动连接中断，但厂商查询可能仍在进行。请调用 vendor_assistant_poll 继续等待。" };
          }
          return job;
        }
        if (toolName === "vendor_assistant_poll") {
          const jobId = typeof args?.jobId === "string" ? args.jobId : "";
          if (!jobId) return { ok: false, status: "error", error: "jobId 必填" };
          return await request(`/job/${encodeURIComponent(jobId)}?waitMs=30000`, { timeoutMs: 35_000 });
        }
        return { ok: false, status: "error", error: `未知工具：${toolName}` };
      }, { viewId: VIEW_ID });
    } catch (error) {
      context.logger.warn?.(`vendor-ai could not register Catty tools: ${error instanceof Error ? error.message : String(error)}`);
    }

    try {
      await (context.ai as any).setContext({
        viewId: VIEW_ID,
        title: "厂商官方 AI",
        summary: "问华为 WeiKnow、H3C 知了、锐捷 AZAI、Cisco、Juniper、Aruba 的官方 AI。型号命令、报错和版本行为先调用 vendor_assistant_ask；若返回 running，继续用 vendor_assistant_poll 等结果。",
        suggestedPrompts: [
          { label: "华为 S5735-L 查光功率", prompt: "用 vendor_assistant_ask 问华为 S5735-L 怎么查看接口收发光功率" },
          { label: "H3C 查 MAC 表", prompt: "用 vendor_assistant_ask 问 H3C S5130 怎么查看 MAC 地址表" },
          { label: "锐捷查 LLDP 邻居", prompt: "用 vendor_assistant_ask 问锐捷 RG-S5750 怎么查看 LLDP 邻居" },
        ],
      });
    } catch (error) {
      context.logger.warn?.(`vendor-ai could not set Catty context: ${error instanceof Error ? error.message : String(error)}`);
    }
  },
});

