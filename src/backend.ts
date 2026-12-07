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
import vendorDriver from "./vendor/driver.cjs";
import vendorSpecs from "./vendor/specs.cjs";

const PLUGIN_ID = "com.linyin.vendor-ai.backend";
const SETTING_PROFILE_ROOT = `${PLUGIN_ID}.profileRoot`;
const SETTING_BROWSER_PATH = `${PLUGIN_ID}.browserPath`;
const SERVER_VERSION = "0.3.0";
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

async function driverOptions(context: PluginContext): Promise<{ profileRoot?: string; browserPath?: string }> {
  const profileRoot = await readStringSetting(context, SETTING_PROFILE_ROOT);
  const browserPath = await readStringSetting(context, SETTING_BROWSER_PATH);
  return {
    ...(profileRoot ? { profileRoot } : {}),
    ...(browserPath ? { browserPath } : {}),
  };
}

function resolveVendor(raw: unknown): { key: string; name: string } | undefined {
  const spec = vendorSpecs.resolve(String(raw ?? ""));
  if (!spec) return undefined;
  return { key: String(spec.key), name: String(spec.name) };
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
      let question = typeof body.question === "string" ? body.question.trim() : "";
      if (!question) {
        send(res, 400, { ok: false, status: "error", error: "question 不能为空" });
        return;
      }
      const model = typeof body.model === "string" ? body.model.trim() : "";
      if (model && !question.toLowerCase().includes(model.toLowerCase())) {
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
      void vendorDriver.openLogin(vendor.key, {
        timeoutMs: 180_000,
        headless: false,
        ...(await driverOptions(context)),
      }).catch((error) => {
        context.logger.warn?.(`vendor-ai backend login failed: ${error instanceof Error ? error.message : String(error)}`);
      });
      send(res, 200, { ok: true, status: "opened", vendor: vendor.key, vendorName: vendor.name, hint: "已打开可见浏览器，请完成登录后刷新状态。" });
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

export default definePlugin({
  activate(context) {
    startServer(context);
    context.logger.info?.("Vendor AI backend activated");
  },

  deactivate() {
    server?.close();
    server = null;
    jobs.clear();
  },
});
