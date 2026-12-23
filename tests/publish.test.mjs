import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execute } from "../dist/helper/engine.js";
import { DevTo } from "../dist/helper/adapters/devto.js";
import { initialize, journalName } from "../dist/helper/journal.js";
import { inputs } from "../dist/contracts.js";

const key = crypto.randomUUID();
const article = (body = "Hello", title = "Retrying") =>
  "---\nid: article-42\nslug: retries\ntitle: " +
  title +
  "\ntags: [typescript, webdev]\n---\n" +
  body;
const prepareArgs = { file_path: "test.mdx", target_platforms: ["devto"] };
function fixture(t) {
  const base = realpathSync(mkdtempSync(tmpdir() + "/omni-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = base + "/posts",
    dir = base + "/state";
  mkdirSync(root);
  mkdirSync(dir);
  initialize(dir);
  const posts = [],
    writes = [],
    reviews = [];
  const f = {
    root,
    dir,
    posts,
    writes,
    reviews,
    allow: true,
    account: "author",
    calls: 0,
    edit: (text) => writeFileSync(root + "/test.mdx", text),
    config: {
      site: "https://example.org/blog/",
      account: "author",
      allowDrafts: true,
    },
    approve(mode, review) {
      reviews.push({ mode, review });
      return f.allow;
    },
    adapter: () =>
      new DevTo("author", key, async (url, opts) => {
        f.calls++;
        assert.equal(opts.redirect, "error");
        assert.equal(opts.headers["api-key"], key);
        assert.ok(url.startsWith("https://dev.to/api/"));
        const failed = f.fail?.(url, opts);
        if (failed) return failed;
        const user = { username: f.account, id: 17 };
        if (url.endsWith("users/me"))
          return Response.json(user, {
            headers: { "x-ratelimit-remaining": "42" },
          });
        if (url.includes("articles/me/all"))
          return Response.json(url.endsWith("page=1") ? posts : []);
        const { article } = JSON.parse(opts.body);
        const id =
          opts.method === "POST"
            ? 481 + posts.length
            : Number(url.split("/").pop());
        writes.push([opts.method, id, article.published]);
        const post = {
          ...article,
          id,
          user: { username: user.username, user_id: user.id },
          tag_list: Array.isArray(article.tags) ? article.tags : [],
          url: "https://dev.to/author/retries",
        };
        if (opts.method === "POST") posts.push(post);
        else posts[posts.findIndex((x) => x.id === id)] = post;
        if (f.timeout) {
          f.timeout = false;
          throw Error(key);
        }
        return Response.json(post);
      }),
  };
  f.edit(article());
  f.call = (name, args) => execute(f, name, args);
  f.prepare = () => f.call("validate_and_prepare", prepareArgs);
  f.sync = async () =>
    f.call("create_drafts", {
      snapshot_id: (await f.prepare()).snapshot_id,
      platforms: ["devto"],
    });
  f.preview = async () => {
    const draft_ids = [(await f.sync()).draft_id];
    return {
      draft_ids,
      preview_id: (await f.call("preview_payload", { draft_ids })).preview_id,
    };
  };
  f.publish = (p) => f.call("publish_and_syndicate", p);
  return f;
}
test("nested YAML, dynamic MDX, unknown components, missing links and symlink escapes fail offline", async (t) => {
  const f = fixture(t);
  for (const body of [
    "---\npublished: true\n---\nBad",
    "{process.exit(1)}",
    "<Unknown />",
    "[bad](lost.md)",
    "![bad](lost.png)",
    "[bad](#absent)",
  ]) {
    f.edit(article(body));
    await assert.rejects(f.prepare());
  }
  writeFileSync(f.dir + "/outside.mdx", article());
  symlinkSync(f.dir + "/outside.mdx", f.root + "/link.mdx");
  await assert.rejects(
    f.call("validate_and_prepare", { ...prepareArgs, file_path: "link.mdx" }),
  );
  assert.equal(f.calls, 0);
});
test("MDX is flattened, code preserved, canonical pinned", async (t) => {
  const f = fixture(t);
  f.edit(
    article(
      '<Callout type="info">\n\nRead **this**.\n\n</Callout>\n\n<Sandpack code="const a = 1" />',
    ),
  );
  await f.sync();
  const [post] = f.posts;
  assert.match(post.body_markdown, /Read \*\*this\*\*/);
  assert.match(post.body_markdown, /const a = 1/);
  assert.doesNotMatch(post.body_markdown, /Callout|Sandpack|slug:/);
  assert.equal(post.canonical_url, "https://example.org/blog/retries");
});
test("DEV checks, strict input and sanitized error and redirect handling", async (t) => {
  const f = fixture(t);
  assert.deepEqual((await f.call("verify_connections", {})).devto, {
    status: "connected",
    accountId: "17",
    scopes: null,
    remaining: 42,
  });
  assert.equal(
    inputs.verify_connections.safeParse({ token: key }).success,
    false,
  );
  for (const fail of [
    () => {
      throw Error(key);
    },
    () => Response.json({ message: key }, { status: 401 }),
    () => Response.redirect("https://example.org/" + key),
    () => Response.json({ id: 17, username: "author", info: key }),
  ]) {
    f.fail = fail;
    await assert.rejects(
      f.call("verify_connections", {}),
      (err) => !String(err).includes(key),
    );
  }
  assert.ok(!readFileSync(f.dir + journalName, "utf8").includes(key));
});
test("one POST, unchanged skip, same-ID PUT including a slug rename", async (t) => {
  const f = fixture(t);
  const first = await f.sync();
  assert.equal((await f.sync()).status, "unchanged");
  f.edit(article("Hello", "New title").replace("slug: retries", "slug: new"));
  assert.equal((await f.sync()).draft_id, first.draft_id);
  assert.deepEqual(f.writes, [
    ["POST", 481, false],
    ["PUT", 481, false],
  ]);
});
test("lost response survives restart and requires confirmation to adopt", async (t) => {
  const f = fixture(t);
  f.timeout = true;
  await assert.rejects(f.sync(), /Uncertain/);
  f.allow = false;
  await assert.rejects(f.sync(), /Uncertain/);
  f.allow = true;
  assert.equal((await f.sync()).remote_id, "481");
  assert.equal(f.reviews.at(-1).mode, "adopt");
  assert.equal(f.writes.length, 1);
});
test("missing remote after timeout cannot cause another create", async (t) => {
  const f = fixture(t);
  f.timeout = true;
  await assert.rejects(f.sync());
  f.posts.length = 0;
  await assert.rejects(f.sync(), /Uncertain/);
  assert.equal(f.writes.length, 1);
});
test("public edits, cancellation, account changes, stale inputs and replay", async (t) => {
  const f = fixture(t);
  let p = await f.preview();
  f.allow = false;
  await assert.rejects(f.publish(p), /declined/);
  f.allow = true;
  await assert.rejects(f.publish(p), /preview/);
  p = await f.preview();
  f.account = "other";
  await assert.rejects(f.publish(p), /mismatch/);
  f.account = "author";
  f.edit(article("New"));
  await assert.rejects(f.publish(p), /Source changed/);
  assert.equal(f.writes.length, 1);
  p = await f.preview();
  assert.equal((await f.publish(p)).status, "published");
  await assert.rejects(f.publish(p));
  assert.equal(
    JSON.parse(f.reviews.at(-1).review).request.article.published,
    true,
  );
  f.edit(article("Correction"));
  assert.equal((await f.sync()).status, "local_live_edit");
  assert.equal(f.posts[0].body_markdown, "New");
  await f.publish(await f.preview());
  assert.deepEqual(
    f.writes.map((w) => w[2]),
    [false, false, true, true],
  );
});
test("expired approval and model-supplied confirmation are rejected", async (t) => {
  const f = fixture(t);
  const p = await f.preview();
  await assert.rejects(f.publish({ ...p, confirmed: true }));
  const file = f.dir + journalName;
  const state = JSON.parse(readFileSync(file, "utf8"));
  Object.values(state.entries)[0].preview.expires = 1;
  writeFileSync(file, JSON.stringify(state));
  await assert.rejects(f.publish(p), /expired/);
  assert.equal(f.reviews.length, 0);
  assert.equal(f.writes.length, 1);
});
test("a write the provider refuses does not block the source", async (t) => {
  const f = fixture(t);
  await f.prepare();
  const refuse = (url, opts) =>
    opts.method === "POST" &&
    Response.json({ error: "invalid" }, { status: 422 });
  f.fail = refuse;
  await assert.rejects(f.sync(), /DEV rejected the request \(422\)/);
  f.fail = undefined;
  assert.equal((await f.sync()).status, "draft");
  assert.equal(f.writes.length, 1);
});
test("publish timeout reconciles without a second public write", async (t) => {
  const f = fixture(t);
  const p = await f.preview();
  f.timeout = true;
  await assert.rejects(f.publish(p), /Uncertain/);
  f.timeout = false;
  assert.equal((await f.sync()).status, "unchanged");
  await assert.rejects(f.publish(p));
  assert.equal(f.writes.filter((w) => w[2]).length, 1);
});
test("Markdown and blocked local assets", async (t) => {
  const f = fixture(t);
  const prepare = () =>
    f.call("validate_and_prepare", { ...prepareArgs, file_path: "post.md" });
  writeFileSync(
    f.root + "/post.md",
    article(
      "## Example\n\n[here](#example)\n\n![hero](https://example.org/img.png)",
    ),
  );
  assert.ok((await prepare()).snapshot_id);
  writeFileSync(f.root + "/post.md", article("![hero](img.png)"));
  writeFileSync(f.root + "/img.png", "fixture");
  await assert.rejects(prepare(), /HTTPS/);
  assert.equal(f.calls, 0);
});
test("remote changes during approval stop publication", async (t) => {
  const f = fixture(t);
  const p = await f.preview();
  f.approve = () => {
    f.posts[0].title = "Remote edit";
    return true;
  };
  await assert.rejects(f.publish(p), /remote changed/);
  assert.equal(f.writes.length, 1);
});
test("independent workers race the same journal and issue one POST", async (t) => {
  const f = fixture(t);
  const { snapshot_id } = await f.prepare();
  const run = () =>
    new Promise((resolve, reject) => {
      const w = new Worker(new URL("./race.mjs", import.meta.url), {
        workerData: { root: f.root, dir: f.dir, config: f.config, snapshot_id },
      });
      w.on("error", reject);
      w.on("message", resolve);
    });
  assert.deepEqual((await Promise.all([run(), run()])).sort(), [
    "draft",
    "unchanged",
  ]);
  assert.equal(readFileSync(f.dir + "/writes", "utf8"), "POST");
});
test("stdio MCP handshake, tools/list, offline preparation and no draft opt-in", async (t) => {
  const f = fixture(t);
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const env = { HOME: f.dir, PATH: process.env.PATH };
  execFileSync(
    process.execPath,
    [cli, "init", "--site", f.config.site, "--account", "author"],
    { cwd: f.root, env },
  );
  const client = new Client({ name: "acceptance", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli],
      cwd: f.root,
      env,
    }),
  );
  t.after(() => client.close());
  const defaults = (await client.listTools()).tools.map((t) => t.name);
  assert.equal(defaults.length, 7);
  assert.ok(!defaults.includes("publish_and_syndicate"));
  const full = new Client({ name: "explicit-full-mode", version: "1" });
  await full.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, "serve"],
      cwd: f.root,
      env,
    }),
  );
  t.after(() => full.close());
  assert.ok(
    (await full.listTools()).tools.some(
      (t) => t.name === "publish_and_syndicate",
    ),
  );
  const response = await client.callTool({
    name: "validate_and_prepare",
    arguments: prepareArgs,
  });
  assert.equal(response.isError, false, response.content[0].text);
  assert.ok(JSON.parse(response.content[0].text).snapshot_id);
  f.config.allowDrafts = false;
  await assert.rejects(f.sync(), /opt-in/);
  assert.equal(f.calls, 0);
});

