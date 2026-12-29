import { randomUUID } from "node:crypto";
import {
  check,
  Fault,
  Rejected,
  inputs,
  type Config,
  type BlogAdapter,
  type Snapshot,
  type Remote,
} from "../contracts.js";
import { draftInput } from "./adapters/hashnode.js";
import { convert, prepare } from "../source/markdown.js";
import { digest, payload } from "./adapters/devto.js";
import { locked, type Entry } from "./journal.js";

type Context = {
  root: string;
  dir: string;
  config: Config;
  adapter: () => BlogAdapter;
  approve: (mode: "publish" | "adopt", review: string) => boolean;
};

function matches(r: Remote, s: Snapshot) {
  return digest(r.article) === digest(s.article);
}
export async function execute(
  ctx: Context,
  name: Exclude<
    keyof typeof inputs,
    "export_drafts" | "buffer_channels" | "buffer_save_draft"
  >,
  args: unknown,
) {
  const a = inputs[name].parse(args);
  const { config, root, dir } = ctx;
  const pub = config.hashnodePublicationId;
  const platform = pub ? "hashnode" : "devto";
  const reconcile =
    "Uncertain " +
    (pub ? "Hashnode" : "DEV") +
    " write. Reconcile the account before retrying.";
  if ("target_platforms" in a)
    check(a.target_platforms[0] === platform, "Target does not match project");
  if ("platforms" in a)
    check(a.platforms[0] === platform, "Target does not match project");
  return locked(dir, async (state, save) => {
    if ("file_path" in a) {
      const { snapshot: s, warnings } = convert(root, a.file_path, config.site);
      const snapshot_id = randomUUID();
      state.snapshots[snapshot_id] = s;
      const oldest = Object.keys(state.snapshots);
      while (oldest.length > 32) delete state.snapshots[oldest.shift()!];
      save();
      return {
        snapshot_id,
        canonical_url: s.article.canonical_url,
        external_links: "unchecked",
        assets: "no local media",
        warnings,
      };
    }
    if (name !== "verify_connections")
      check(config.allowDrafts, "Remote draft sync requires local opt-in");
    // Reject missing, expired or consumed handles before contacting the provider.
    if ("preview_id" in a) {
      const preview = Object.values(state.entries).find(
        (item) => item.draftId === a.draft_ids[0],
      )?.preview;
      check(
        preview && preview.id === a.preview_id && preview.expires > Date.now(),
        "Invalid or expired preview",
      );
    }
    const dev = ctx.adapter();
    const auth = await dev.verify();
    check(
      !state.accountId || state.accountId === auth.accountId,
      "Publishing identity changed",
    );
    if (name === "verify_connections") {
      if (pub) await dev.owned();
      return { [platform]: { status: "connected", ...auth } };
    }
    state.accountId = auth.accountId;
    const key = (s: Snapshot) =>
      s.source +
      "/" +
      platform +
      "/" +
      auth.accountId +
      "/" +
      (pub ?? "personal");
    function current(s: Snapshot) {
      check(
        digest(prepare(root, s.path, config.site)) === digest(s),
        "Source changed. Prepare and sync again.",
      );
    }
    const all = await dev.owned();
    function commit(e: Entry, r: Remote) {
      e.remote = r.id;
      e.revision = r.revision;
      e.live = r.live;
      delete e.pending;
      delete e.preview;
      save();
    }
    function recover(e: Entry) {
      if (!e.pending) return;
      const found = all.filter(
        (r) =>
          (!e.remote || r.id === e.remote) &&
          !r.blocked &&
          r.live === e.pending!.live &&
          matches(r, e.snapshot),
      );
      check(
        found.length === 1 &&
          digest(
            pub
              ? draftInput(pub, e.pending.target ?? null, e.snapshot.article)
              : payload(e.snapshot.article, e.pending.live),
          ) === e.pending.digest,
        reconcile,
      );
      const r = found[0];
      if (!e.remote) {
        check(
          !Object.values(state.entries).some((other) => other.remote === r.id),
          reconcile,
        );
        check(
          ctx.approve(
            "adopt",
            JSON.stringify({ id: r.id, article: r.article }, null, 2),
          ),
          reconcile,
        );
      }
      commit(e, r);
    }
    async function send(e: Entry, live: boolean) {
      current(e.snapshot);
      delete e.preview;
      e.pending = {
        operationId: randomUUID(),
        target: e.remote,
        digest: digest(
          pub
            ? draftInput(pub, e.remote, e.snapshot.article)
            : payload(e.snapshot.article, live),
        ),
        live,
      };
      save();
      let id: string;
      try {
        id = await dev.write(e.remote, e.snapshot.article, live);
      } catch (error) {
        if (!(error instanceof Rejected)) throw new Fault(reconcile);
        // Nothing was written, so the source must not stay blocked on reconciliation.
        delete e.pending;
        // A draft that was never created has no remote to compare on the next sync.
        if (!e.remote)
          for (const [k, v] of Object.entries(state.entries))
            if (v === e) delete state.entries[k];
        save();
        throw error;
      }
      try {
        e.remote = id;
        save();
        const r = (await dev.owned()).find((r) => r.id === id);
        check(
          r && !r.blocked && matches(r, e.snapshot) && r.live === live,
          reconcile,
        );
        commit(e, r);
        return r;
      } catch {
        throw new Fault(reconcile);
      }
    }
    if ("snapshot_id" in a) {
      const s = state.snapshots[a.snapshot_id];
      check(s, "Unknown snapshot");
      current(s);
      const k = key(s);
      check(
        !Object.entries(state.entries).some(
          ([other, record]) =>
            other !== k &&
            record.snapshot.article.canonical_url === s.article.canonical_url,
        ),
        "Canonical URL already assigned to another source",
      );
      let e = state.entries[k];
      if (e) recover(e);
      check(
        !all.some(
          (r) =>
            r.article.canonical_url === s.article.canonical_url &&
            r.id !== e?.remote,
        ),
        "Existing remote canonical URL needs reconciliation",
      );
      if (!e) {
        e = state.entries[k] = {
          draftId: randomUUID(),
          remote: null,
          slug: s.slug,
          snapshot: s,
        };
      } else {
        const r = all.find((r) => r.id === e.remote);
        check(
          r && !r.blocked && r.revision === e.revision,
          "Remote record changed or missing",
        );
        if (digest(s) !== digest(e.snapshot)) delete e.preview;
        e.snapshot = s;
        e.slug = s.slug;
        if (r.live || matches(r, s)) {
          save();
          return {
            draft_id: e.draftId,
            remote_id: r.id,
            status: matches(r, s) ? "unchanged" : "local_live_edit",
          };
        }
      }
      const result = await send(e, false);
      return { draft_id: e.draftId, remote_id: result.id, status: "draft" };
    }
    check("draft_ids" in a, "Unknown action");
    const e = Object.values(state.entries).find(
      (item) => item.draftId === a.draft_ids[0],
    );
    check(e, "Unknown draft");
    recover(e);
    const s = e.snapshot;
    current(s);
    const r = all.find((item) => item.id === e.remote);
    check(
      r && !r.blocked && r.revision === e.revision,
      "Remote record changed or missing",
    );
    check(!(r.live && matches(r, s)), "Already published and unchanged");
    check(
      state.entries[key(s)] === e,
      "Draft belongs to another project destination",
    );
    const review = pub
      ? {
          account: config.account,
          accountId: auth.accountId,
          action: "Hashnode draft review only",
          publicationId: pub,
          revision: r.revision,
          request: draftInput(pub, r.id, s.article),
        }
      : {
          account: config.account,
          accountId: auth.accountId,
          action: r.live ? "Update public article" : "Publish draft",
          method: "PUT",
          path: "/api/articles/" + r.id,
          revision: r.revision,
          request: payload(s.article, true),
        };
    const hash = digest(review);
    if (!("preview_id" in a)) {
      e.preview = {
        id: randomUUID(),
        expires: Date.now() + 300000,
        digest: hash,
      };
      save();
      return {
        preview_id: e.preview.id,
        account: config.account,
        action: review.action,
        canonical_url: s.article.canonical_url,
        remote_id: r.id,
        expires: e.preview.expires,
      };
    }
    const p = e.preview;
    check(
      p && p.id === a.preview_id && p.digest === hash && p.expires > Date.now(),
      "Invalid or expired preview",
    );
    delete e.preview;
    save();
    check(
      ctx.approve("publish", JSON.stringify(review, null, 2)),
      "Local approval declined",
    );
    check(!pub, "Hashnode public writes disabled");
    const latest = (await dev.owned()).find((item) => item.id === r.id);
    check(
      latest?.revision === r.revision && p.expires > Date.now(),
      "Review expired or remote changed",
    );
    const posted = await send(e, true);
    return {
      status: "published",
      remote_id: posted.id,
      url: posted.url ?? null,
    };
  });
}
