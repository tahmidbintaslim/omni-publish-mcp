import { DatabaseSync } from "node:sqlite";
import {
  closeSync,
  openSync,
  fsyncSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { check, type Snapshot } from "../contracts.js";

export type Entry = {
  draftId: string;
  remote: string | null;
  slug: string;
  snapshot: Snapshot;
  revision?: string;
  live?: boolean;
  pending?: {
    target?: string | null;
    operationId: string;
    live: boolean;
    digest: string;
  };
  preview?: { id: string; expires: number; digest: string };
};
type State = {
  version: 1;
  entries: Record<string, Entry>;
  snapshots: Record<string, Snapshot>;
  accountId?: string;
};
export function atomic(path: string, value: unknown, raw = false) {
  const tmp = path + "." + randomUUID();
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeFileSync(
      fd,
      raw && typeof value === "string" ? value : JSON.stringify(value),
    );
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
  const dir = openSync(path.slice(0, path.lastIndexOf("/")), "r");
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}
export const journalName = "/.omni-publish.lock.json";
export function initialize(dir: string) {
  writeFileSync(
    dir + journalName,
    JSON.stringify({ version: 1, entries: {}, snapshots: {} }),
    { flag: "wx", mode: 0o600 },
  );
}
// SQLite owns the cross-process mutex and releases it automatically on crash.
// The JSON journal is independently durable even if this transaction rolls back.
export async function locked<T>(
  dir: string,
  run: (state: State, save: () => void) => Promise<T>,
) {
  const db = new DatabaseSync(dir + "/mutex.sqlite");
  try {
    db.exec("PRAGMA busy_timeout=30000; BEGIN IMMEDIATE");
    const path = dir + journalName;
    const state: State = JSON.parse(readFileSync(path, "utf8"));
    check(
      state.version === 1 && state.entries && state.snapshots,
      "Invalid journal",
    );
    return await run(state, () => atomic(path, state));
  } finally {
    db.close();
  }
}
