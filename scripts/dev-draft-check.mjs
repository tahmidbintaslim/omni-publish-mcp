// Run from the checkout. No production publishing client is exposed to this check.
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { execute } from "../dist/helper/engine.js";
import { DevTo } from "../dist/helper/adapters/devto.js";
import { Fault, check } from "../dist/contracts.js";
const account = process.argv[2];
if (!/^[A-Za-z0-9_-]{1,64}$/.test(account ?? ""))
  throw Error("Provide DEV username");
process.env.OMNI_CONTENT_ROOT =
  homedir() + "/.omni-publish/dev-check/" + account;
mkdirSync(process.env.OMNI_CONTENT_ROOT, { recursive: true, mode: 0o700 });
const { dir, root, settings, native, reviewNative } =
  await import("../dist/helper/runtime.js");
if (!existsSync(dir + "/config.json")) {
  execFileSync(process.execPath, [
    fileURLToPath(new URL("../dist/cli.js", import.meta.url)),
    "init",
    "--site",
    "https://example.org/blog/",
    "--account",
    account,
    "--allow-drafts",
  ]);
}
const config = settings();
check(config.account === account, "Wrong profile");
const slug = "omni-draft-check-" + account.toLowerCase();
const canonical = config.site + slug;
const title = "Omni Publish integration test — keep unpublished";
const body = (n) => "Private draft check. Revision " + n + ".";
const expectedId =
  process.argv[3] === "--existing" ? process.argv[4] : undefined;
if (process.argv[3] === "--existing")
  check(/^[1-9][0-9]*$/.test(expectedId ?? ""), "Provide a draft ID");
let allowedId = null,
  lockWrites = false;
async function restricted(url, options) {
  const api = "https://dev.to/api/";
  check(
    options.redirect === "error" && url.startsWith(api),
    "Unexpected destination",
  );
  const route = url.slice(api.length);
  if (options.method === "GET") {
    check(
      route === "users/me" ||
        /^articles\/me\/all\?per_page=100&page=\d+$/.test(route),
      "Unexpected read",
    );
  } else {
    const { article: a } = JSON.parse(options.body);
    check(
      !lockWrites &&
        a.published === false &&
        a.title === title &&
        a.canonical_url === canonical &&
        JSON.stringify(a.tags) === '["testing"]' &&
        ((options.method === "POST" &&
          route === "articles" &&
          !expectedId &&
          !allowedId &&
          a.body_markdown === body(1)) ||
          (options.method === "PUT" &&
            allowedId &&
            route === "articles/" + allowedId &&
            a.body_markdown === body(3))),
      "Draft-only guard",
    );
  }
  const response = await fetch(url, options);
  if (!response.ok)
    console.error("DEV HTTP status", response.status, "method", options.method);
  return response;
}
async function main() {
  let secret = native("read", account);
  if (!secret && process.argv[3] === "login") {
    check(native("store", account) !== null, "Login cancelled");
    secret = native("read", account);
  }
  check(secret, "Keychain credential needed");
  const dev = new DevTo(account, secret, restricted);
  const ctx = {
    root,
    dir,
    config,
    adapter: () => dev,
    approve(mode, review) {
      if (mode !== "publish") return false;
      console.log(
        process.env.OMNI_TEST_CANCEL === "1"
          ? "Exercising the native Cancel button automatically."
          : "Review dialog requested. Choose Cancel.",
      );
      check(
        !reviewNative("check-cancel", account, review),
        "Expected Cancel. Public dispatch blocked.",
      );
      console.log(
        "Verified explicit native cancellation for the reviewed request.",
      );
      return false;
    },
  };
  const call = (name, args) => execute(ctx, name, args);
  await call("verify_connections", {});
  console.log("Verified DEV username and Keychain access.");
  const find = async () => {
    const list = (await dev.owned()).filter(
      (r) => r.article.canonical_url === canonical,
    );
    check(
      list.length <= 1 &&
        list.every((r) => !r.live && r.article.title === title),
      "Unexpected existing record",
    );
    return list[0];
  };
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
      target_platforms: ["devto"],
    });
    const d = await call("create_drafts", {
      snapshot_id,
      platforms: ["devto"],
    });
    const r = await find();
    check(
      r &&
        r.id === d.remote_id &&
        r.article.body_markdown === body(n) &&
        r.article.tags === "testing" &&
        (!allowedId || allowedId === r.id),
      "Draft verification failed",
    );
    console.log("Verified unpublished revision", n, "DEV ID", r.id);
    return d;
  }
  const prior = await find();
  if (expectedId) check(prior?.id === expectedId, "Expected draft not found");
  if (!prior) allowedId = (await sync(1)).remote_id;
  else {
    check(
      [body(1), body(2), body(3)].includes(prior.article.body_markdown),
      "Unexpected draft content",
    );
    allowedId = prior.id;
  }
  if (prior)
    check(["", "testing"].includes(prior.article.tags), "Unexpected tags");
  if (
    prior?.article.body_markdown === body(3) &&
    prior.article.tags === "testing"
  )
    lockWrites = true;
  const draft = await sync(3);
  lockWrites = true;
  check((await sync(3)).status === "unchanged", "Repeat sync must be a no-op");
  const draft_ids = [draft.draft_id];
  const { preview_id } = await call("preview_payload", { draft_ids });
  async function denied(id, expected) {
    try {
      await call("publish_and_syndicate", { draft_ids, preview_id: id });
    } catch (e) {
      if (e instanceof Fault && e.message === expected) return;
      throw e;
    }
    throw new Fault("Gate did not reject request");
  }
  await denied(randomUUID(), "Invalid or expired preview");
  await denied(preview_id, "Local approval declined");
  await denied(preview_id, "Invalid or expired preview");
  const end = await find();
  check(
    end?.id === allowedId &&
      end.article.body_markdown === body(3) &&
      end.article.tags === "testing",
    "Final check failed",
  );
  console.log(
    "Rejected invalid and reused previews. Final DEV read verified one unpublished revision 3 with tag testing.",
  );
}
main().catch((e) => {
  console.error(
    e instanceof Fault
      ? e.message
      : "Integration check stopped. No automatic retry.",
  );
  process.exitCode = 1;
});
