/**
 * Small, reversible Netcatty renderer patch that makes global/serial Catty
 * sessions see plugin-provided global AI tools. Netcatty 1.2.x only feeds
 * plugin tools into plugin-view sidebars; the vendor AI must also work from a
 * normal terminal or serial COM session.
 *
 * The patch:
 *  - appends a poller to the AI panel chunk that mirrors global plugin tools
 *    from getPluginAiSidebarState() into globalThis.__netcattyVendorTools;
 *  - makes globalAgentRuntime append those tools to every Catty tool set;
 *  - adds one short system-prompt rule telling Catty to use
 *    vendor_assistant_ask for vendor/model questions, including read-only
 *    serial sessions.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginContext } from "@netcatty/plugin-sdk";

const GLOBAL_PREFIX = "globalAgentRuntime-";
const PANEL_PREFIX = "AIChatSidePanel-";
const GLOBAL_MARKER = "__netcattyVendorTools";
const PANEL_MARKER = "__netcattyVendorToolsPoller";
const GLOBAL_ANCHOR = "pluginTools:i.pluginContext?.tools";
const PROMPT_ANCHOR = "## Guidelines\n\n1. **Plan before acting.**";
const PROMPT_RULE_MARKER = "Vendor and serial/console sessions";
const PROMPT_RULE = "## Guidelines\n\n0. **Vendor and serial/console sessions.** For Huawei/H3C/Ruijie/Cisco/Juniper/Aruba device model, CLI command, alarm or version questions, call vendor_assistant_ask first. On a serial/console session, use console_execute (sessionId + command) to send commands and read the screen; terminal_execute may reject serial sessions. Use terminal_poll when you only need to observe. terminal_execute is fine for normal SSH/local terminals.\n\n1. **Plan before acting.**";
const OLD_PROMPT_RULE = "## Guidelines\n\n0. **Vendor and read-only sessions.** For Huawei/H3C/Ruijie/Cisco/Juniper/Aruba device model, CLI command, alarm or version questions, call vendor_assistant_ask first. On a read-only serial/console session, do not try to send commands with terminal_execute; use terminal_poll to read visible output and ask the user to type commands suggested by the vendor AI. vendor_assistant_ask is read-only and needs no writable terminal.\n\n1. **Plan before acting.**";

const PANEL_POLLER = `
// ${PANEL_MARKER}
;(()=>{const t=async()=>{try{const s=await window.netcatty?.getPluginAiSidebarState?.();const a=Array.isArray(s?.tools)?s.tools.filter(x=>!x.viewId&&String(x.pluginId||"").startsWith("com.linyin.vendor-ai")):[];globalThis.__netcattyVendorTools=a;}catch{}};void t();setInterval(t,1500);})();
`;

export type CattyPatchResult = {
  ok: boolean;
  already?: boolean;
  error?: string;
  detail?: string;
};

function assetsDirectory(): string | null {
  const candidates = [
    path.join(path.dirname(process.execPath), "resources", "app.asar.unpacked", "dist", "assets"),
    "C:\\Program Files\\Netcatty\\resources\\app.asar.unpacked\\dist\\assets",
  ];
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      // try next
    }
  }
  return null;
}

function findAsset(dir: string, prefix: string): string | null {
  try {
    return fs.readdirSync(dir).find((name) => name.startsWith(prefix) && name.endsWith(".js")) ?? null;
  } catch {
    return null;
  }
}

function patchGlobal(text: string): string {
  let next = text;
  if (!next.includes(GLOBAL_MARKER)) {
    if (!next.includes(GLOBAL_ANCHOR)) throw new Error(`找不到 globalAgentRuntime 锚点 ${GLOBAL_ANCHOR}`);
    next = next.replace(
      GLOBAL_ANCHOR,
      "pluginTools:[...(i.pluginContext?.tools??[]),...(globalThis.__netcattyVendorTools??[])]",
    );
  }
  if (!next.includes(PROMPT_RULE_MARKER)) {
    if (next.includes(OLD_PROMPT_RULE)) {
      next = next.replace(OLD_PROMPT_RULE, PROMPT_RULE);
    } else {
      if (!next.includes(PROMPT_ANCHOR)) throw new Error("找不到 Catty 系统提示词锚点");
      next = next.replace(PROMPT_ANCHOR, PROMPT_RULE);
    }
  }
  return next;
}

function patchPanel(text: string): string {
  if (text.includes(PANEL_MARKER)) return text;
  return `${text}${PANEL_POLLER}`;
}

function powershellQuote(value: string): string {
  return `'${value.replace(/'/gu, "''")}'`;
}

function runElevated(scriptPath: string): void {
  const command = `$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -PassThru -Wait -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File', ${powershellQuote(scriptPath)}); exit $p.ExitCode`;
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
    windowsHide: true,
    timeout: 180_000,
  });
}

export function cattyPatchStatus(): { patched: boolean; assets?: string; globalFile?: string; panelFile?: string; error?: string } {
  const assets = assetsDirectory();
  if (!assets) return { patched: false, error: "找不到 Netcatty app.asar.unpacked/dist/assets" };
  const globalFile = findAsset(assets, GLOBAL_PREFIX);
  const panelFile = findAsset(assets, PANEL_PREFIX);
  if (!globalFile || !panelFile) return { patched: false, assets, error: "找不到 globalAgentRuntime / AIChatSidePanel 资源" };
  try {
    const globalText = fs.readFileSync(path.join(assets, globalFile), "utf8");
    const panelText = fs.readFileSync(path.join(assets, panelFile), "utf8");
    return {
      patched: globalText.includes(GLOBAL_MARKER) && globalText.includes(PROMPT_RULE_MARKER) && panelText.includes(PANEL_MARKER),
      assets,
      globalFile,
      panelFile,
    };
  } catch (error) {
    return { patched: false, assets, globalFile, panelFile, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function applyCattyPatch(context: PluginContext): Promise<CattyPatchResult> {
  const status = cattyPatchStatus();
  if (!status.assets || !status.globalFile || !status.panelFile) {
    return { ok: false, error: status.error || "找不到 Netcatty 渲染资源" };
  }
  if (status.patched) {
    return { ok: true, already: true, detail: `${status.globalFile} / ${status.panelFile}` };
  }
  try {
    const assets = status.assets;
    const globalPath = path.join(assets, status.globalFile);
    const panelPath = path.join(assets, status.panelFile);
    const globalText = fs.readFileSync(globalPath, "utf8");
    const panelText = fs.readFileSync(panelPath, "utf8");
    const patchedGlobal = patchGlobal(globalText);
    const patchedPanel = patchPanel(panelText);

    const stamp = new Date().toISOString().replace(/[-:T.Z]/gu, "").slice(0, 14);
    const stage = path.join(os.tmpdir(), "vendor-ai-catty-patch", stamp);
    const backup = path.join(process.env.APPDATA || path.dirname(os.homedir()), "netcatty", "vendor-ai-patch", `backup-${stamp}`);
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(path.join(stage, status.globalFile), patchedGlobal, "utf8");
    fs.writeFileSync(path.join(stage, status.panelFile), patchedPanel, "utf8");

    const scriptPath = path.join(stage, "apply.ps1");
    const script = [
      "$ErrorActionPreference = 'Stop'",
      `$assets = ${powershellQuote(assets)}`,
      `$stage = ${powershellQuote(stage)}`,
      `$backup = ${powershellQuote(backup)}`,
      "New-Item -ItemType Directory -Force -Path $backup | Out-Null",
      `$names = @(${powershellQuote(status.globalFile)}, ${powershellQuote(status.panelFile)})`,
      "foreach ($name in $names) {",
      "  Copy-Item -LiteralPath (Join-Path $assets $name) -Destination (Join-Path $backup $name) -Force",
      "  Copy-Item -LiteralPath (Join-Path $stage $name) -Destination (Join-Path $assets $name) -Force",
      "}",
      "@{ patchedAt = (Get-Date).ToString('o'); patch = 'catty-global-tools'; files = $names } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $backup 'state.json') -Encoding UTF8",
      "Write-Output 'PATCHED'",
    ].join("\r\n");
    fs.writeFileSync(scriptPath, script, "utf8");
    context.logger.info?.(`vendor-ai catty patch: elevated copy via ${scriptPath}`);
    runElevated(scriptPath);

    const verify = cattyPatchStatus();
    if (!verify.patched) return { ok: false, error: "补丁写入后校验失败，请检查管理员权限或文件是否被占用。" };
    return { ok: true, detail: `${status.globalFile} / ${status.panelFile}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `补丁失败：${message}` };
  }
}
