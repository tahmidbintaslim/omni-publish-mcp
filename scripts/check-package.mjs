import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "omni-pack-")));
const client = new Client({ name: "package-check", version: "1" });
try {
  const local = JSON.parse(readFileSync("package.json", "utf8"));
  const remote = process.argv[2] === "--registry";
  const spec = local.name + "@" + local.version;
  const source = remote
    ? [spec, "--registry=https://registry.npmjs.org/", "--prefer-online"]
    : [];
  execFileSync("npm", ["pack", ...source, "--pack-destination", root], {
    stdio: "inherit",
  });
  const [archive] = readdirSync(root);
  const files = execFileSync("tar", ["tzf", join(root, archive)], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  const expected = [
    "LICENSE",
    "README.md",
    "SECURITY.md",
    "package.json",
    "server.json",
    ".claude-plugin/marketplace.json",
    "PRIVACY.md",
    "scripts/build-native.sh",
    ".mcp.json",
    ".claude-plugin/icon.png",
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
    "native/Buffer.swift",
    "native/Keychain.swift",
    "dist/keychain",
    "dist/buffer",
    "examples/retries.mdx",
    ...["cross-post", "repurpose-social", "seo-canonical-audit"].map(
      (name) => "skills/" + name + "/SKILL.md",
    ),
    ...readdirSync("src", { recursive: true })
      .filter((path) => path.endsWith(".ts"))
      .flatMap((path) =>
        [".js", ".d.ts"].map((ext) => "dist/" + path.slice(0, -3) + ext),
      ),
  ];
  assert.deepEqual(
    files.sort(),
    expected.map((p) => "package/" + p).sort(),
    "Review unexpected or missing package files",
  );
  execFileSync(
    "npm",
    [
      "install",
      "--prefix",
      root,
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      ...(remote ? source : [join(root, archive)]),
    ],
    { cwd: root, stdio: "inherit" },
  );
  const pkg = join(root, "node_modules", local.name);
  const json = (p) => JSON.parse(readFileSync(join(pkg, p), "utf8"));
  const manifest = json("server.json");
  const metadata = json("package.json");
  assert.equal(metadata.name, local.name);
  assert.equal(metadata.version, local.version);
  assert.equal(manifest.name, metadata.mcpName);
  assert.equal(manifest.version, metadata.version);
  assert.equal(manifest.packages[0].identifier, metadata.name);
  assert.equal(manifest.packages[0].version, metadata.version);
  assert.deepEqual(
    manifest.packages[0].packageArguments.map((arg) => arg.value),
    ["serve-drafts"],
  );
  for (const host of ["claude", "codex"])
    assert.equal(
      json("." + host + "-plugin/plugin.json").version,
      json("package.json").version,
    );
  const icon = ".claude-plugin/icon.png";
  const branding = json(".codex-plugin/plugin.json").interface;
  assert.equal(branding.logo, "./" + icon);
  assert.equal(branding.composerIcon, "./" + icon);
  assert.equal(branding.brandColor, "#5229D3");
  assert.deepEqual(readFileSync(join(pkg, icon)), readFileSync(icon));
  const launch = json(".mcp.json").mcpServers["omni-publish"];
  const pinned = launch.command === "npx";
  assert.deepEqual(
    launch,
    pinned
      ? {
          command: "npx",
          args: ["-y", "--ignore-scripts", spec, "serve-drafts"],
        }
      : {
          command: "omni-publish-mcp",
          args: ["serve-drafts"],
        },
  );
  await client.connect(
    new StdioClientTransport({
      command: join(root, "node_modules/.bin", "omni-publish-mcp"),
      args: [launch.args.at(-1)],
      cwd: root,
      env: { HOME: root, OMNI_CONTENT_ROOT: root },
    }),
  );
  assert.equal(client.getServerVersion().version, metadata.version);
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "buffer_channels",
    "buffer_save_draft",
    "create_drafts",
    "export_drafts",
    "preview_payload",
    "validate_and_prepare",
    "verify_connections",
  ]);
  execFileSync(process.execPath, ["scripts/demo.mjs", pkg], {
    stdio: "inherit",
  });
  console.log(
    "Installed package verified. Seven draft workflows, no publish tool.",
  );
} finally {
  try {
    await client.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
