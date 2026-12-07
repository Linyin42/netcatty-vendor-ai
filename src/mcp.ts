/**
 * Standalone MCP stdio server for the vendor official AI assistants.
 *
 * This is the background half of the plugin: apiAI (DSH / Codex / Claude / any
 * MCP client) runs this file with Node and gets two tools:
 *
 *   vendor_assistant_list  — supported vendors and sign-in state
 *   vendor_assistant_ask   — { vendor, question, model?, timeoutMs? } → official answer
 *
 * No Netcatty window or terminal is involved. The browser driver is headless by
 * default and reuses the persistent profiles under
 * ~/.aiterminal/assistant_profiles (the same profiles NetOpsTerminal used).
 */

import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import vendorDriver from "./vendor/driver.cjs";
import vendorSpecs from "./vendor/specs.cjs";

const SERVER_NAME = "vendor-ai";
const SERVER_VERSION = "0.2.0";
const DEFAULT_TIMEOUT_MS = 180_000;
const MIN_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 600_000;
const VENDOR_KEYS = ["huawei", "h3c", "ruijie", "cisco", "juniper", "aruba"];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Request = { jsonrpc?: string; id?: Json; method?: string; params?: Record<string, unknown> };

// Netcatty/DSH may launch the MCP child with a reduced environment. Restore the
// Windows values the browser driver needs before it probes Edge/Chrome.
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

function log(message: string): void {
  try {
    process.stderr.write(`[${SERVER_NAME}] ${message}\n`);
  } catch {
    // stderr is best effort.
  }
}

function envNumber(name: string): number | undefined {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function profileRoot(): string | undefined {
  const value = (process.env.VENDOR_AI_PROFILE_ROOT || "").trim();
  return value || undefined;
}

function browserPath(): string | undefined {
  const value = (process.env.VENDOR_AI_BROWSER_PATH || "").trim();
  return value || undefined;
}

function timeoutMs(value: unknown): number {
  const requested = Number(value) || envNumber("VENDOR_AI_TIMEOUT_MS") || DEFAULT_TIMEOUT_MS;
  return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, requested));
}

function vendorSpec(raw: unknown): { key: string; name: string } | undefined {
  const spec = vendorSpecs.resolve(String(raw ?? ""));
  if (!spec) return undefined;
  return { key: String(spec.key), name: String(spec.name) };
}

function loginText(login: string | undefined): string {
  if (login === "logged") return "已登录";
  if (login === "unknown") return "未确认（可能需要登录）";
  return "未登录";
}

let askTail: Promise<unknown> = Promise.resolve();
function enqueueAsk<T>(task: () => Promise<T>): Promise<T> {
  const run = askTail.then(task, task);
  askTail = run.then(() => undefined, () => undefined);
  return run;
}

