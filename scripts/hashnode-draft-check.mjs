// A dedicated project and an independent transport allowlist protect other drafts.
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  Hashnode,
  hashnodeDocuments as docs,
} from "../dist/helper/adapters/hashnode.js";
import { execute } from "../dist/helper/engine.js";
import { Fault, check } from "../dist/contracts.js";

const [account, pub] = process.argv.slice(2);
check(
  /^[a-zA-Z0-9_-]{1,64}$/.test(account ?? "") &&
    /^[0-9a-f]{24}$/i.test(pub ?? ""),
  "Provide Hashnode username and publication ID",
);
process.env.OMNI_CONTENT_ROOT =
  homedir() + "/.omni-publish/hashnode-check/" + account + "/" + pub;
mkdirSync(process.env.OMNI_CONTENT_ROOT, { recursive: true, mode: 0o700 });
const { root, dir, native, reviewNative, settings } =
  await import("../dist/helper/runtime.js");
if (!existsSync(dir + "/config.json"))
  execFileSync(process.execPath, [
    fileURLToPath(new URL("../dist/cli.js", import.meta.url)),
    "init",
    "--site",
    "https://example.org/blog/",
    "--account",
    account,
    "--hashnode-publication",
    pub,
    "--allow-drafts",
  ]);
const config = settings();
check(
  config.account === account && config.hashnodePublicationId === pub,
  "Unexpected integration configuration",
);
const slug = "omni-hashnode-check-" + pub;
const title = "Omni Publish integration test — keep unpublished";
const body = (n) => "Private Hashnode draft check. Revision " + n + ".";
const canonical = config.site + slug;
let existing = null,
  closed = false;
async function restricted(url, opts) {
  check(
    url === "https://gql-beta.hashnode.com/" &&
      opts.method === "POST" &&
      opts.redirect === "error",
    "Unexpected transport",
  );
  const { query, variables } = JSON.parse(opts.body);
  if (query !== docs.identity && query !== docs.drafts) {
    const expected = {
      ...(existing ? { draftId: existing } : { publicationId: pub }),
      title,
      contentMarkdown: body(existing ? 2 : 1),
      originalArticleURL: canonical,
      tags: [{ slug: "testing" }],
      settings: { activateNewsletter: false },
    };
    check(
      !closed &&
        query === (existing ? docs.updateDraft : docs.createDraft) &&
        isDeepStrictEqual(variables, { input: expected }),
      "Unexpected mutation blocked",
    );
  }
  return fetch(url, opts);
}
async function run() {
  const token = native("hashnode-read", account);
  check(token, "Hashnode login required");
  const dev = new Hashnode(account, token, pub, restricted);
  const ctx = {
    root,
    dir,
    config,
    adapter: () => dev,
    approve(mode, review) {
      check(mode === "publish" && closed, "Unexpected review");
      check(
        !reviewNative("hashnode-check-cancel", account, review),
        "Expected cancellation",
      );
      console.log("Verified native cancellation");
      return false;
    },
  };
  const call = (name, args) => execute(ctx, name, args);
  await call("verify_connections", {});
  console.log("Verified Hashnode identity and publication draft access.");
  async function find() {
    const rows = (await dev.owned()).filter(
      (r) => r.article.canonical_url === canonical || r.article.title === title,
    );
    check(
      rows.length <= 1 &&
        rows.every(
          (r) =>
            !r.live &&
            !r.blocked &&
            r.article.title === title &&
            r.article.canonical_url === canonical &&
            r.article.tags === "testing" &&
            [body(1), body(2)].includes(r.article.body_markdown),
        ),
      "Conflicting draft",
    );
    return rows[0];
  }
  async function sync(n) {
    writeFileSync(
      root + "/check.mdx",
      [
        "---",
        "id: " + slug,
        "slug: " + slug,
        "title: " + title,
        "tags: [testing]",
        "---",
        "<Callout>",
        "",
        body(n),
        "",
        "</Callout>",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const { snapshot_id } = await call("validate_and_prepare", {
      file_path: "check.mdx",
      target_platforms: ["hashnode"],
    });
    const d = await call("create_drafts", {
      snapshot_id,
      platforms: ["hashnode"],
    });
    const r = await find();
    check(
      r &&
        r.id === d.remote_id &&
        (!existing || r.id === existing) &&
        r.article.body_markdown === body(n),
      "Wrong draft revision",
    );
    console.log("Verified draft", r.id, "revision", n, d.status);
    return d;
  }
  const prior = await find();
  existing = prior?.id ?? (await sync(1)).remote_id;
  if (prior?.article.body_markdown === body(2)) closed = true;
  const draft = await sync(2);
  closed = true;
  check(
    (await sync(2)).status === "unchanged",
    "Repeat sync attempted a write",
  );
  const draft_ids = [draft.draft_id];
  const { preview_id } = await call("preview_payload", { draft_ids });
  for (const [id, msg] of [
    [randomUUID(), "Invalid or expired preview"],
    [preview_id, "Local approval declined"],
    [preview_id, "Invalid or expired preview"],
  ]) {
    try {
      await call("publish_and_syndicate", { draft_ids, preview_id: id });
      throw new Fault("Gate unexpectedly passed");
    } catch (e) {
      if (!(e instanceof Fault && e.message === msg)) throw e;
    }
  }
  const end = await find();
  check(
    end?.id === existing && end.article.body_markdown === body(2),
    "Final draft check failed",
  );
  console.log("Verified one unscheduled draft and rejected replay.");
}
run().catch((e) => {
  console.error(
    e instanceof Fault ? e.message : "Integration stopped. Check local setup.",
  );
  process.exitCode = 1;
});
