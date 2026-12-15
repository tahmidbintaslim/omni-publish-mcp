import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const target = process.argv[2];
assert.ok(["twitter", "bluesky", "linkedin"].includes(target));
assert.ok(process.env.OMNI_CONTENT_ROOT);
const client = new Client({ name: "buffer-draft-check", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [
      fileURLToPath(new URL("../dist/cli.js", import.meta.url)),
      "serve-drafts",
    ],
    env: {
      HOME: process.env.HOME,
      OMNI_CONTENT_ROOT: process.env.OMNI_CONTENT_ROOT,
      PATH: process.env.PATH,
    },
  }),
);
async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw Error(r.content[0].text);
  return JSON.parse(r.content[0].text);
}
try {
  const channels = (await call("buffer_channels", {})).filter(
    (c) => c.service === target,
  );
  assert.equal(channels.length, 1);
  const channel_id = channels[0].id;
  const source_id = "omni-draft-integration-v1";
  const args = (n) => ({
    channel_id,
    source_id,
    text:
      "Omni Publish integration test — private draft only. Revision " +
      n +
      ". Please leave unscheduled.",
  });
  const sync = async (n) => {
    const d = await call("buffer_save_draft", args(n));
    assert.equal(d.channel_id, channel_id);
    assert.equal(d.remote_status, "draft");
    assert.equal(d.due_at, null);
    console.log(target, d.status, d.post_id, "draft, no due time");
    return d;
  };
  const initial = process.argv.includes("--resume") ? null : await sync(1);
  const updated = await sync(2);
  if (initial) assert.equal(initial.post_id, updated.post_id);
  const again = await sync(2);
  assert.equal(again.status, "unchanged");
  assert.equal(again.post_id, updated.post_id);
} finally {
  await client.close();
}
