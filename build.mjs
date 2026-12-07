import { createRequire } from "node:module";
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const netcattyRoot = process.env.NETCATTY_REPO
  ? path.resolve(process.env.NETCATTY_REPO)
  : path.resolve(root, "../Netcatty");
const esbuildPath = require.resolve("esbuild", {
  paths: [netcattyRoot, path.resolve(root), "D:/github_ku/Netcatty"],
});
const esbuild = require(esbuildPath);
const sdkNodePaths = [
  path.join(netcattyRoot, "node_modules"),
  path.join(netcattyRoot, "packages", "plugin-sdk", "node_modules"),
];
// The installed host ships the exact browser view protocol it expects. Prefer
// its SDK over a possibly older source-tree copy when the app is present.
const installedSdk = "C:/Program Files/Netcatty/resources/app.asar.unpacked/node_modules/@netcatty/plugin-sdk/dist";
const hasInstalledSdk = await stat(path.join(installedSdk, "hostDom.js")).then((info) => info.isFile(), () => false);
const frontendAlias = hasInstalledSdk ? {
  "@netcatty/plugin-sdk": path.join(installedSdk, "index.js"),
  "@netcatty/plugin-sdk/host-dom": path.join(installedSdk, "hostDom.js"),
} : {};

await rm(path.join(root, "dist"), { recursive: true, force: true });

// Browser half: contributes the "厂商 AI" page and registers Catty AI tools.
// Bundle the plugin SDK so the runtime does not need a bare-module resolver for
// the host-dom subpath.
await esbuild.build({
  entryPoints: [path.join(root, "src/frontend.ts")],
  outfile: path.join(root, "dist/frontend.js"),
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  nodePaths: sdkNodePaths,
  ...(Object.keys(frontendAlias).length ? { alias: frontendAlias } : {}),
  legalComments: "none",
  logLevel: "info",
});

// Utility half: owns the vendor browser driver and the localhost HTTP API.
await esbuild.build({
  entryPoints: [path.join(root, "src/backend.ts")],
  outfile: path.join(root, "dist/backend.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["@netcatty/plugin-sdk", "@netcatty/plugin-contract"],
  banner: {
    js: 'import { createRequire as __netcattyCreateRequire } from "node:module"; const require = __netcattyCreateRequire(import.meta.url);',
  },
  legalComments: "none",
  logLevel: "info",
});

async function stage(name, manifestSource, entryFile) {
  const staging = path.join(root, name);
  await rm(staging, { recursive: true, force: true });
  await mkdir(path.join(staging, "dist"), { recursive: true });
  await cp(path.join(root, "dist", entryFile), path.join(staging, "dist", entryFile));
  await cp(path.join(root, manifestSource), path.join(staging, "netcatty.plugin.json"));
  for (const file of ["README.md", "LICENSE"]) {
    if (await stat(path.join(root, file)).then((info) => info.isFile(), () => false)) {
      await cp(path.join(root, file), path.join(staging, file));
    }
  }
  const manifest = JSON.parse(await readFile(path.join(staging, "netcatty.plugin.json"), "utf8"));
  if (!manifest.id || !manifest.version) throw new Error(`${name}: invalid manifest`);
  return { staging, manifest };
}

const frontend = await stage(".package-frontend", "netcatty.plugin.json", "frontend.js");
const backend = await stage(".package-backend", "netcatty.backend.plugin.json", "backend.js");

if (frontend.manifest.main?.browser !== "dist/frontend.js") throw new Error("Unexpected frontend entrypoint");
if (backend.manifest.main?.node !== "dist/backend.js") throw new Error("Unexpected backend entrypoint");
if (!frontend.manifest.contributes?.views?.length) throw new Error("Frontend has no views");
if (!(await stat(path.join(root, "dist", "frontend.js")).then((info) => info.isFile(), () => false))) {
  throw new Error("Frontend bundle is missing");
}
if (!(await stat(path.join(root, "dist", "backend.js")).then((info) => info.isFile(), () => false))) {
  throw new Error("Backend bundle is missing");
}

await writeFile(
  path.join(root, "build-info.json"),
  `${JSON.stringify({
    frontend: { id: frontend.manifest.id, version: frontend.manifest.version },
    backend: { id: backend.manifest.id, version: backend.manifest.version },
    builtAt: new Date().toISOString(),
  }, null, 2)}\n`,
  "utf8",
);
console.log(`Built ${frontend.manifest.id} ${frontend.manifest.version} -> ${path.join(root, "dist/frontend.js")}`);
console.log(`Built ${backend.manifest.id} ${backend.manifest.version} -> ${path.join(root, "dist/backend.js")}`);
console.log(`Staged ${frontend.staging}`);
console.log(`Staged ${backend.staging}`);
