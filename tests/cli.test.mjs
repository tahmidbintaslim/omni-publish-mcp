import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describeExport } from "../dist/source/export.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const site = "https://example.org/blog/";
function setup(t) {
  const root = realpathSync(mkdtempSync(tmpdir() + "/omni-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(root + "/post.md", "# Hello\n\nText with <br> a break.\n");
  const env = { HOME: root, PATH: process.env.PATH };
  return {
    root,
    env,
    run: (...args) =>
      spawnSync(cli, args, { cwd: root, env, encoding: "utf8", input: "" }),
  };
}
test("help and version work, unknown commands fail", (t) => {
  const { run } = setup(t);
  assert.equal(run("--version").stdout.trim(), version);
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /export/);
  const wrong = run("exprot");
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /exprot/);
});
test("export output is clean and mistakes say what to do", (t) => {
  const { run } = setup(t);
  const ok = run("export", "post.md", "--site", site);
  assert.equal(ok.stderr, "");
  const result = JSON.parse(ok.stdout);
  assert.deepEqual(
    result.exports.map((e) => e.platform),
    ["devto", "hashnode", "medium", "substack"],
  );
  assert.match(describeExport(result), /article\.html/);
  assert.match(describeExport(result), /slug/);
  assert.match(run("export", "post.md").stderr, /--site https:/);
  assert.match(
    run("export", "post.md", "--site", "http://example.org").stderr,
    /HTTPS/,
  );
  assert.match(
    run("export", "post.md", "--site", site, "--platforms", "tumblr").stderr,
    /devto/,
  );
  assert.match(run("export", "post.md", "--sight", site).stderr, /--sight/);
  assert.match(
    run("login").stderr,
    process.platform === "darwin" ? /init/ : /macOS/,
  );
});
test("the DEV export is an unpublished draft with its settings in place", (t) => {
  const { run } = setup(t);
  const [dev] = JSON.parse(
    run("export", "post.md", "--site", site, "--platforms", "devto").stdout,
  ).exports;
  assert.equal(dev.primary, "article.md");
  assert.match(
    readFileSync(dev.directory + "/article.md", "utf8"),
    /^---\ntitle: Hello\npublished: false\ncanonical_url: https:\/\/example\.org\/blog\/post\n---\n\nText/,
  );
  assert.doesNotMatch(
    readFileSync(dev.directory + "/article.html", "utf8"),
    /published/,
  );
});
test("a fresh MCP install exports with the site given in the call", async (t) => {
  const { root, env } = setup(t);
  const client = new Client({ name: "new-user", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "serve-drafts"],
      cwd: root,
      env,
      stderr: "ignore",
    }),
  );
  t.after(() => client.close());
  assert.equal(client.getServerVersion().version, version);
  const { tools } = await client.listTools();
  assert.ok(tools.every((x) => x.title && x.annotations));
  const call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    return { failed: r.isError, text: r.content[0].text };
  };
  const base = { file_path: "post.md", platforms: ["medium"] };
  const asked = await call("export_drafts", base);
  assert.ok(asked.failed);
  assert.match(asked.text, /site/);
  const done = await call("export_drafts", { ...base, site });
  assert.equal(done.failed, false, done.text);
  assert.ok(JSON.parse(done.text).warnings.length);
  const setupNeeded = await call("validate_and_prepare", {
    file_path: "post.md",
    target_platforms: ["devto"],
  });
  assert.match(
    setupNeeded.text,
    process.platform === "darwin" ? /init/ : /macOS/,
  );
});
test("a wrong posts folder is named in one plain message", (t) => {
  const { root, env } = setup(t);
  for (const folder of [root + "/missing", root + "/post.md"]) {
    const { status, stderr, stdout } = spawnSync(cli, ["serve-drafts"], {
      cwd: root,
      env: { ...env, OMNI_CONTENT_ROOT: folder },
      encoding: "utf8",
      input: "",
    });
    assert.equal(status, 1);
    assert.equal(stdout, "");
    assert.equal(
      stderr,
      `OMNI_CONTENT_ROOT is not a folder on this computer: ${folder}\nSet it to the full path of the folder that holds your posts.\n`,
    );
  }
});
