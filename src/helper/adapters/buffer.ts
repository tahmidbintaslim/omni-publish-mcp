import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { check, Fault, inputs } from "../../contracts.js";
import { digest } from "./devto.js";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const binding = z.strictObject({
  account: id,
  org: id,
  channels: z.array(id).min(1),
});
type Binding = z.infer<typeof binding>;
const channel = z.object({
  id,
  organizationId: id,
  name: z.string(),
  service: z.string(),
  isLocked: z.boolean(),
  isDisconnected: z.boolean(),
});
const post = z.object({
  id,
  status: z.literal("draft"),
  dueAt: z.null(),
  text: z.string(),
  channel: z.object({ id }),
});
type Op = "identity" | "channels" | "read" | "create" | "edit" | "login";
type Call = (op: Op, account: string, input?: Record<string, string>) => any;
export const bufferCall: Call = (op, account, input = {}) => {
  const r = spawnSync(
    fileURLToPath(new URL("../../buffer", import.meta.url)),
    [op, account],
    {
      input: JSON.stringify(input),
      encoding: "utf8",
      timeout: op === "login" ? 300000 : 65000,
      env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin" },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  check(
    !r.error && r.status === 0,
    r.status === 5
      ? "Buffer key unavailable. Run buffer-login."
      : r.status === 6
        ? "Buffer draft changed. Edit blocked."
        : "Buffer helper failed or access denied",
  );
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new Fault("Invalid Buffer response");
  }
};
function identity(data: any, account: string) {
  check(data?.id === account, "Buffer identity mismatch");
  return z
    .array(z.object({ id }))
    .parse(data.organizations)
    .map((o) => o.id);
}
export function discover(account: string, call: Call = bufferCall) {
  const orgs = identity(call("identity", id.parse(account)).account, account);
  return orgs.map((org) => ({
    org,
    channels: z
      .array(channel)
      .parse(call("channels", account, { org }).channels)
      .filter((c) => c.organizationId === org),
  }));
}
function connected(b: Binding, call: Call) {
  const available = discover(b.account, call).find(
    (o) => o.org === b.org,
  )?.channels;
  check(available, "Buffer organization unavailable");
  return available.filter(
    (c) =>
      b.channels.includes(c.id) &&
      !c.isDisconnected &&
      !c.isLocked &&
      ["twitter", "linkedin", "bluesky"].includes(c.service),
  );
}
export function enableBuffer(dir: string, args: string[]) {
  const b = binding.parse({
    account: args[0],
    org: args[1],
    channels: args.slice(2),
  });
  check(
    connected(b, bufferCall).length === b.channels.length,
    "Check selected Buffer channel IDs",
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(dir + "/buffer.json", JSON.stringify(b), {
    mode: 0o600,
    flag: "wx",
  });
}
export function bufferProject(dir: string) {
  try {
    return binding.parse(
      JSON.parse(readFileSync(dir + "/buffer.json", "utf8")),
    );
  } catch {
    throw new Fault("Run buffer-enable for this project first.");
  }
}
export function bufferDraft(
  dir: string,
  b: Binding,
  args: unknown,
  call: Call = bufferCall,
) {
  const a = inputs.buffer_save_draft.parse(args);
  check(b.channels.includes(a.channel_id), "Channel outside local allowlist");
  const target = connected(b, call).find((c) => c.id === a.channel_id);
  check(target, "Channel disconnected, locked or unsupported");
  const key = digest([b.account, b.org, target.id, a.source_id]);
  const db = new DatabaseSync(dir + "/buffer.sqlite");
  const read = (remote: string) => {
    const result = post.safeParse(call("read", b.account, { id: remote }).post);
    check(
      result.success &&
        result.data.id === remote &&
        result.data.channel.id === target.id,
      "Expected the linked unscheduled Buffer draft",
    );
    return result.data;
  };
  const result = (remote: string, status: string) => ({
    channel_id: target.id,
    service: target.service,
    post_id: remote,
    status,
    remote_status: "draft",
    due_at: null,
  });
  try {
    db.exec(
      "PRAGMA busy_timeout=10000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS drafts (key TEXT PRIMARY KEY, remote TEXT, previous TEXT, pending TEXT); BEGIN IMMEDIATE",
    );
    const row = db.prepare("SELECT * FROM drafts WHERE key=?").get(key);
    const remote = row?.remote as string | undefined;
    check(
      !row || remote,
      "Uncertain Buffer create. Inspect drafts before reconciliation. No retry sent.",
    );
    const prior = remote ? read(remote) : undefined;
    const wanted = digest(a.text);
    if (prior && row) {
      const actual = digest(prior.text);
      check(
        actual === row.previous || actual === row.pending,
        "Remote draft edited outside Omni Publish",
      );
      if (row.pending)
        check(
          actual === row.pending,
          "Uncertain Buffer update. Reconcile before retrying.",
        );
      if (actual === wanted) {
        db.prepare("UPDATE drafts SET previous=?,pending=NULL WHERE key=?").run(
          actual,
          key,
        );
        db.exec("COMMIT");
        return result(prior.id, "unchanged");
      }
    }
    db.prepare("INSERT OR REPLACE INTO drafts VALUES (?,?,?,?)").run(
      key,
      remote ?? null,
      prior ? digest(prior.text) : null,
      wanted,
    );
    db.exec("COMMIT");
    // A durable pending row prevents another process from repeating a lost create.
    const data = prior
      ? call("edit", b.account, {
          channel: target.id,
          id: prior.id,
          original: prior.text,
          text: a.text,
        }).editPost
      : call("create", b.account, { channel: target.id, text: a.text })
          .createPost;
    if (data?.__typename !== "PostActionSuccess") {
      if (
        [
          "InvalidInputError",
          "UnauthorizedError",
          "LimitReachedError",
        ].includes(data?.__typename)
      ) {
        if (prior)
          db.prepare("UPDATE drafts SET pending=NULL WHERE key=?").run(key);
        else db.prepare("DELETE FROM drafts WHERE key=?").run(key);
        throw new Fault("Buffer rejected the draft: " + data.__typename);
      }
      throw new Fault("Uncertain Buffer write. Check Buffer before retrying.");
    }
    const saved = post.safeParse(data.post);
    check(
      saved.success &&
        saved.data.channel.id === target.id &&
        (!prior || saved.data.id === prior.id),
      "Unexpected Buffer post state. Stop and inspect.",
    );
    const savedId = saved.data.id;
    db.prepare("UPDATE drafts SET remote=? WHERE key=?").run(savedId, key);
    check(
      saved.data.text === a.text && read(savedId).text === a.text,
      "Draft verification failed",
    );
    db.prepare(
      "UPDATE drafts SET previous=?,pending=NULL WHERE key=? AND pending=?",
    ).run(wanted, key, wanted);
    return result(savedId, prior ? "updated" : "created");
  } finally {
    db.close();
  }
}
export function bufferChannels(dir: string) {
  return connected(bufferProject(dir), bufferCall).map(
    ({ id, name, service }) => ({ id, name, service }),
  );
}
