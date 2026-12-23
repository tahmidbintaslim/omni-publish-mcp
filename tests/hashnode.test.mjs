import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import {
  Hashnode,
  hashnodeDocuments as docs,
} from "../dist/helper/adapters/hashnode.js";
import { execute } from "../dist/helper/engine.js";
import { initialize } from "../dist/helper/journal.js";
import { reviewNative } from "../dist/helper/runtime.js";
const account = "writer",
  owner = "a".repeat(24),
  pub = "b".repeat(24),
  id = "c".repeat(24),
  key = "test-token-secret";
function fixture(t) {
  const root = realpathSync(mkdtempSync(tmpdir() + "/omni-hn-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initialize(root);
  const writes = [],
    rows = [],
    reviews = [];
  const f = {
    root,
    dir: root,
    rows,
    writes,
    reviews,
    config: {
      site: "https://example.org/",
      account,
      hashnodePublicationId: pub,
      allowDrafts: true,
    },
    approve(mode, review) {
      reviews.push(mode);
      if (process.env.OMNI_TEST_CANCEL === "1" && mode === "publish")
        return reviewNative("hashnode-check-cancel", account, review);
      return false;
    },
  };
  const me = { id: owner, username: account };
  const adapter = new Hashnode(account, key, pub, async (url, o) => {
    assert.equal(url, "https://gql-beta.hashnode.com/");
    assert.equal(o.redirect, "error");
    assert.equal(o.headers.Authorization, "Bearer " + key);
    const { query, variables } = JSON.parse(o.body);
    if (query === docs.identity) return Response.json({ data: { me } });
    if (query === docs.drafts) {
      if (f.forbidden)
        return Response.json({
          data: { publication: null },
          errors: [{ message: key, extensions: { code: "FORBIDDEN" } }],
        });
      assert.equal(variables.id, pub);
      const more = !!f.paginate && !variables.after;
      return Response.json({
        data: {
          publication: {
            id: pub,
            drafts: {
              edges: more ? [] : rows.map((node) => ({ node })),
              pageInfo: { hasNextPage: more, endCursor: more ? "next" : null },
            },
          },
        },
      });
    }
    const op = query === docs.createDraft ? "createDraft" : "updateDraft";
    assert.equal(query, docs[op]);
    assert.doesNotMatch(
      query,
      /publishDraft|publishPost|schedulePost|submitDraftForReview/,
    );
    const input = variables.input;
    writes.push({ op, input });
    assert.equal(
      op === "createDraft" ? input.publicationId : input.draftId,
      op === "createDraft" ? pub : id,
    );
    const row = {
      id,
      author: { id: owner },
      publication: { id: pub },
      title: input.title,
      canonicalUrl: input.originalArticleURL,
      content: { markdown: input.contentMarkdown },
      tags: input.tags,
      scheduledDate: null,
      isSubmittedForReview: false,
      updatedAt: String(writes.length),
    };
    if (op === "createDraft") rows.push(row);
    else rows[0] = row;
    if (f.timeout) throw Error(key);
    return Response.json({ data: { [op]: { draft: { id } } } });
  });
  f.adapter = () => adapter;
  f.call = (name, args) => execute(f, name, args);
  f.sync = async (n = 1) => {
    writeFileSync(
      root + "/article.mdx",
      "---\nid: stable\nslug: check\ntitle: Test\ntags: [testing]\n---\n<Callout>\n\nRevision " +
        n +
        "\n\n</Callout>\n",
    );
    const { snapshot_id } = await f.call("validate_and_prepare", {
      file_path: "article.mdx",
      target_platforms: ["hashnode"],
    });
    return f.call("create_drafts", { snapshot_id, platforms: ["hashnode"] });
  };
  return f;
}
test("Hashnode draft-only end to end with paginated readback, cancellation and replay", async (t) => {
  const f = fixture(t);
  f.paginate = true;
  assert.equal(
    (await f.call("verify_connections", {})).hashnode.accountId,
    owner,
  );
  const first = await f.sync(),
    second = await f.sync(2);
  assert.equal(first.remote_id, id);
  assert.equal(second.draft_id, first.draft_id);
  assert.equal((await f.sync(2)).status, "unchanged");
  const draft_ids = [first.draft_id];
  const { preview_id } = await f.call("preview_payload", { draft_ids });
  const attempt = (p) =>
    f.call("publish_and_syndicate", { draft_ids, preview_id: p });
  await assert.rejects(attempt(randomUUID()), /Invalid/);
  await assert.rejects(attempt(preview_id), /approval declined/);
  await assert.rejects(attempt(preview_id), /Invalid/);
  assert.deepEqual(f.reviews, ["publish"]);
  assert.deepEqual(
    f.writes.map((w) => w.op),
    ["createDraft", "updateDraft"],
  );
  for (const { input } of f.writes) {
    assert.equal(input.originalArticleURL, "https://example.org/check");
    assert.deepEqual(input.tags, [{ slug: "testing" }]);
    assert.deepEqual(input.settings, { activateNewsletter: false });
    assert.ok(!("publishedAt" in input));
  }
  assert.equal(f.rows.length, 1);
  assert.equal(f.rows[0].content.markdown, "Revision 2");
});
test("Hashnode refuses publication even with a positive approval", async (t) => {
  const f = fixture(t);
  const draft_ids = [(await f.sync()).draft_id];
  f.approve = () => true;
  const { preview_id } = await f.call("preview_payload", { draft_ids });
  await assert.rejects(
    f.call("publish_and_syndicate", { draft_ids, preview_id }),
    /disabled/,
  );
  await assert.rejects(f.adapter().write(id, {}, true), /only supports/);
  assert.equal(f.writes.length, 1);
});
test("Hashnode Pro denial is sanitized and causes no writes", async (t) => {
  const f = fixture(t);
  f.forbidden = true;
  await assert.rejects(
    f.sync(),
    (e) => /Pro plan/.test(e.message) && !e.message.includes(key),
  );
  assert.equal(f.writes.length, 0);
});
test("Hashnode blocks foreign, scheduled and submitted drafts", async (t) => {
  const f = fixture(t);
  await f.sync();
  f.rows[0].scheduledDate = "2030-01-01";
  await assert.rejects(f.sync(2), /Remote record/);
  f.rows[0].scheduledDate = null;
  f.rows[0].isSubmittedForReview = true;
  await assert.rejects(f.sync(2), /Remote record/);
  f.rows[0].author.id = "d".repeat(24);
  await assert.rejects(f.sync(2), /owner/);
  assert.equal(f.writes.length, 1);
});
test("Hashnode lost response cannot trigger another create", async (t) => {
  const f = fixture(t);
  f.timeout = true;
  await assert.rejects(f.sync(), /Uncertain/);
  await assert.rejects(f.sync(), /Uncertain/);
  assert.deepEqual(f.reviews, ["adopt"]);
  assert.equal(f.writes.length, 1);
});

// A refusal Hashnode states outright must clear the pending write; an outage must not.
const answer = (status, body) => async () =>
  new Response(JSON.stringify(body), { status });
const refusal = (status, body) =>
  new Hashnode(account, key, pub, answer(status, body)).verify().then(
    () => null,
    (e) => e,
  );
test("Hashnode HTTP 400 is a definite refusal", async () => {
  const { Rejected } = await import("../dist/contracts.js");
  assert.ok(
    (await refusal(400, { errors: [{ message: "bad" }] })) instanceof Rejected,
  );
});
test("Hashnode input validation error with no data is a definite refusal", async () => {
  const { Rejected } = await import("../dist/contracts.js");
  for (const code of ["BAD_USER_INPUT", "GRAPHQL_VALIDATION_FAILED"])
    assert.ok(
      (await refusal(200, {
        data: null,
        errors: [{ extensions: { code } }],
      })) instanceof Rejected,
      code,
    );
});
test("Hashnode outage or partial data is not a refusal", async () => {
  const { Rejected, Fault } = await import("../dist/contracts.js");
  for (const [status, body] of [
    [500, {}],
    [
      200,
      {
        data: { me: { id: owner } },
        errors: [{ extensions: { code: "BAD_USER_INPUT" } }],
      },
    ],
    [
      200,
      {
        data: null,
        errors: [{ extensions: { code: "INTERNAL_SERVER_ERROR" } }],
      },
    ],
  ]) {
    const e = await refusal(status, body);
    assert.ok(
      e instanceof Fault && !(e instanceof Rejected),
      status + JSON.stringify(body),
    );
  }
});
