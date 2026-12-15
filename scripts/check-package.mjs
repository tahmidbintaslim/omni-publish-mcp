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
  execFileSync("npm", ["pack", "--pack-destination", root], {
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
      join(root, archive),
    ],
    { cwd: root, stdio: "inherit" },
  );
  const pkg = join(root, "node_modules/@tahmid/omni-publish-mcp");
  const json = (p) => JSON.parse(readFileSync(join(pkg, p), "utf8"));
  for (const host of ["claude", "codex"])
    assert.equal(
      json("." + host + "-plugin/plugin.json").version,
      json("package.json").version,
    );
  const launch = json(".mcp.json").mcpServers["omni-publish"];
  assert.deepEqual(launch, {
    command: "omni-publish-mcp",
    args: ["serve-drafts"],
  });
  await client.connect(
    new StdioClientTransport({
      command: join(root, "node_modules/.bin", launch.command),
      args: launch.args,
      cwd: root,
      env: { HOME: root, OMNI_CONTENT_ROOT: root },
    }),
  );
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
