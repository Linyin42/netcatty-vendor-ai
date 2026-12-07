/**
 * Netcatty plugin: vendor official AI assistants as terminal hosts.
 *
 * The browser driver and site selectors are adapted from Netcatty's own
 * GPL-3.0 vendor-assistant implementation (electron/bridges/aiBridge/
 * vendorAssistant). A vendor host behaves like a small line-based chat:
 * whatever the user (or Netcatty's terminal tools) sends is treated as one
 * question; the official answer is written back to the terminal.
 */

import {
  definePlugin,
  type PluginContext,
  type PluginReadableByteStream,
  type PluginWritableByteStream,
} from "@netcatty/plugin-sdk";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import vendorDriver from "./vendor/driver.cjs";
import vendorSpecs from "./vendor/specs.cjs";

// Netcatty launches the advanced plugin runtime with a minimal environment.
// The browser driver needs the Windows user profile and Program Files paths to
// find Edge/Chrome and the vendor sign-in profiles; restore the standard values
// when the host did not pass them through.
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

const PLUGIN_ID = "com.linyin.vendor-ai";
const CONNECTION_ID = `${PLUGIN_ID}.connection`;
const IMPORTER_ID = `${PLUGIN_ID}.importer`;
const SETTING_TIMEOUT = `${PLUGIN_ID}.timeoutMs`;
const SETTING_GROUP = `${PLUGIN_ID}.groupPrefix`;
const SETTING_PROFILE_ROOT = `${PLUGIN_ID}.profileRoot`;
const SETTING_BROWSER_PATH = `${PLUGIN_ID}.browserPath`;

const DEFAULT_TIMEOUT_MS = 180_000;
const MIN_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 600_000;
const MAX_IMPORT_FILE_BYTES = 1024 * 1024;

type VendorConfig = {
  vendor?: string;
  timeoutMs?: number;
};

type VendorSummary = {
  key: string;
  name: string;
  url?: string;
  login?: string;
  dir?: string;
};

