import {
  bufferDraft,
  bufferProject,
  bufferChannels,
} from "./adapters/buffer.js";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { existsSync, realpathSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config, check, Fault, inputs } from "../contracts.js";
import { exportDrafts } from "../source/export.js";
import { execute } from "./engine.js";
import { Hashnode } from "./adapters/hashnode.js";
import { digest, DevTo } from "./adapters/devto.js";

const folder = process.env.OMNI_CONTENT_ROOT ?? process.cwd();
if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
  // Runs while the modules load, before any caller could catch an error.
  console.error(
    `OMNI_CONTENT_ROOT is not a folder on this computer: ${folder}\nSet it to the full path of the folder that holds your posts.`,
  );
  process.exit(1);
}
export const root = realpathSync(folder);
export const dir = homedir() + "/.omni-publish/" + digest(root);
function needsMac() {
  check(
    process.platform === "darwin",
    "Connecting DEV, Hashnode or Buffer needs macOS, because keys are kept in Keychain. On this computer, use export.",
  );
}
export function settings() {
  let saved: string;
  try {
    saved = readFileSync(dir + "/config.json", "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    needsMac();
    throw new Fault(
      "This folder has no saved account. In a terminal here, run: npx @tahmidbintaslimrafi/omni-publish-mcp init --site https://example.org/blog/ --account YOUR_DEV_USERNAME --allow-drafts. To save files without an account, use the export instead.",
    );
  }
  return config.parse(JSON.parse(saved));
}
// A saved site is fixed, so an assistant cannot redirect canonical links.
export function exportSite(given?: string) {
  const saved =
    process.env.OMNI_EXPORT_SITE ??
    (existsSync(dir + "/config.json") ? settings().site : undefined);
  check(
    saved ?? given,
    "Which site is the original article on? Pass site, such as https://example.org/blog/ (in the terminal: --site https://example.org/blog/).",
  );
  check(
    !saved || !given || saved === given,
    "This folder is set up for " + saved + ". Leave site out.",
  );
  return config.shape.site.parse(saved ?? given);
}
export function native(mode: string, account: string, input = "") {
  needsMac();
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
  check(
    !result.error,
    "The macOS Keychain helper did not start. If you built from source, run npm run native.",
  );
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
  }
  if (name === "export_drafts") {
    const { site, ...rest } = inputs.export_drafts.parse(args);
    return exportDrafts(root, dir, exportSite(site), rest);
  }
  if (name === "buffer_channels") return bufferChannels(dir);
  if (name === "buffer_save_draft")
    return bufferDraft(dir, bufferProject(dir), args);
  const cfg = settings();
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
