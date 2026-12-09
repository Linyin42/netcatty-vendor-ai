/**
 * Vendor AI backend for the Netcatty plugin pair.
 *
 * A Netcatty plugin can only run one runtime: the browser runtime is needed for
 * the visible "厂商 AI" page, while the browser-automation driver needs Node.
 * This utility plugin owns the driver and exposes a localhost HTTP API. The
 * companion frontend plugin (com.linyin.vendor-ai) registers the Catty AI tools
 * and calls this API through the host network broker.
 *
 * The server binds to 127.0.0.1 only and requires a fixed local token so other
 * local processes cannot drive the signed-in vendor sessions.
 */

import http from "node:http";
import os from "node:os";
import path from "node:path";
import { definePlugin, type PluginContext } from "@netcatty/plugin-sdk";
import { applyCattyPatch, cattyPatchStatus } from "./cattyPatch";
import vendorDriver from "./vendor/driver.cjs";
import vendorSpecs from "./vendor/specs.cjs";

const PLUGIN_ID = "com.linyin.vendor-ai.backend";
const SETTING_PROFILE_ROOT = `${PLUGIN_ID}.profileRoot`;
const SETTING_BROWSER_PATH = `${PLUGIN_ID}.browserPath`;
const SETTING_PROXY = `${PLUGIN_ID}.proxyServer`;
const SETTING_CUSTOM_VENDORS = `${PLUGIN_ID}.customVendors`;

const DEFAULT_CUSTOM_VENDORS = [
  {
    key: "arista",
    name: "Arista EOS 文档",
    unavailable: "Arista 官网搜索有 CAPTCHA；docs.arista.com 需 Arista 员工登录，代理+正常 UA 仍不可用。",
    aliases: ["arista", "阿里斯塔"],
  },
  {
    key: "extreme",
    name: "Extreme EXOS 文档",
    searchUrl: "https://extreme-networks.my.site.com/ExtrSearch#q={q}&t=All&sort=relevancy",
    answer: ["#coveo-result-list1", ".coveo-results-column"],
    aliases: ["extreme", "极进"],
  },
  {
    key: "dell",
    name: "Dell PowerSwitch 文档",
    unavailable: "Dell 支持搜索/API 被 Akamai 403 拦截（代理和正常 UA 仍返回 Access Denied）。",
    aliases: ["dell", "戴尔"],
  },
  {
    key: "nvidia",
    name: "NVIDIA Spectrum 文档",
    searchUrl: "https://docs.nvidia.com/search/index.html?q={q}",
    answer: [".librarian-box-container", ".librarian-page-cascade", "#librarian-search"],
    aliases: ["nvidia", "mellanox", "英伟达", "迈络思"],
  },
  {
    key: "fortinet",
    name: "Fortinet FortiSwitch 文档",
    searchUrl: "https://docs.fortinet.com/search?q={q}",
    answer: ["section.es-search", "#main"],
    aliases: ["fortinet", "fortiswitch", "飞塔"],
  },
  {
    key: "zte",
    name: "ZTE ZXR10 文档",
    unavailable: "ZTE 文档库需要登录 ZTE Support 账号，公开搜索不可用。",
    aliases: ["zte", "中兴"],
  },
  {
    key: "nokia",
    name: "Nokia SR Linux 文档",
    searchUrl: "https://documentation.nokia.com/srlinux/26-10/search.html?searchQuery={q}",
    answer: ["#searchResults", "#results"],
    aliases: ["nokia", "诺基亚", "srlinux"],
  },
  {
    key: "allied",
    name: "Allied Telesis 文档",
    searchUrl: "https://www.alliedtelesis.com/sg/en/search/?keywords={q}",
    answer: ["main"],
    aliases: ["allied", "alliedtelesis"],
  },
  {
    key: "maipu",
    name: "Maipu MyPower 文档",
    unavailable: "迈普官网只有产品/新闻搜索，doc.maipu.com 文档库暂未上传 CLI 手册，无法回答命令类问题。",
    aliases: ["maipu", "迈普"],
  },
  {
    key: "fiberhome",
    name: "Fiberhome 文档",
    unavailable: "烽火官网没有公开文档搜索入口。",
    aliases: ["fiberhome", "烽火"],
  },
];
const SERVER_VERSION = "0.5.1";
const PORT = 48765;
const LOCAL_TOKEN = "linyin-vendor-ai-2026";
const DEFAULT_ASK_TIMEOUT_MS = 240_000;
const MIN_ASK_TIMEOUT_MS = 15_000;
const MAX_ASK_TIMEOUT_MS = 600_000;
const JOB_RETENTION_MS = 10 * 60_000;
const MAX_JOBS = 30;