type VendorAnswer = {
  ok?: boolean;
  vendor?: string;
  name?: string;
  status?: string;
  text?: string;
  url?: string;
  elapsedMs?: number;
  logged?: boolean;
  error?: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function optionalPositiveInteger(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : undefined;
}

function normalizeConfig(raw: unknown): VendorConfig {
  const value = asRecord(raw);
  const vendor = typeof value.vendor === "string" ? value.vendor.trim() : "";
  return {
    ...(vendor ? { vendor } : {}),
    ...(optionalPositiveInteger(value.timeoutMs) === undefined
      ? {}
      : { timeoutMs: optionalPositiveInteger(value.timeoutMs) }),
  };
}

async function readStringSetting(context: PluginContext, id: string): Promise<string | undefined> {
  try {
    const value = await context.settings.get<unknown>(id);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

async function readNumberSetting(context: PluginContext, id: string): Promise<number | undefined> {
  try {
    const value = await context.settings.get<unknown>(id);
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
  } catch {
    return undefined;
  }
}

function resolveVendor(raw: unknown): { key: string; name: string } | undefined {
  const spec = vendorSpecs.resolve(String(raw ?? ""));
  if (!spec) return undefined;
  return { key: String(spec.key), name: String(spec.name) };
}

function vendorList(): VendorSummary[] {
  return (vendorSpecs.VENDORS as VendorSummary[]).map((spec) => ({
    key: spec.key,
    name: spec.name,
    url: spec.url,
  }));
}

function loginText(login: string | undefined): string {
  if (login === "logged") return "已登录";
  if (login === "unknown") return "未确认（可能需要登录）";
  return "未登录";
}

async function vendorStatus(
  context: PluginContext,
  options: { profileRoot?: string; browserPath?: string } = {},
): Promise<{ ok: boolean; vendors: VendorSummary[]; browser?: { path?: string | null; found?: boolean }; error?: string }> {
  try {
    const status = await vendorDriver.status(options);
    return {
      ok: Boolean(status?.ok),
      vendors: Array.isArray(status?.vendors) ? status.vendors : vendorList(),
      browser: status?.browser,
    };
  } catch (error) {
    context.logger.warn?.(`vendor-ai status failed: ${String(error)}`);
    return {
      ok: false,
      vendors: vendorList(),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function selectVendor(
  context: PluginContext,
  title: string,
  options: { profileRoot?: string; browserPath?: string } = {},
): Promise<string | undefined> {
  const status = await vendorStatus(context, options);
  const items = status.vendors.map((vendor) => ({
    id: vendor.key,
    label: vendor.name,
    description: loginText(vendor.login),
  }));
  if (items.length === 0) return undefined;
  const selected = await context.ui.quickPick(title, items);
  return selected || undefined;
}

// One browser/profile at a time, across every open vendor host.
let vendorTail: Promise<unknown> = Promise.resolve();
function enqueueVendor<T>(task: () => Promise<T>): Promise<T> {
  const run = vendorTail.then(task, task);
  vendorTail = run.then(() => undefined, () => undefined);
  return run;
}

function statusHint(status: string | undefined, name: string): string {
  switch (status) {
    case "need_login":
      return `需要登录 ${name}。请在本会话输入 /login，或在命令面板运行「厂商 AI: 登录厂商助手」。`;
    case "captcha":
      return "厂商站点要求验证码，请稍后重试，或改用大模型/联网检索。";
    case "timeout":
      return "厂商助手响应超时，请稍后重试或换一种问法。";
    case "selector":
      return "厂商页面结构可能改版，插件需要更新选择器。";
    case "blocked":
      return "浏览器启动被阻止，请检查 Edge/Chrome 是否可用。";
    case "no_answer":
      return "厂商助手没有给出有效回答（可能转人工或只回了客套话），请换一种问法。";
    case "no_assistant":
      return "这个厂商没有可用的官方 AI 助手。";
    default:
      return "没有拿到厂商回答，请稍后重试。";
  }
}

class VendorSession {
  readonly id: string;
  private readonly context: PluginContext;
  private readonly output: PluginWritableByteStream;
  private readonly input: PluginReadableByteStream;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder("utf-8");
  private readonly timeoutMs: number;
  private readonly profileRoot?: string;
  private readonly browserPath?: string;
  private vendor: string;
  private vendorName: string;
  private status: "connecting" | "connected" | "closed" | "error" = "connecting";
  private message = "";
  private closed = false;
  private outputEnded = false;
  private outputChain: Promise<void> = Promise.resolve();
  private line = "";
  private skipLf = false;
  private escapeMode: "none" | "esc" | "csi" = "none";
  private busy = false;
  private queue: string[] = [];

  constructor(options: {
    id: string;
    context: PluginContext;
    vendor: string;
    vendorName: string;
    timeoutMs: number;
    profileRoot?: string;
    browserPath?: string;
    output: PluginWritableByteStream;
    input: PluginReadableByteStream;
  }) {
    this.id = options.id;
    this.context = options.context;
    this.vendor = options.vendor;
    this.vendorName = options.vendorName;
    this.timeoutMs = options.timeoutMs;
    this.profileRoot = options.profileRoot;
    this.browserPath = options.browserPath;
    this.output = options.output;
    this.input = options.input;
  }

  getStatus(): { status: typeof this.status; message?: string; retryable?: boolean } {
    return {
      status: this.status,
      ...(this.message ? { message: this.message } : {}),
      ...(this.status === "error" ? { retryable: true } : {}),
    };
  }

  async start(): Promise<void> {
    this.publishTitle();
    await this.writeBanner();
    this.status = "connected";
    this.pumpInput();
  }

  private publishTitle(): void {
    const title = `厂商 AI / ${this.vendorName}`.replace(/[\u0000-\u001f\u007f]/gu, " ").slice(0, 200);
    this.write(`\u001b]0;${title}\u0007`);
  }

  private async writeBanner(): Promise<void> {
    const status = await vendorStatus(this.context, {
      profileRoot: this.profileRoot,
      browserPath: this.browserPath,
    });
    const vendor = status.vendors.find((item) => item.key === this.vendor);
    const login = vendor?.login;
    const browser = status.browser?.found ? "可用" : "未检测到 Edge/Chrome";
    const lines = [
      "============================================================",
      `厂商官方 AI 助手：${this.vendorName} (${this.vendor})`,
      "直接输入问题，回车发送。回答来自厂商官方站点，不是大模型记忆。",
      "命令：/help 帮助  /status 登录态  /login 打开登录窗口  /vendor <key> 切换厂商  /clear 清屏  /exit 退出",
      `登录态：${loginText(login)}    浏览器：${browser}`,
      "首次使用请先输入 /login 登录；登录态会长期复用。",
      "============================================================",
    ];
    this.write(`\r\n${lines.join("\r\n")}\r\n`);
    this.prompt();
  }

  private prompt(): void {
    if (this.closed) return;
    this.write(`[${this.vendor}] vendor-ai> `);
  }

  private write(text: string): void {
    if (!text || this.closed || this.outputEnded) return;
    this.outputChain = this.outputChain
      .then(() => this.output.write(this.encoder.encode(text)))
      .catch((error) => this.fail(error));
  }

  private pumpInput(): void {
    void (async () => {
      try {
        for (;;) {
          const chunk = await this.input.read();
          if (chunk === null) break;
          if (this.closed) break;
          const text = this.decoder.decode(chunk, { stream: true });
          for (const char of text) this.onChar(char);
        }
        const rest = this.decoder.decode();
        for (const char of rest) this.onChar(char);
      } catch (error) {
        this.fail(error);
        return;
      }
      if (!this.closed) this.close("输入流已关闭");
    })();
  }

  private onChar(char: string): void {
    if (this.closed) return;
    if (this.escapeMode === "esc") {
      this.escapeMode = char === "[" ? "csi" : "none";
      return;
    }
    if (this.escapeMode === "csi") {
      // CSI ends at a byte in @..~; bracketed-paste markers are dropped too.
      if (char >= "@" && char <= "~") this.escapeMode = "none";
      return;
    }
    if (char === "\u001b") {
      this.escapeMode = "esc";
      return;
    }
    if (char === "\r") {
      this.skipLf = true;
      this.submitLine();
      return;
    }
    if (char === "\n") {
      if (this.skipLf) {
        this.skipLf = false;
        return;
      }
      this.submitLine();
      return;
    }
    this.skipLf = false;
    if (char === "\u007f" || char === "\b") {
      if (this.line.length > 0) {
        this.line = Array.from(this.line).slice(0, -1).join("");
        this.write("\b \b");
      }
      return;
    }
    if (char === "\u0003") {
      this.line = "";
      this.write("^C\r\n");
      this.prompt();
      return;
    }
    if (char === "\u0004") {
      this.close("用户退出");
      return;
    }
    if (char === "\t") {
      this.line += "  ";
      this.write("  ");
      return;
    }
    if (char < " " || char === "\u007f") return;
    this.line += char;
    this.write(char);
  }

  private submitLine(): void {
    const line = this.line.trim();
    this.line = "";
    this.write("\r\n");
    if (!line) {
      this.prompt();
      return;
    }
    if (this.busy) {
      if (this.queue.length < 8) this.queue.push(line);
      this.write("正在查询上一条问题；这条已排队。\r\n");
      return;
    }
    void this.handleLine(line);
  }

  private async handleLine(line: string): Promise<void> {
    if (line.startsWith("/")) {
      await this.handleCommand(line);
    } else {
      await this.ask(line);
    }
    if (!this.closed && !this.busy && this.queue.length > 0) {
      const next = this.queue.shift()!;
      await this.handleLine(next);
    }
  }

  private async handleCommand(line: string): Promise<void> {
    const [command, ...rest] = line.split(/\s+/u);
    const arg = rest.join(" ").trim();
    if (command === "/help") {
      this.write([
        "命令：",
        "  /help                 显示本帮助",
        "  /status               查看六家厂商的登录态与浏览器",
        "  /login                打开可见浏览器，登录当前厂商",
        "  /vendor <key>         切换厂商（huawei/h3c/ruijie/cisco/juniper/aruba）",
        "  /clear                清屏",
        "  /exit                 关闭会话",
        "直接输入其它文字，就是向当前厂商官方 AI 提问。",
        "",
      ].join("\r\n"));
      this.prompt();
      return;
    }
    if (command === "/status") {
      const status = await vendorStatus(this.context, {
        profileRoot: this.profileRoot,
        browserPath: this.browserPath,
      });
      const lines = [
        `浏览器：${status.browser?.found ? status.browser.path : "未检测到 Edge/Chrome"}`,
        ...status.vendors.map((vendor) => `  ${vendor.key.padEnd(8)} ${vendor.name}  ${loginText(vendor.login)}`),
        status.error ? `错误：${status.error}` : "",
        "",
      ].filter(Boolean);
      this.write(`${lines.join("\r\n")}\r\n`);
      this.prompt();
      return;
    }
    if (command === "/login") {
      this.busy = true;
      this.write(`正在打开 ${this.vendorName} 的登录窗口，请在浏览器里完成登录（最多 10 分钟）...\r\n`);
      let result: VendorAnswer;
      try {
        result = await enqueueVendor(() => vendorDriver.openLogin(this.vendor, {
          timeoutMs: 600_000,
          ...(this.profileRoot ? { profileRoot: this.profileRoot } : {}),
          ...(this.browserPath ? { browserPath: this.browserPath } : {}),
        })) as VendorAnswer;
      } catch (error) {
        result = { ok: false, status: "error", error: error instanceof Error ? error.message : String(error) };
      }
      this.busy = false;
      if (result.ok || result.logged) {
        this.write(`登录完成：${result.name || this.vendorName}\r\n`);
      } else {
        this.write(`未确认到登录：${result.error || result.status || "未知原因"}\r\n`);
      }
      this.prompt();
      return;
    }
    if (command === "/vendor") {
      const resolved = resolveVendor(arg);
      if (!resolved) {
        this.write(`未知厂商：${arg || "(空)"}。可用：${vendorList().map((v) => v.key).join(", ")}\r\n`);
      } else {
        this.vendor = resolved.key;
        this.vendorName = resolved.name;
        this.publishTitle();
        this.write(`已切换到：${resolved.name} (${resolved.key})\r\n`);
      }
      this.prompt();
      return;
    }
    if (command === "/clear") {
      this.write("\u001b[2J\u001b[H");
      this.prompt();
      return;
    }
    if (command === "/exit") {
      this.close("用户退出");
      return;
    }
    this.write(`未知命令：${command}。输入 /help 查看帮助。\r\n`);
    this.prompt();
  }

  private async ask(question: string): Promise<void> {
    this.busy = true;
    this.write(`\r\n正在查询 ${this.vendorName}...（首次可能 30-180 秒，请稍候）\r\n`);
    let result: VendorAnswer;
    try {
      result = await enqueueVendor(() => vendorDriver.ask(this.vendor, question, {
        timeoutMs: this.timeoutMs,
        ...(this.profileRoot ? { profileRoot: this.profileRoot } : {}),
      })) as VendorAnswer;
    } catch (error) {
      result = { ok: false, status: "error", error: error instanceof Error ? error.message : String(error) };
    }
    this.busy = false;
    if (this.closed) return;
    const name = result.name || this.vendorName;
    if (result.ok && (result.text || "").trim()) {
      this.write(`\r\n【${name}】\r\n${result.text.trim()}\r\n`);
    } else {
      const status = String(result.status || "error");
      this.write(`\r\n【${name}】状态：${status}\r\n`);
      if (result.error) this.write(`原因：${result.error}\r\n`);
      this.write(`${statusHint(status, name)}\r\n`);
    }
    this.prompt();
  }

  private fail(error: unknown): void {
    if (this.closed && this.status === "error") return;
    const message = error instanceof Error ? error.message : String(error);
    this.status = "error";
    this.message = message;
    this.context.logger.error(`vendor-ai session failed: ${message}`);
    this.close(message, true);
  }

  close(reason = "closed by user", endOutput = true): void {
    if (this.closed) return;
    this.closed = true;
    if (this.status !== "error" && this.status !== "closed") {
      this.status = "closed";
      this.message = reason;
    }
    if (endOutput) void this.endOutput();
  }

  private async endOutput(): Promise<void> {
    if (this.outputEnded) return;
    this.outputEnded = true;
    try {
      await this.outputChain;
    } catch {
      // The failure path already updated the session state.
    }
    try {
      await this.output.end();
    } catch {
      // The host may have already disposed the session.
    }
  }

  async reconnect(): Promise<void> {
    if (this.closed) return;
    this.line = "";
    this.queue = [];
    this.busy = false;
    this.publishTitle();
    await this.writeBanner();
  }

  signal(signal: string): void {
    if (this.closed) return;
    if (signal === "interrupt" || signal === "break") {
      this.line = "";
      this.write("^C\r\n");
      this.prompt();
    } else if (signal === "terminate" || signal === "kill") {
      this.close(`signal: ${signal}`);
    }
  }
}

const sessions = new Map<string, VendorSession>();

export default definePlugin({
  activate(context) {
    context.subscriptions.add(context.providers.register(CONNECTION_ID, "connection", {
      validateConfiguration(invocation) {
        const config = normalizeConfig(invocation.payload.configuration);
        const issues: Array<{ path?: string; severity: "warning" | "error"; message: string }> = [];
        if (config.vendor && !resolveVendor(config.vendor)) {
          issues.push({ path: "vendor", severity: "error", message: "不支持的厂商；可用 huawei/h3c/ruijie/cisco/juniper/aruba" });
        }
        if (config.timeoutMs !== undefined && (config.timeoutMs < MIN_TIMEOUT_MS || config.timeoutMs > MAX_TIMEOUT_MS)) {
          issues.push({ path: "timeoutMs", severity: "error", message: `timeoutMs 必须在 ${MIN_TIMEOUT_MS}-${MAX_TIMEOUT_MS} 之间` });
        }
        return { valid: issues.every((issue) => issue.severity !== "error"), issues };
      },

      async probe(invocation) {
        try {
          const config = normalizeConfig(invocation.payload.configuration);
          const profileRoot = (await readStringSetting(context, SETTING_PROFILE_ROOT)) || undefined;
          const browserPath = (await readStringSetting(context, SETTING_BROWSER_PATH)) || undefined;
          const status = await vendorStatus(context, { profileRoot, browserPath });
          const vendor = config.vendor ? resolveVendor(config.vendor) : undefined;
          const login = vendor
            ? status.vendors.find((item) => item.key === vendor.key)?.login
            : undefined;
          return {
            available: Boolean(status.browser?.found),
            message: status.browser?.found
              ? `浏览器可用；${vendor ? `${vendor.name} ${loginText(login)}` : "未指定厂商"}`
              : "未检测到 Edge/Chrome",
            capabilities: { vendors: status.vendors.length } as any,
          };
        } catch (error) {
          return { available: false, message: error instanceof Error ? error.message : String(error) };
        }
      },

      async open(invocation) {
        const config = normalizeConfig(invocation.payload.configuration);
        const profileRoot = (await readStringSetting(context, SETTING_PROFILE_ROOT)) || undefined;
        const browserPath = (await readStringSetting(context, SETTING_BROWSER_PATH)) || undefined;
        let vendor = config.vendor ? resolveVendor(config.vendor) : undefined;
        if (!vendor) {
          const selected = await selectVendor(context, "选择厂商官方 AI 助手", { profileRoot, browserPath });
          if (!selected) throw new Error("未选择厂商 AI 助手");
          vendor = resolveVendor(selected);
        }
        if (!vendor) throw new Error("厂商 AI 助手不存在");
        const configuredTimeout = config.timeoutMs ?? (await readNumberSetting(context, SETTING_TIMEOUT));
        const timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, configuredTimeout ?? DEFAULT_TIMEOUT_MS));
        const id = randomUUID();
        const output = invocation.output as PluginWritableByteStream;
        const input = await invocation.input as PluginReadableByteStream;
        const session = new VendorSession({
          id,
          context,
          vendor: vendor.key,
          vendorName: vendor.name,
          timeoutMs,
          profileRoot,
          browserPath,
          output,
          input,
        });
        sessions.set(id, session);
        try {
          await session.start();
        } catch (error) {
          sessions.delete(id);
          session.close("连接失败");
          throw error;
        }
        return { connectionId: id, status: "connected" };
      },

      resize() {
        return null;
      },

      signal(invocation) {
        sessions.get(invocation.payload.connectionId)?.signal(invocation.payload.signal);
        return null;
      },

      async reconnect(invocation) {
        await sessions.get(invocation.payload.connectionId)?.reconnect();
        return null;
      },

      async close(invocation) {
        const session = sessions.get(invocation.payload.connectionId);
        sessions.delete(invocation.payload.connectionId);
        session?.close("closed by user");
        return null;
      },

      getStatus(invocation) {
        return sessions.get(invocation.payload.connectionId)?.getStatus() ?? { status: "closed" };
      },
    }));

    context.subscriptions.add(context.providers.register(IMPORTER_ID, "importer", {
      detect() {
        return { confidence: 1, format: "vendor-ai", reason: "导入六家厂商官方 AI 助手主机" };
      },

      async parse(invocation) {
        const input = await invocation.input as PluginReadableByteStream;
        let bytes = 0;
        const decoder = new TextDecoder("utf-8");
        try {
          for (;;) {
            const chunk = await input.read();
            if (chunk === null) break;
            bytes += chunk.byteLength;
            decoder.decode(chunk, { stream: true });
            if (bytes > MAX_IMPORT_FILE_BYTES) {
              input.cancel();
              break;
            }
          }
          decoder.decode();
        } catch {
          // The token file is optional; a missing file is fine.
        }

        const profileRoot = (await readStringSetting(context, SETTING_PROFILE_ROOT)) || undefined;
        const browserPath = (await readStringSetting(context, SETTING_BROWSER_PATH)) || undefined;
        const groupPrefix = (await readStringSetting(context, SETTING_GROUP)) || "厂商 AI";
        const status = await vendorStatus(context, { profileRoot, browserPath });
        const vendors = status.vendors.length > 0 ? status.vendors : vendorList();

        const encoder = new TextEncoder();
        const writeRecord = async (record: unknown) => {
          await invocation.output.write(encoder.encode(`${JSON.stringify(record)}\n`));
        };
        await writeRecord({ type: "progress", completed: 0, total: 2, message: "正在生成厂商 AI 主机..." });

        for (const vendor of vendors) {
          await writeRecord({
            type: "draft",
            draft: {
              kind: "host",
              value: {
                label: `厂商 AI: ${vendor.name}`,
                group: groupPrefix,
                protocol: `plugin:${CONNECTION_ID}`,
                pluginConnection: {
                  providerId: CONNECTION_ID,
                  configuration: { vendor: vendor.key },
                },
                deviceType: "network",
                tags: ["厂商AI", vendor.key],
                notes: [
                  `这是 ${vendor.name} 的官方 AI 助手（通过浏览器访问厂商官网）。`,
                  "用法：在终端里直接输入问题并回车；回答来自厂商官方 AI，不是大模型记忆。",
                  "首次使用：输入 /login，或在命令面板运行「厂商 AI: 登录厂商助手」。",
                  "输入 /help 查看 /status /login /vendor /clear /exit 等命令。",
                  "适合查厂商命令语法、报错含义、版本特性和配置步骤。",
                ].join("\n"),
              },
            },
          });
        }

        await writeRecord({
          type: "progress",
          completed: 2,
          total: 2,
          message: `已生成 ${vendors.length} 个厂商 AI 主机`,
        });
        await invocation.output.end();
        return { parsed: vendors.length, warnings: status.ok ? 0 : 1, errors: 0 };
      },
    }));

    context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.login`, async () => {
      const profileRoot = (await readStringSetting(context, SETTING_PROFILE_ROOT)) || undefined;
      const browserPath = (await readStringSetting(context, SETTING_BROWSER_PATH)) || undefined;
      const selected = await selectVendor(context, "选择要登录的厂商助手", { profileRoot, browserPath });
      if (!selected) return null;
      const vendor = resolveVendor(selected);
      if (!vendor) return null;
      let result: VendorAnswer;
      try {
        result = await enqueueVendor(() => vendorDriver.openLogin(vendor.key, {
          timeoutMs: 150_000,
          headless: false,
          ...(profileRoot ? { profileRoot } : {}),
          ...(browserPath ? { browserPath } : {}),
        })) as VendorAnswer;
      } catch (error) {
        result = { ok: false, status: "error", error: error instanceof Error ? error.message : String(error) };
      }
      const message = result.ok || result.logged
        ? `已确认登录：${result.name || vendor.name}`
        : `未确认到登录：${result.error || result.status || "未知原因"}\n如果登录需要更长时间，请在该厂商的终端会话里输入 /login。`;
      await context.ui.quickPick("厂商 AI 登录", [{ id: "ok", label: message }]).catch(() => undefined);
      return null;
    }));

    context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.status`, async () => {
      const profileRoot = (await readStringSetting(context, SETTING_PROFILE_ROOT)) || undefined;
      const browserPath = (await readStringSetting(context, SETTING_BROWSER_PATH)) || undefined;
      const status = await vendorStatus(context, { profileRoot, browserPath });
      const items = status.vendors.map((vendor) => ({
        id: vendor.key,
        label: `${vendor.name} (${vendor.key})`,
        description: loginText(vendor.login),
      }));
      if (status.browser) {
        items.unshift({
          id: "__browser__",
          label: `浏览器：${status.browser.found ? status.browser.path : "未检测到 Edge/Chrome"}`,
          description: "点击关闭",
        });
      }
      if (status.error) {
        items.unshift({ id: "__error__", label: `状态读取失败：${status.error}`, description: "点击关闭" });
      }
      await context.ui.quickPick("厂商 AI 助手登录状态", items).catch(() => undefined);
      return null;
    }));

    context.logger.info("Vendor AI plugin activated");
  },

  deactivate() {
    for (const session of sessions.values()) session.close("plugin deactivated");
    sessions.clear();
  },
});
