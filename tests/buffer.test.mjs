import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { bufferDraft } from "../dist/helper/adapters/buffer.js";
const binding = { account: "alice", org: "team", channels: ["abc"] };
function fixture(t) {
  const dir = mkdtempSync(tmpdir() + "/buffer-check-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const f = {
    service: "twitter",
    writes: [],
    send: (text = "first", options = {}) =>
      bufferDraft(
        dir,
        binding,
        { source_id: "check", channel_id: "abc", text, ...options },
        call,
      ),
  };
  function call(op, account, input) {
    assert.equal(account, binding.account);
    if (op === "identity")
      return {
        account: {
          id: f.wrong ? "bob" : account,
          organizations: [{ id: "team" }],
        },
      };
    if (op === "channels")
      return {
        channels: [
          {
            id: "abc",
            service: f.service,
            name: "Sample",
            organizationId: "team",
            isDisconnected: !!f.disconnected,
            isLocked: false,
          },
        ],
      };
    if (op === "read") return { post: f.post };
    assert.ok(["create", "edit"].includes(op));
    f.writes.push(op);
    if (op === "edit") assert.equal(input.original, f.post.text);
    f.post = {
      id: "post1",
      text: input.text,
      status: "draft",
      dueAt: null,
      channel: { id: input.channel },
    };
    if (f.timeout) throw Error("fixture timeout");
    return { [op + "Post"]: { __typename: "PostActionSuccess", post: f.post } };
  }
  return f;
}
for (const service of ["twitter", "linkedin", "bluesky"])
  test("Buffer " + service + " draft readback, update, skip", (t) => {
    const f = fixture(t);
    f.service = service;
    const a = f.send(),
      b = f.send("second");
    assert.equal(a.post_id, b.post_id);
    assert.equal(b.due_at, null);
    assert.equal(f.send("second").status, "unchanged");
    assert.deepEqual(f.writes, ["create", "edit"]);
  });
test("Buffer rejects scheduling parameters and enforces channel and account binding", (t) => {
  const f = fixture(t);
  for (const args of [
    { mode: "shareNow" },
    { saveToDraft: false },
    { dueAt: "tomorrow" },
    { apiKey: "fake" },
    { channel_id: "other" },
  ])
    assert.throws(() => f.send("hi", args));
  f.disconnected = true;
  assert.throws(() => f.send());
  f.wrong = true;
  assert.throws(() => f.send(), /identity/);
  assert.equal(f.writes.length, 0);
});
test("Buffer refuses external changes, scheduled posts and non-null due dates", (t) => {
  const f = fixture(t);
  f.send();
  f.post.status = "scheduled";
  assert.throws(() => f.send("update"));
  f.post.status = "draft";
  f.post.dueAt = "tomorrow";
  assert.throws(() => f.send("update"));
  f.post.dueAt = null;
  f.post.text = "manual change";
  assert.throws(() => f.send("update"));
  assert.equal(f.writes.length, 1);
});
test("Buffer refuses blind retries after a lost create and reconciles a lost edit", (t) => {
  const f = fixture(t);
  f.timeout = true;
  assert.throws(() => f.send());
  assert.throws(() => f.send(), /Uncertain/);
  assert.equal(f.writes.length, 1);
  const g = fixture(t);
  g.send();
  g.timeout = true;
  assert.throws(() => g.send("edited"));
  assert.equal(g.send("edited").status, "unchanged");
  assert.deepEqual(g.writes, ["create", "edit"]);
});
test("Buffer native writes hardcode drafts and expose no schedule parameters", () => {
  const source = readFileSync(
    new URL("../native/Buffer.swift", import.meta.url),
    "utf8",
  );
  const writes = source.split("\n").filter((l) => l.includes('"mutation '));
  assert.equal(writes.length, 2);
  for (const line of writes) {
    assert.match(line, /saveToDraft:true/);
    assert.doesNotMatch(
      line,
      /dueAt:|shareNow|shareNext|customScheduled|publishPostNow/,
    );
  }
});
test("plugin manifests load shared skill files and draft-only MCP", async (t) => {
  const root = new URL("../", import.meta.url);
  const json = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
  for (const m of [".claude-plugin/plugin.json", ".codex-plugin/plugin.json"])
    assert.equal(json(m).name, "omni-publish");
  for (const skill of ["cross-post", "repurpose-social", "seo-canonical-audit"])
    assert.ok(
      readFileSync(
        new URL("skills/" + skill + "/SKILL.md", root),
        "utf8",
      ).includes("name: " + skill),
    );
  const mcp = json(".mcp.json").mcpServers["omni-publish"];
  assert.equal(mcp.command, "npx");
  assert.deepEqual(mcp.args, [
    "-y",
    "--ignore-scripts",
    "@tahmidbintaslimrafi/omni-publish-mcp@0.1.0",
    "serve-drafts",
  ]);
  const client = new Client({ name: "plugin-test", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("dist/cli.js", root)), mcp.args.at(-1)],
    }),
  );
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes("buffer_save_draft"));
  assert.ok(!names.includes("publish_and_syndicate"));
});