test("conflicting DEV author IDs prevent changes", async (t) => {
  const f = fixture(t);
  await f.sync();
  f.posts[0].user.id = 99;
  await assert.rejects(f.sync(), /Conflicting DEV author IDs/);
  assert.equal(f.writes.length, 1);
});

test("DEV sends arrays for create, update and empty tags", async (t) => {
  const f = fixture(t);
  await f.sync();
  assert.deepEqual(f.posts[0].tags, ["typescript", "webdev"]);
  f.edit(article().replace("[typescript, webdev]", "[testing]"));
  await f.sync();
  assert.deepEqual(f.posts[0].tags, ["testing"]);
  f.edit(article().replace("[typescript, webdev]", "[]"));
  await f.sync();
  assert.deepEqual(f.posts[0].tags, []);
  assert.equal((await f.sync()).status, "unchanged");
});
test("native reply must explicitly approve the exact bytes", async () => {
  const { reviewDecision } = await import("../dist/helper/runtime.js");
  const { createHash } = await import("node:crypto");
  const text = "Review — draft";
  const hash = createHash("sha256").update(text).digest("hex");
  assert.equal(reviewDecision("cancelled " + hash + "\n", text), false);
  assert.equal(reviewDecision("approved " + hash + "\n", text), true);
  for (const reply of [
    null,
    "",
    "approved",
    "approved " + hash + "\nextra",
    "cancelled",
    "0",
  ])
    assert.throws(() => reviewDecision(reply, text));
  assert.throws(() => reviewDecision("approved " + hash + "\n", text + "!"));
});
