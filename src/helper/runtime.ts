import {
  bufferDraft,
  bufferProject,
  bufferChannels,
} from "./adapters/buffer.js";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { realpathSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config, check, Fault, type inputs } from "../contracts.js";
import { exportDrafts } from "../source/export.js";
import { execute } from "./engine.js";
import { Hashnode } from "./adapters/hashnode.js";
import { digest, DevTo } from "./adapters/devto.js";

export const root = realpathSync(
  process.env.OMNI_CONTENT_ROOT ?? process.cwd(),
);
export const dir = homedir() + "/.omni-publish/" + digest(root);
export function settings() {
  return config.parse(JSON.parse(readFileSync(dir + "/config.json", "utf8")));
}
export function native(mode: string, account: string, input = "") {
  const result = spawnSync(
    fileURLToPath(new URL("../keychain", import.meta.url)),
    [mode, account],
    {
      input,
      encoding: "utf8",
      timeout: 180000,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  check(!result.error, "Build the macOS helper with npm run native");
  return result.status === 0 ? result.stdout : null;
}
// A successful process exit alone is never an approval.
export function reviewDecision(reply: string | null, review: string) {
  const hash = createHash("sha256").update(review).digest("hex");
  if (reply === "cancelled " + hash + "\n") return false;
  check(
    reply === "approved " + hash + "\n",
    "No valid local review decision. Action blocked.",
  );
  return true;
}
export function reviewNative(
  mode:
    | "publish"
    | "adopt"
    | "check-cancel"
    | "hashnode-check-cancel"
    | "hashnode-adopt",
  account: string,
  review: string,
) {
  return reviewDecision(native(mode, account, review), review);
}
export async function run(name: keyof typeof inputs, args: unknown) {
  if (process.env.OMNI_EXPORT_SITE !== undefined) {
    check(name === "export_drafts", "Only local export is enabled");
    return exportDrafts(
      root,
      dir,
      config.shape.site.parse(process.env.OMNI_EXPORT_SITE),
      args,
    );
  }
  if (name === "buffer_channels") return bufferChannels(dir);
  if (name === "buffer_save_draft")
    return bufferDraft(dir, bufferProject(dir), args);
  const cfg = settings();
  if (name === "export_drafts") return exportDrafts(root, dir, cfg.site, args);
  return execute(
    {
      root,
      dir,
      config: cfg,
      adapter: () => {
        if (cfg.hashnodePublicationId) {
          const key = native("hashnode-read", cfg.account);
          check(key, "Hashnode token missing or Keychain access denied");
          return new Hashnode(cfg.account, key, cfg.hashnodePublicationId);
        }
        const token = native("read", cfg.account);
        if (!token)
          throw new Fault("DEV key missing or Keychain access denied");
        return new DevTo(cfg.account, token);
      },
      approve: (mode, review) =>
        reviewNative(
          cfg.hashnodePublicationId
            ? mode === "publish"
              ? "hashnode-check-cancel"
              : "hashnode-adopt"
            : mode,
          cfg.account,
          review,
        ),
    },
    name,
    args,
  );
}
