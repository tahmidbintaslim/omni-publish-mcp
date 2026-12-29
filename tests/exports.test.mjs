import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  rmSync,
  statSync,
  symlinkSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { exportDrafts } from "../dist/source/export.js";
import { inputs } from "../dist/contracts.js";
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const site = "https://example.org/blog/";
const platforms = ["devto", "hashnode", "medium", "substack"];
const args = { file_path: "test.mdx", platforms };
function fixture(t) {
  const root = realpathSync(mkdtempSync(tmpdir() + "/omni-export-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = root + "/.state";
  const edit = (n, slug = "retry") =>
    writeFileSync(
      root + "/test.mdx",
      `---
id: stable
title: 'A & </title><script>alert(1)</script>'
slug: ${slug}
tags: [testing, typescript]
---
<Callout>

Revision ${n} with **bold text** and [a link](https://example.org/hello).

</Callout>

<Sandpack code="const x = 5" />

![Illustration](https://example.org/image.png)
`,
    );
  edit(1);
  return {
    root,
    dir,
    edit,
    run: (a = args) => exportDrafts(root, dir, site, a),
  };
}
for (const platform of platforms)
  test(
    platform + " offline draft create, update, unchanged and replay isolation",
    (t) => {
      const f = fixture(t);
      const run = () => f.run({ ...args, platforms: [platform] }).exports[0];
      const first = run();
      assert.equal(first.status, "created");
      const path = first.directory;
      const read = (name) => readFileSync(path + "/" + name, "utf8");
      assert.match(read("article.md"), /Revision 1/);
      f.edit(2, "new-slug");
      const second = run();
      assert.equal(second.directory, path);
      assert.equal(second.export_id, first.export_id);
      assert.equal(second.status, "updated");
      assert.notEqual(first.sha256, second.sha256);
      const before = statSync(path + "/article.md").mtimeMs;
      assert.deepEqual(run(), { ...second, status: "unchanged" });
      assert.equal(statSync(path + "/article.md").mtimeMs, before);
      assert.equal(statSync(path + "/article.md").mode & 0o777, 0o600);
      const html = read("article.html"),
        md = read("article.md"),
        meta = JSON.parse(read("metadata.json"));
      assert.match(md, /Revision 2/);
      assert.match(md, /const x = 5/);
      assert.doesNotMatch(md, /Callout|Sandpack/);
      assert.equal(md.startsWith("---"), platform === "devto");
      assert.doesNotMatch(html, /<script|<form|<iframe/i);
      assert.match(html, /<strong>bold text<\/strong>/);
      assert.match(html, /default-src 'none'/);
      assert.match(
        html,
        /<link rel="canonical" href="https:\/\/example.org\/blog\/new-slug"/,
      );
      assert.equal(meta.canonical_url, site + "new-slug");
      assert.equal(meta.send_email, false);
      assert.equal(meta.local_only, true);
      assert.deepEqual(meta.tags, ["testing", "typescript"]);
      assert.equal(md.includes("[Original article]"), platform === "substack");
      assert.equal(
        inputs.preview_payload.safeParse({ draft_ids: [first.export_id] })
          .success,
        false,
      );
      assert.equal(
        inputs.publish_and_syndicate.safeParse({
          draft_ids: [first.export_id],
          preview_id: first.export_id,
        }).success,
        false,
      );
      assert.equal(existsSync(f.dir + "/.omni-publish.lock.json"), false);
    },
  );
test("manual edits prevent overwrite across the batch and symlinks fail closed", (t) => {
  const f = fixture(t);
  const [one, two, three] = f.run().exports;
  writeFileSync(three.directory + "/article.md", "manual changes");
  f.edit(2);
  assert.throws(() => f.run(), /changed/);
  assert.match(
    readFileSync(one.directory + "/article.md", "utf8"),
    /Revision 1/,
  );
  assert.equal(
    readFileSync(three.directory + "/article.md", "utf8"),
    "manual changes",
  );
  rmSync(two.directory + "/article.html");
  symlinkSync(f.root + "/test.mdx", two.directory + "/article.html");
  assert.throws(() => f.run(), /Unsafe export/);
});
test("invalid platforms, duplicate targets, extra fields, local path escapes and active MDX fail before export", (t) => {
  const f = fixture(t);
  for (const x of [
    { platforms: ["tumblr"] },
    { platforms: ["medium", "medium"] },
    { token: "unsafe" },
    { file_path: "../escape.mdx" },
  ])
    assert.throws(() => f.run({ ...args, ...x }));
  writeFileSync(
    f.root + "/test.mdx",
    "---\nid: test\nslug: test\ntitle: Test\n---\n{process.exit(2)}",
  );
  assert.throws(() => f.run());
  assert.ok(!existsSync(f.dir));
});
test("standalone CLI and isolated stdio MCP use identical offline bundles without setup", async (t) => {
  const f = fixture(t);
  const env = { HOME: f.root, PATH: process.env.PATH, OMNI_EXPORT_SITE: site };
  const original = readFileSync(f.root + "/test.mdx", "utf8");
  const run = JSON.parse(
    execFileSync(
      process.execPath,
      [cli, "export", "test.mdx", "--site", site],
      { cwd: f.root, env },
    ),
  );
  assert.equal(run.exports.length, 4);
  const client = new Client({ name: "offline-integration", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "serve"],
      cwd: f.root,
      env,
    }),
  );
  t.after(() => client.close());
  assert.deepEqual(
    (await client.listTools()).tools.map((x) => x.name),
    ["export_drafts"],
  );
  const res = await client.callTool({ name: "export_drafts", arguments: args });
  assert.equal(res.isError, false, res.content[0].text);
  assert.deepEqual(
    JSON.parse(res.content[0].text).exports,
    run.exports.map((e) => ({ ...e, status: "unchanged" })),
  );
  assert.equal(readFileSync(f.root + "/test.mdx", "utf8"), original);
});

test("an interrupted bundle resumes known files but protects unexpected edits", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { createHash } = await import("node:crypto");
  const hash = (b) => createHash("sha256").update(b).digest("hex");
  const f = fixture(t);
  const run = () => f.run({ ...args, platforms: ["medium"] }).exports[0];
  const first = run();
  const files = ["article.md", "article.html", "metadata.json"].map(
    (n) => first.directory + "/" + n,
  );
  const orig = files.map((p) => readFileSync(p));
  const before = orig.map(hash);
  f.edit(2);
  const next = run();
  const after = files.map((p) => hash(readFileSync(p)));
  const db = new DatabaseSync(f.dir + "/exports/index.sqlite");
  db.prepare("UPDATE bundles SET digest=? WHERE id=?").run(
    first.sha256,
    first.export_id,
  );
  db.prepare("INSERT INTO pending VALUES (?,?,?)").run(
    first.export_id,
    JSON.stringify(before),
    JSON.stringify(after),
  );
  db.close();
  writeFileSync(files[0], "custom edit");
  assert.throws(run, /Manual edits/);
  writeFileSync(files[0], orig[0]);
  assert.equal(run().status, "recovered");
  assert.deepEqual(run(), { ...next, status: "unchanged" });
});