// Netcatty launches the utility runtime with a minimal environment. Restore the
// Windows values the vendor browser driver needs before it probes Edge/Chrome.
if (process.platform === "win32") {
  process.env.SystemRoot = process.env.SystemRoot || process.env.WINDIR || "C:\\Windows";
  process.env.windir = process.env.windir || process.env.SystemRoot;
  if (!process.env.USERPROFILE) {
    let home = "";
    if (process.env.HOMEDRIVE && process.env.HOMEPATH) home = `${process.env.HOMEDRIVE}${process.env.HOMEPATH}`;
    if (!home) {
      try { home = os.homedir(); } catch { /* ignore */ }
    }
    if (home) process.env.USERPROFILE = home;
  }
  if (!process.env.HOME) process.env.HOME = process.env.USERPROFILE;
  if (!process.env.APPDATA && process.env.USERPROFILE) {
    process.env.APPDATA = path.join(process.env.USERPROFILE, "AppData", "Roaming");
  }
  if (!process.env.LOCALAPPDATA && process.env.USERPROFILE) {
    process.env.LOCALAPPDATA = path.join(process.env.USERPROFILE, "AppData", "Local");
  }
}

type VendorSummary = {
  key: string;
  name: string;
  login?: string;
  available?: boolean;
  docs?: boolean;
  note?: string;
};

type VendorAnswer = {
  ok?: boolean;
  vendor?: string;
  name?: string;
  status?: string;
  text?: string;
  error?: string;
  url?: string;
};

type Job = {
  id: string;
  vendor: string;
  vendorName: string;
  question: string;
  startedAt: number;
  finishedAt?: number;
  status: "running" | "ok" | "error";
  result?: VendorAnswer;
  error?: string;
};

const jobs = new Map<string, Job>();
let askQueue: Promise<unknown> = Promise.resolve();

