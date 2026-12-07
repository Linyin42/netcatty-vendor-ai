/**
 * Netcatty plugin: install and manage the vendor AI MCP tools for apiAI.
 *
 * The actual AI tools run in a separate stdio MCP server
 * (dist/vendor-ai-mcp.cjs) so they work in the background, without a Netcatty
 * terminal. This plugin only provides the login/status commands and writes the
 * MCP client entry into DSH's cordis.patch.yml.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  definePlugin,
  type PluginContext,
} from "@netcatty/plugin-sdk";
import vendorDriver from "./vendor/driver.cjs";
import vendorSpecs from "./vendor/specs.cjs";

const PLUGIN_ID = "com.linyin.vendor-ai";
const SETTING_PROFILE_ROOT = `${PLUGIN_ID}.profileRoot`;
const SETTING_BROWSER_PATH = `${PLUGIN_ID}.browserPath`;
const SETTING_NODE_PATH = `${PLUGIN_ID}.nodePath`;
const SETTING_DSH_CONFIG = `${PLUGIN_ID}.dshConfigPath`;
const DSH_BLOCK_ID = "mcp-vendor-ai";
const DSH_SERVER_NAME = "vendor_ai";

type VendorSummary = {
  key: string;
  name: string;
  login?: string;
};

// See src/mcp.ts: restore the Windows paths a minimal plugin/DSH environment
// may omit, so the browser driver can find Edge/Chrome and the profiles.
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

async function readStringSetting(context: PluginContext, id: string): Promise<string | undefined> {
  try {
    const value = await context.settings.get<unknown>(id);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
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

async function vendorStatus(
  context: PluginContext,
  options: { profileRoot?: string; browserPath?: string } = {},
): Promise<{ ok: boolean; vendors: VendorSummary[]; browser?: { path?: string | null; found?: boolean }; error?: string }> {
  try {
    const status = await vendorDriver.status(options);
    const vendors = Array.isArray(status?.vendors)
      ? status.vendors.map((vendor: any) => ({
        key: String(vendor.key),
        name: String(vendor.name),
        login: String(vendor.login || "missing"),
      }))
      : [];
    return { ok: Boolean(status?.ok), vendors, browser: status?.browser };
  } catch (error) {
    context.logger.warn?.(`vendor-ai status failed: ${String(error)}`);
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

async function selectVendor(
  context: PluginContext,
  title: string,
  options: { profileRoot?: string; browserPath?: string } = {},
): Promise<string | undefined> {
  const status = await vendorStatus(context, options);
  const selected = await context.ui.quickPick(
    title,
    status.vendors.map((vendor) => ({
      id: vendor.key,
      label: vendor.name,
      description: loginText(vendor.login),
    })),
  );
  return selected || undefined;
}

function serverPath(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "vendor-ai-mcp.cjs");
}

function findNodeSync(context: PluginContext, configured?: string): string {
  const explicit = (configured || process.env.NODE_EXE || "").trim();
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = [
    process.env.NODE_EXE,
    path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "nodejs", "node.exe"),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "nodejs", "node.exe") : undefined,
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  try {
    const output = execFileSync("where.exe", ["node"], { encoding: "utf8", timeout: 4000, windowsHide: true });
    const first = output.split(/\r?\n/u).map((line) => line.trim()).find(Boolean);
    if (first) return first;
  } catch (error) {
    context.logger.warn?.(`vendor-ai could not find Node.js: ${String(error)}`);
  }
  return "node";
}

function dshConfigPaths(configured?: string): string[] {
  const explicit = (configured || "").trim();
  if (explicit) return [explicit];
  const home = process.env.USERPROFILE || os.homedir();
  // DSH NEXT desktop keeps its MCP servers in the Electron-managed desktop
  // profile (same file as mcp-aiterminal / mcp-siyuan), while DSH CLI uses the
  // top-level patch layer. Write both so apiAI sees the tools in either mode.
  const desktop = path.join(home, ".dsh", "profiles", "desktop", "cordis.patch.yml");
  const top = path.join(home, ".dsh", "cordis.patch.yml");
  const paths: string[] = [];
  if (fs.existsSync(desktop)) paths.push(desktop);
  if (fs.existsSync(top)) paths.push(top);
  return paths.length ? paths : [top];
}

function yamlQuote(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

function buildDshBlock(node: string, server: string, cwd: string): string {
  return [
    "- insert:",
    `    - id: ${DSH_BLOCK_ID}`,
    "      name: '@deepseek-ai/dsh-mcp-client'",
    "      config:",
    `        serverName: ${DSH_SERVER_NAME}`,
    "        transport: stdio",
    `        command: ${yamlQuote(node)}`,
    "        args:",
    `          - ${yamlQuote(server)}`,
    `        cwd: ${yamlQuote(cwd)}`,
    "        toolCallTimeoutMs: 300000",
    "        failOnStartupError: true",
  ].join("\n");
}

function findDshBlock(lines: string[]): [number, number] | null {
  const target = `    - id: ${DSH_BLOCK_ID}`;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trimEnd() !== target) continue;
    // Walk up to the owning top-level "- insert:" entry. Scanning forward
    // from every "- " line would match a neighbouring MCP block whose 16-line
    // window happens to contain our id, and overwrite that block instead.
    let start = i;
    while (start > 0 && !lines[start].startsWith("- ")) start -= 1;
    if (!lines[start].startsWith("- ")) continue;
    let end = lines.length;
    for (let j = start + 1; j < lines.length; j += 1) {
      if (lines[j].startsWith("- ") || lines[j].startsWith("#")) {
        end = j;
        break;
      }
    }
    return [start, end];
  }
  return null;
}

type DshWriteResult = { path: string; action: string; backup?: string };

function writeDshConfig(
  context: PluginContext,
  configPath: string,
  block: string,
): DshWriteResult {
  const exists = fs.existsSync(configPath);
  const original = exists ? fs.readFileSync(configPath, "utf8") : "";
  const lines = original.split(/\r?\n/u);
  const hit = findDshBlock(lines);
  let next: string;
  let action: string;
  if (hit) {
    const [start, end] = hit;
    lines.splice(start, end - start, ...block.split("\n"));
    next = lines.join("\n");
    action = "已更新";
  } else {
    const suffix = original && !original.endsWith("\n") ? "\n" : "";
    next = `${original}${suffix}${block}\n`;
    action = "已添加";
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let backup: string | undefined;
  if (exists) {
    const stamp = new Date().toISOString().replace(/[-:T.Z]/gu, "").slice(0, 14);
    backup = `${configPath}.bak-${stamp}`;
    fs.copyFileSync(configPath, backup);
  }
  fs.writeFileSync(configPath, next, "utf8");
  context.logger.info(`vendor-ai ${action} DSH MCP config at ${configPath}`);
  return { path: configPath, action, backup };
}

function writeDshBlock(
  context: PluginContext,
  block: string,
  configured?: string,
): DshWriteResult[] {
  return dshConfigPaths(configured).map((configPath) => writeDshConfig(context, configPath, block));
}

function removeDshBlock(
  context: PluginContext,
  configured?: string,
): { path: string; removed: boolean; backup?: string }[] {
  return dshConfigPaths(configured).map((configPath) => {
    if (!fs.existsSync(configPath)) return { path: configPath, removed: false };
    const original = fs.readFileSync(configPath, "utf8");
    const lines = original.split(/\r?\n/u);
    const hit = findDshBlock(lines);
    if (!hit) return { path: configPath, removed: false };
    const [start, end] = hit;
    lines.splice(start, end - start);
    const stamp = new Date().toISOString().replace(/[-:T.Z]/gu, "").slice(0, 14);
    const backup = `${configPath}.bak-${stamp}`;
    fs.copyFileSync(configPath, backup);
    fs.writeFileSync(configPath, lines.join("\n"), "utf8");
    context.logger.info(`vendor-ai removed DSH MCP config from ${configPath}`);
    return { path: configPath, removed: true, backup };
  });
}

export default definePlugin({
  activate(context) {
    context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.login`, async () => {
      const profileRoot = (await readStringSetting(context, SETTING_PROFILE_ROOT)) || undefined;
      const browserPath = (await readStringSetting(context, SETTING_BROWSER_PATH)) || undefined;
      const selected = await selectVendor(context, "选择要登录的厂商助手", { profileRoot, browserPath });
      if (!selected) return null;
      const vendor = resolveVendor(selected);
      if (!vendor) return null;
      let result: any;
      try {
        result = await vendorDriver.openLogin(vendor.key, {
          timeoutMs: 150_000,
          headless: false,
          ...(profileRoot ? { profileRoot } : {}),
          ...(browserPath ? { browserPath } : {}),
        });
      } catch (error) {
        result = { ok: false, status: "error", error: error instanceof Error ? error.message : String(error) };
      }
      const message = result?.ok || result?.logged
        ? `已确认登录：${result.name || vendor.name}`
        : `未确认到登录：${result?.error || result?.status || "未知原因"}\n如果登录需要更长时间，可在终端外重新运行本命令。`;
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

    context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.install-dsh`, async () => {
      const server = serverPath();
      if (!fs.existsSync(server)) {
        await context.ui.quickPick("厂商 AI MCP 安装失败", [
          { id: "error", label: `找不到 MCP server：${server}\n请重新安装插件。` },
        ]).catch(() => undefined);
        return null;
      }
      const configuredNode = (await readStringSetting(context, SETTING_NODE_PATH)) || undefined;
      const configuredConfig = (await readStringSetting(context, SETTING_DSH_CONFIG)) || undefined;
      const node = findNodeSync(context, configuredNode);
      const block = buildDshBlock(node, server, path.dirname(server));
      let result: ReturnType<typeof writeDshBlock>;
      try {
        result = writeDshBlock(context, block, configuredConfig);
      } catch (error) {
        await context.ui.quickPick("厂商 AI MCP 安装失败", [
          { id: "error", label: error instanceof Error ? error.message : String(error) },
        ]).catch(() => undefined);
        return null;
      }
      const lines = result.map((item) => `- ${item.action}：${item.path}`);
      await context.ui.quickPick("厂商 AI MCP 已写入 DSH", [
        {
          id: "ok",
          label: `${lines.join("\n")}\n请重启 DSH 或新开一个会话，apiAI 会看到 mcp__vendor_ai__vendor_assistant_ask / vendor_assistant_list。`,
          description: `Node: ${node}`,
        },
      ]).catch(() => undefined);
      return null;
    }));

    context.subscriptions.add(context.commands.registerCommand(`${PLUGIN_ID}.remove-dsh`, async () => {
      const configuredConfig = (await readStringSetting(context, SETTING_DSH_CONFIG)) || undefined;
      let result: ReturnType<typeof removeDshBlock>;
      try {
        result = removeDshBlock(context, configuredConfig);
      } catch (error) {
        await context.ui.quickPick("厂商 AI MCP 移除失败", [
          { id: "error", label: error instanceof Error ? error.message : String(error) },
        ]).catch(() => undefined);
        return null;
      }
      const lines = result.map((item) => item.removed
        ? `- 已移除：${item.path}`
        : `- 未找到 ${DSH_BLOCK_ID}：${item.path}`);
      await context.ui.quickPick("厂商 AI MCP", [
        {
          id: "ok",
          label: `${lines.join("\n")}\n请重启 DSH 或新开会话。`,
        },
      ]).catch(() => undefined);
      return null;
    }));

    context.logger.info("Vendor AI MCP plugin activated");
  },

  deactivate() {
    // No background sessions are owned by the plugin process.
  },
});