async function vendorStatus(): Promise<{ ok: boolean; vendors: any[]; browser?: any; error?: string }> {
  try {
    const status = await vendorDriver.status({
      ...(profileRoot() ? { profileRoot: profileRoot() } : {}),
      ...(browserPath() ? { browserPath: browserPath() } : {}),
    });
    return {
      ok: Boolean(status?.ok),
      vendors: Array.isArray(status?.vendors) ? status.vendors : [],
      browser: status?.browser,
    };
  } catch (error) {
    return {
      ok: false,
      vendors: (vendorSpecs.VENDORS as any[]).map((spec) => ({ key: spec.key, name: spec.name, login: "missing" })),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function toolList(toolName: string): Record<string, unknown> {
  if (toolName === "vendor_assistant_list") {
    return {
      name: "vendor_assistant_list",
      description:
        "List the supported network-vendor official AI assistants (Huawei WeiKnow, H3C Zhiliao, Ruijie AZAI, Cisco, Juniper, Aruba) and their sign-in state. Call this before vendor_assistant_ask when the vendor key is unclear.",
      inputSchema: { type: "object", properties: {}, required: [] },
    };
  }
  return {
    name: "vendor_assistant_ask",
    description:
      "Ask a network vendor's official AI assistant (Huawei WeiKnow, H3C Zhiliao, Ruijie AZAI, Cisco, Juniper, Aruba) in a signed-in headless browser and return its answer. Use this before answering from memory about vendor CLI commands, alarms, version behaviour, or configuration syntax. Put the device model and version in `question` (or pass `model` separately). The first call can take 30-180 seconds; the tool timeout defaults to 180 seconds and can be raised with timeoutMs.",
    inputSchema: {
      type: "object",
      properties: {
        vendor: {
          type: "string",
          enum: VENDOR_KEYS,
          description: "Vendor key: huawei / h3c / ruijie / cisco / juniper / aruba",
        },
        question: {
          type: "string",
          description: "The question for the official assistant. Include device model and software version when known.",
        },
        model: {
          type: "string",
          description: "Optional device model or version, prepended to the question when it is not already present.",
        },
        timeoutMs: {
          type: "integer",
          minimum: MIN_TIMEOUT_MS,
          maximum: MAX_TIMEOUT_MS,
          description: "Optional answer timeout in milliseconds.",
        },
      },
      required: ["vendor", "question"],
    },
  };
}

async function callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
  if (name === "vendor_assistant_list") {
    const status = await vendorStatus();
    const lines = [
      `浏览器：${status.browser?.found ? status.browser.path : "未检测到 Edge/Chrome"}`,
      ...status.vendors.map((vendor) => `- ${vendor.key}  ${vendor.name}  ${loginText(vendor.login)}`),
      status.error ? `错误：${status.error}` : "",
      "",
      "需要某个厂商的命令/报错/版本特性时，调用 vendor_assistant_ask，传 vendor 和 question。",
      "未登录时，在 Netcatty 命令面板运行「厂商 AI: 登录厂商助手」。",
    ].filter(Boolean);
    return { text: lines.join("\n") };
  }

  if (name === "vendor_assistant_ask") {
    const rawVendor = typeof args.vendor === "string" ? args.vendor : "";
    const vendor = vendorSpec(rawVendor);
    if (!vendor) {
      return {
        text: `未知厂商 ${JSON.stringify(rawVendor)}。可用：${VENDOR_KEYS.join(", ")}（也接受华为/华三/锐捷/思科/瞻博等别名）。`,
        isError: true,
      };
    }
    let question = typeof args.question === "string" ? args.question.trim() : "";
    if (!question) return { text: "参数错误：question 不能为空", isError: true };
    const model = typeof args.model === "string" ? args.model.trim() : "";
    if (model && !question.toLowerCase().includes(model.toLowerCase())) {
      question = `设备型号：${model}。${question}`;
    }
    const result = await enqueueAsk(() => vendorDriver.ask(vendor.key, question, {
      timeoutMs: timeoutMs(args.timeoutMs),
      ...(profileRoot() ? { profileRoot: profileRoot() } : {}),
      ...(browserPath() ? { browserPath: browserPath() } : {}),
    })) as any;
    const status = String(result?.status || (result?.ok ? "ok" : "error"));
    const answerName = String(result?.name || vendor.name);
    if (result?.ok && String(result?.text || "").trim()) {
      return { text: `【${answerName}】官方回答：\n${String(result.text).trim()}` };
    }
    const hints: Record<string, string> = {
      need_login: "该厂商助手需要登录。请让用户在 Netcatty 命令面板运行「厂商 AI: 登录厂商助手」，完成一次浏览器登录后重试。",
      captcha: "厂商站点要求验证码，请稍后重试。",
      timeout: "厂商助手响应超时，请稍后重试或换一种问法。",
      selector: "厂商页面结构可能改版，需要更新插件里的站点选择器。",
      blocked: "浏览器启动被阻止，请检查 Edge/Chrome 是否可用。",
      no_answer: "厂商助手没有给出有效回答（可能转人工或只回了客套话），请换一种问法。",
      no_assistant: "该厂商没有可用的官方 AI 助手。",
    };
    return {
      text: `【${answerName}】状态：${status}\n${result?.error ? `原因：${result.error}\n` : ""}${hints[status] || "没有拿到厂商回答，请稍后重试。"}`,
      isError: true,
    };
  }

  return { text: `未知工具：${name}`, isError: true };
}

function respond(id: Json, result: unknown): void {
  if (id === undefined || id === null) return;
  const payload = { jsonrpc: "2.0", id, result };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function respondError(id: Json, code: number, message: string): void {
  if (id === undefined || id === null) return;
  const payload = { jsonrpc: "2.0", id, error: { code, message } };
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function handle(request: Request): Promise<void> {
  const id = request.id;
  const method = request.method;
  const params = request.params && typeof request.params === "object" ? request.params : {};
  if (typeof method !== "string" || !method) {
    respondError(id, -32600, "Invalid Request: missing method");
    return;
  }
  if (id === undefined) return; // notification

  if (method === "initialize") {
    const protocolVersion = typeof params.protocolVersion === "string" && params.protocolVersion
      ? params.protocolVersion
      : "2024-11-05";
    respond(id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    });
    return;
  }
  if (method === "ping") {
    respond(id, {});
    return;
  }
  if (method === "tools/list") {
    respond(id, { tools: [toolList("vendor_assistant_list"), toolList("vendor_assistant_ask")] });
    return;
  }
  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    const args = params.arguments && typeof params.arguments === "object"
      ? params.arguments as Record<string, unknown>
      : {};
    if (!name) {
      respondError(id, -32602, "Invalid params: tools/call needs a string name");
      return;
    }
    try {
      const result = await callTool(name, args);
      respond(id, {
        content: [{ type: "text", text: result.text }],
        ...(result.isError ? { isError: true } : {}),
      });
    } catch (error) {
      log(`tool ${name} failed: ${error instanceof Error ? error.stack || error.message : String(error)}`);
      respond(id, {
        content: [{ type: "text", text: `内部错误：${error instanceof Error ? error.message : String(error)}` }],
        isError: true,
      });
    }
    return;
  }
  respondError(id, -32601, `Method not found: ${method}`);
}

function main(): void {
  log(`started pid=${process.pid}`);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    let request: Request;
    try {
      request = JSON.parse(text) as Request;
    } catch (error) {
      respondError(null, -32700, `Parse error: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    void handle(request).catch((error) => {
      log(`handler failed: ${error instanceof Error ? error.stack || error.message : String(error)}`);
    });
  });
  rl.on("close", () => {
    log("stdin closed");
    process.exit(0);
  });
}

main();