function enqueueAsk<T>(task: () => Promise<T>): Promise<T> {
  const run = askQueue.then(task, task);
  askQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function readStringSetting(context: PluginContext, id: string): Promise<string | undefined> {
  try {
    const value = await context.settings.get<unknown>(id);
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function driverOptions(context: PluginContext): Promise<{ profileRoot?: string; browserPath?: string; proxyServer?: string }> {
  const profileRoot = await readStringSetting(context, SETTING_PROFILE_ROOT);
  const browserPath = await readStringSetting(context, SETTING_BROWSER_PATH);
  const proxyServer = await readStringSetting(context, SETTING_PROXY);
  return {
    ...(profileRoot ? { profileRoot } : {}),
    ...(browserPath ? { browserPath } : {}),
    ...(proxyServer ? { proxyServer } : {}),
  };
}

async function loadCustomVendors(context: PluginContext): Promise<void> {
  const raw = await readStringSetting(context, SETTING_CUSTOM_VENDORS);
  let entries: any = DEFAULT_CUSTOM_VENDORS;
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) entries = parsed;
    } catch (error) {
      context.logger.warn?.(`vendor-ai customVendors JSON is invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  vendorSpecs.registerCustomVendors(entries);
}

function resolveVendor(raw: unknown): { key: string; name: string; unavailable?: string; docs?: boolean; note?: string } | undefined {
  const spec = vendorSpecs.resolve(String(raw ?? ""));
  if (!spec) return undefined;
  return {
    key: String(spec.key),
    name: String(spec.name),
    ...(spec.docs ? { docs: true } : {}),
    ...(spec.unavailable ? { unavailable: String(spec.unavailable) } : {}),
    ...(spec.note ? { note: String(spec.note) } : {}),
  };
}

function loginText(login: string | undefined): string {
  if (login === "logged") return "已登录";
  if (login === "unknown") return "未确认（可能需要登录）";
  return "未登录";
}

async function vendorStatus(context: PluginContext): Promise<{
  ok: boolean;
  vendors: VendorSummary[];
  browser?: { path?: string | null; found?: boolean };
  error?: string;
}> {
  try {
    const status = await vendorDriver.status(await driverOptions(context));
    const vendors = Array.isArray(status?.vendors)
      ? status.vendors.map((vendor: any) => ({
        key: String(vendor.key),
        name: String(vendor.name),
        login: String(vendor.login || "missing"),
        ...(vendor.available === false ? { available: false } : {}),
        ...(vendor.docs ? { docs: true } : {}),
        ...(vendor.note ? { note: String(vendor.note) } : {}),
      }))
      : [];
    return { ok: Boolean(status?.ok), vendors, browser: status?.browser };
  } catch (error) {
    return {
      ok: false,
      vendors: (vendorSpecs.VENDORS as any[]).map((spec) => ({
        key: String(spec.key),
        name: String(spec.name),
        login: "missing",
      })),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function clampTimeout(value: unknown): number {
  const requested = Number(value) || DEFAULT_ASK_TIMEOUT_MS;
  return Math.max(MIN_ASK_TIMEOUT_MS, Math.min(MAX_ASK_TIMEOUT_MS, requested));
}

function startAsk(
  context: PluginContext,
  vendor: { key: string; name: string },
  question: string,
  timeoutMs: number,
): Job {
  const id = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const job: Job = {
    id,
    vendor: vendor.key,
    vendorName: vendor.name,
    question,
    startedAt: Date.now(),
    status: "running",
  };
  jobs.set(id, job);
  pruneJobs();

  void enqueueAsk(async () => vendorDriver.ask(vendor.key, question, {
    timeoutMs,
    ...(await driverOptions(context)),
  })).then((result: any) => {
    job.result = result;
    job.status = result?.ok || result?.status === "ok" ? "ok" : "error";
    job.error = job.status === "error" ? String(result?.error || result?.status || "厂商助手没有返回结果") : undefined;
    job.finishedAt = Date.now();
  }).catch((error) => {
    job.status = "error";
    job.error = error instanceof Error ? error.message : String(error);
    job.finishedAt = Date.now();
  });

  return job;
}

function pruneJobs(): void {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.finishedAt && now - job.finishedAt > JOB_RETENTION_MS) jobs.delete(id);
  }
  if (jobs.size <= MAX_JOBS) return;
  const finished = [...jobs.values()]
    .filter((job) => job.finishedAt)
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
  for (const job of finished) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(job.id);
  }
}

async function waitForJob(job: Job, waitMs: number): Promise<Job> {
  if (job.status !== "running") return job;
  const deadline = Date.now() + Math.max(0, Math.min(35_000, waitMs));
  while (job.status === "running" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return job;
}

function jobPayload(job: Job): Record<string, unknown> {
  const elapsedMs = (job.finishedAt ?? Date.now()) - job.startedAt;
  if (job.status === "running") {
    return {
      ok: true,
      status: "running",
      jobId: job.id,
      vendor: job.vendor,
      vendorName: job.vendorName,
      elapsedMs,
      hint: "厂商助手仍在处理。请继续调用 vendor_assistant_poll，传 jobId，直到 status 变为 ok 或 error。",
    };
  }
  if (job.status === "ok") {
    return {
      ok: true,
      status: "ok",
      jobId: job.id,
      vendor: job.vendor,
      vendorName: job.vendorName,
      answer: String(job.result?.text || "").trim(),
      url: job.result?.url,
      elapsedMs,
    };
  }
  return {
    ok: false,
    status: "error",
    jobId: job.id,
    vendor: job.vendor,
    vendorName: job.vendorName,
    error: job.error || "厂商助手没有返回结果",
    code: job.result?.status,
    elapsedMs,
  };
}

function readBody(req: http.IncomingMessage, limit = 64 * 1024): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch (error) {
        reject(new Error(`invalid JSON: ${error instanceof Error ? error.message : String(error)}`));
      }
    });
    req.on("error", reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type,x-vendor-ai-token",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(payload);
}

async function handleRequest(context: PluginContext, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type,x-vendor-ai-token",
      "access-control-allow-methods": "GET,POST,OPTIONS",
    });
    res.end();
    return;
  }
  if (req.headers["x-vendor-ai-token"] !== LOCAL_TOKEN) {
    send(res, 403, { ok: false, error: "forbidden" });
    return;
  }
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;
  try {
    if (req.method === "GET" && pathname === "/health") {
      send(res, 200, { ok: true, name: "vendor-ai-backend", version: SERVER_VERSION, port: PORT, vendors: (vendorSpecs.VENDORS as any[]).map((spec) => spec.key) });
      return;
    }
    if (req.method === "GET" && pathname === "/vendors") {
      const status = await vendorStatus(context);
      send(res, 200, {
        ok: status.ok,
        vendors: status.vendors,
        browser: status.browser,
        ...(status.error ? { error: status.error } : {}),
        loginText: Object.fromEntries(status.vendors.map((vendor) => [vendor.key, loginText(vendor.login)])),
      });
      return;
    }
    if (req.method === "POST" && pathname === "/ask") {
      const body = await readBody(req);
      const vendor = resolveVendor(body.vendor);
      if (!vendor) {
        send(res, 400, { ok: false, status: "error", error: `未知厂商：${String(body.vendor ?? "")}` });
        return;
      }
      if (vendor.unavailable) {
        send(res, 409, { ok: false, status: "error", vendor: vendor.key, vendorName: vendor.name, error: vendor.unavailable });
        return;
      }
      let question = typeof body.question === "string" ? body.question.trim() : "";
      if (!question) {
        send(res, 400, { ok: false, status: "error", error: "question 不能为空" });
        return;
      }
      const model = typeof body.model === "string" ? body.model.trim() : "";
      if (!vendor.docs && model && !question.toLowerCase().includes(model.toLowerCase())) {
        question = `设备型号：${model}。${question}`;
      }
      const job = startAsk(context, vendor, question, clampTimeout(body.timeoutMs));
      send(res, 200, { ok: true, status: "running", jobId: job.id, vendor: job.vendor, vendorName: job.vendorName });
      return;
    }
    if (req.method === "GET" && pathname.startsWith("/job/")) {
      const id = decodeURIComponent(pathname.slice("/job/".length));
      const job = jobs.get(id);
      if (!job) {
        send(res, 404, { ok: false, status: "error", error: `没有找到任务 ${id}` });
        return;
      }
      const waitMs = Number(url.searchParams.get("waitMs")) || 0;
      await waitForJob(job, waitMs);
      send(res, 200, jobPayload(job));
      return;
    }
    if (req.method === "POST" && pathname === "/login") {
      const body = await readBody(req);
      const vendor = resolveVendor(body.vendor);
      if (!vendor) {
        send(res, 400, { ok: false, status: "error", error: `未知厂商：${String(body.vendor ?? "")}` });
        return;
      }
      if (vendor.unavailable) {
        send(res, 409, { ok: false, status: "error", vendor: vendor.key, vendorName: vendor.name, error: vendor.unavailable });
        return;
      }
      if (vendor.docs) {
        send(res, 400, { ok: false, status: "error", vendor: vendor.key, vendorName: vendor.name, error: "这是官方文档搜索厂商，无需登录。" });
        return;
      }
      // Manual login: open a visible browser, do not submit saved credentials,
      // and keep it open while the user signs in. Return only after the browser
      // actually launched, so a profile-lock/launch failure is visible to the
      // user instead of a false "opened".
      let resolveLaunched!: (value: any) => void;
      const launched = new Promise((resolve) => { resolveLaunched = resolve; });
      const loginPromise = vendorDriver.openLogin(vendor.key, {
        timeoutMs: 600_000,
        headless: false,
        manual: true,
        onLaunched: (info: any) => resolveLaunched({ ok: true, status: "opened", launched: true, logged: false, ...info }),
        ...(await driverOptions(context)),
      });
      void loginPromise.then((result: any) => {
        if (result?.ok === false) resolveLaunched(result);
      }).catch((error) => {
        resolveLaunched({ ok: false, status: "error", error: error instanceof Error ? error.message : String(error) });
        context.logger.warn?.(`vendor-ai backend login failed: ${error instanceof Error ? error.message : String(error)}`);
      });
      const opened = await Promise.race([
        launched,
        loginPromise,
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, status: "error", error: "打开浏览器超时（30 秒）；请检查 Edge/Chrome 是否可用，或厂商配置目录是否被占用。" }), 30_000)),
      ]) as any;
      if (!opened || opened.ok === false) {
        send(res, 500, {
          ok: false,
          status: "error",
          vendor: vendor.key,
          vendorName: vendor.name,
          error: opened?.error || "打开厂商登录浏览器失败",
        });
        return;
      }
      send(res, 200, {
        ok: true,
        status: "opened",
        vendor: vendor.key,
        vendorName: vendor.name,
        logged: opened.logged === true,
        hint: opened.logged === true
          ? "该厂商已经登录，可直接使用。"
          : "已打开可见浏览器，请手动完成厂商登录；登录后点“刷新状态”。",
      });
      return;
    }
    send(res, 404, { ok: false, error: "not found" });
  } catch (error) {
    send(res, 500, { ok: false, status: "error", error: error instanceof Error ? error.message : String(error) });
  }
}

let server: http.Server | null = null;

function startServer(context: PluginContext): void {
  if (server) return;
  server = http.createServer((req, res) => {
    void handleRequest(context, req, res).catch((error) => {
      send(res, 500, { ok: false, status: "error", error: error instanceof Error ? error.message : String(error) });
    });
  });
  server.on("error", (error) => {
    context.logger.error?.(`vendor-ai backend server failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  server.listen(PORT, "127.0.0.1", () => {
    context.logger.info?.(`vendor-ai backend listening on http://127.0.0.1:${PORT}`);
  });
}

async function registerAiTools(context: PluginContext): Promise<void> {
  const vendorKeys = (vendorSpecs.VENDORS as any[]).map((spec) => String(spec.key));
  const tools = [
    {
      name: "vendor_assistant_list",
      description: "List the supported switch vendors, their sign-in state and whether each is an official AI assistant or an official documentation search. Call this before vendor_assistant_ask when the vendor key is unclear.",
      inputSchema: { type: "object", properties: {}, required: [] },
      risk: "read",
    },
    {
      name: "vendor_assistant_ask",
      description: "Ask a switch vendor's official AI assistant or official documentation search for a device model, CLI command, alarm, version behaviour or configuration syntax. This works without a writable terminal, including read-only serial/console sessions. Put the device model and version in `question` (or pass `model`). Official AI answers often take 30-120 seconds; documentation search uses `question` directly (put the device model in the question for docs). If the result is {status:'running',jobId}, immediately call vendor_assistant_poll with that jobId and repeat until status is ok or error.",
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
    {
      name: "console_execute",
      description: "Send one command to an open serial/console (COM) or terminal session and return the visible screen output. Use this instead of terminal_execute for serial/console sessions, which may reject AI writes. Pass sessionId when known (from get_environment or workspace_get_session_info); if omitted and exactly one serial session is open, this tool uses it. Wait waitMs (default 1500) for the device to respond.",
      inputSchema: {
        type: "object",
        properties: {
          sessionId: { type: "string", description: "Open Netcatty session ID. Optional when only one serial session is open." },
          command: { type: "string", description: "Command to send, without Enter." },
          waitMs: { type: "integer", minimum: 100, maximum: 8000, description: "Milliseconds to wait for device output. Default 1500." },
        },
        required: ["command"],
      },
      risk: "write",
    },
  ];

  await (context.ai as any).registerTools(tools, async (toolName: string, args: Record<string, any>) => {
    if (toolName === "vendor_assistant_list") {
      const status = await vendorStatus(context);
      return {
        ok: status.ok,
        vendors: status.vendors,
        browser: status.browser,
        ...(status.error ? { error: status.error } : {}),
        loginText: Object.fromEntries(status.vendors.map((vendor) => [vendor.key, loginText(vendor.login)])),
      };
    }
    if (toolName === "vendor_assistant_ask") {
      const vendor = resolveVendor(args?.vendor);
      if (!vendor) return { ok: false, status: "error", error: `未知厂商：${String(args?.vendor ?? "")}` };
      if (vendor.unavailable) return { ok: false, status: "error", vendor: vendor.key, vendorName: vendor.name, error: vendor.unavailable };
      let question = typeof args?.question === "string" ? args.question.trim() : "";
      if (!question) return { ok: false, status: "error", error: "question 不能为空" };
      const model = typeof args?.model === "string" ? args.model.trim() : "";
      if (!vendor.docs && model && !question.toLowerCase().includes(model.toLowerCase())) {
        question = `设备型号：${model}。${question}`;
      }
      const job = startAsk(context, vendor, question, clampTimeout(args?.timeoutMs));
      await waitForJob(job, 30_000);
      return jobPayload(job);
    }
    if (toolName === "vendor_assistant_poll") {
      const jobId = typeof args?.jobId === "string" ? args.jobId : "";
      const job = jobs.get(jobId);
      if (!job) return { ok: false, status: "error", error: `没有找到任务 ${jobId}` };
      await waitForJob(job, 30_000);
      return jobPayload(job);
    }
    if (toolName === "console_execute") {
      const terminals = (context as any).terminals;
      if (!terminals || typeof terminals.sendInput !== "function") {
        return { ok: false, status: "error", error: "终端控制 API 不可用" };
      }
      const command = String(args?.command ?? "").replace(/[\r\n]+/gu, " ").trim();
      if (!command) return { ok: false, status: "error", error: "command 不能为空" };
      let sessionId = typeof args?.sessionId === "string" ? args.sessionId : "";
      if (!sessionId) {
        let listed: any = null;
        try {
          listed = await terminals.listSessions();
        } catch (error) {
          return { ok: false, status: "error", error: `读取会话列表失败：${error instanceof Error ? error.message : String(error)}` };
        }
        const sessions = Array.isArray(listed) ? listed : listed?.sessions ?? [];
        const serial = sessions.filter((session: any) => String(session?.protocol ?? session?.type ?? "").toLowerCase().includes("serial"));
        if (serial.length === 1) {
          sessionId = String(serial[0].sessionId ?? serial[0].id ?? "");
        } else {
          return {
            ok: false,
            status: "error",
            error: serial.length ? "当前有多个串口会话，请传 sessionId" : "当前没有串口会话，请传 sessionId 或先在 Netcatty 打开串口会话",
            sessions: sessions.map((session: any) => ({
              sessionId: session?.sessionId ?? session?.id,
              label: session?.label ?? session?.title,
              protocol: session?.protocol ?? session?.type,
            })),
          };
        }
      }
      if (!sessionId) return { ok: false, status: "error", error: "sessionId 为空" };
      const waitMs = Math.max(100, Math.min(8_000, Number(args?.waitMs) || 1_500));
      try {
        await terminals.sendInput({ sessionId, data: `${command}\r` });
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        const screen = await terminals.readScreen({ sessionId, maxRows: 200 });
        const lines = Array.isArray(screen?.lines) ? screen.lines : [];
        return {
          ok: true,
          status: "ok",
          sessionId,
          command,
          screen: lines.join("\n"),
          lineCount: lines.length,
          hint: "如果输出被 --More-- 分页，继续调用 console_execute，command 传空格；需要返回上级视图时传 exit。",
        };
      } catch (error) {
        return { ok: false, status: "error", sessionId, error: error instanceof Error ? error.message : String(error) };
      }
    }
    return { ok: false, status: "error", error: `未知工具：${toolName}` };
  });
}

export default definePlugin({
  async activate(context) {
    await loadCustomVendors(context);
    startServer(context);
    void registerAiTools(context).catch((error) => {
      context.logger.warn?.(`vendor-ai backend could not register Catty tools: ${error instanceof Error ? error.message : String(error)}`);
    });

    context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.patchCatty`, async () => {
      const status = cattyPatchStatus();
      if (status.patched) {
        await context.ui.quickPick("厂商 AI — 全局 Catty", [{
          id: "ok",
          label: "全局 Catty 补丁已经生效。串口/SSH 会话里的 Catty 现在能看到 vendor_assistant_ask。",
          description: status.globalFile,
        }]).catch(() => undefined);
        return null;
      }
      const choice = await context.ui.quickPick("厂商 AI — 让全局 Catty 调用厂商 AI", [{
        id: "patch",
        label: "现在修复（需要管理员权限，修复后重启 Netcatty）",
        description: "修改 Netcatty 的渲染资源，使串口/SSH 会话的 Catty 也能看到厂商 AI 工具",
      }, {
        id: "cancel",
        label: "取消",
      }]).catch(() => undefined);
      if (choice !== "patch") return null;
      const result = await applyCattyPatch(context);
      await context.ui.quickPick("厂商 AI — 全局 Catty", [{
        id: result.ok ? "ok" : "error",
        label: result.ok
          ? (result.already ? "补丁已经生效，无需重复修复。" : "补丁已应用。请完全退出并重新打开 Netcatty，然后重连串口/SSH 会话。")
          : (result.error || "补丁失败。"),
        description: result.detail,
      }]).catch(() => undefined);
      return null;
    }));

    context.logger.info?.("Vendor AI backend activated");
  },

  deactivate() {
    server?.close();
    server = null;
    jobs.clear();
  },
});





