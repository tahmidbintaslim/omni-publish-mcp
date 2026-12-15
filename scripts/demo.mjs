import assert from "node:assert/strict";
import {
  realpathSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "omni-demo-")));
const client = new Client({ name: "omni-demo", version: "1" });
const platforms = ["hashnode", "medium", "substack"];
const site = "https://example.org/blog/";
const pkg = process.argv[2] ?? fileURLToPath(new URL("../", import.meta.url));
const sample = join(pkg, "examples/retries.mdx");
const read = (path) => readFileSync(path, "utf8");
try {
  const cli = join(pkg, "dist/cli.js");
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "serve-drafts"],
      cwd: root,
      env: { HOME: root, OMNI_CONTENT_ROOT: root, OMNI_EXPORT_SITE: site },
    }),
  );
  assert.deepEqual(
    (await client.listTools()).tools.map((t) => t.name),
    ["export_drafts"],
  );
  console.log("MCP connected · export_drafts only");
  const source = join(root, "retries.mdx");
  writeFileSync(source, read(sample));
  let previous;
  for (const status of ["created", "updated", "unchanged"]) {
    if (status === "updated")
      writeFileSync(source, read(sample) + "\nCheck the saved draft ID.\n");
    const reply = await client.callTool({
      name: "export_drafts",
      arguments: { file_path: "retries.mdx", platforms },
    });
    assert.equal(reply.isError, false, reply.content[0].text);
    const rows = JSON.parse(reply.content[0].text).exports;
    assert.deepEqual(
      rows.map((r) => r.platform),
      platforms,
    );
    for (const [i, row] of rows.entries()) {
      assert.equal(row.status, status);
      if (previous) {
        assert.equal(row.directory, previous[i].directory);
        assert.equal(row.export_id, previous[i].export_id);
        assert.equal(row.sha256 === previous[i].sha256, status === "unchanged");
      }
      const meta = JSON.parse(read(join(row.directory, "metadata.json")));
      assert.equal(meta.local_only, true);
      assert.equal(meta.send_email, false);
      assert.equal(meta.canonical_url, site + "retrying-safely");
      const body = read(join(row.directory, row.primary));
      assert.doesNotMatch(body, /Callout/);
      assert.equal(
        body.includes("Check the saved draft ID."),
        status !== "created",
      );
    }
    console.log(
      status.padEnd(10),
      rows.map((r) => r.platform + "/" + r.primary).join("  "),
    );
    previous = rows;
  }
} finally {
  try {
    await client.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
