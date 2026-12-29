import { createHash } from "node:crypto";
import { mkdirSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { unified } from "unified";
import { stringify as yaml } from "yaml";
import parse from "remark-parse";
import gfm from "remark-gfm";
import rehype from "remark-rehype";
import sanitize from "rehype-sanitize";
import stringify from "rehype-stringify";
import { check, inputs } from "../contracts.js";
import { atomic } from "../helper/journal.js";
import { convert } from "./markdown.js";

const sha = (s: string | Buffer) =>
  createHash("sha256").update(s).digest("hex");
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const instructions = {
  devto:
    "Open dev.to/new, switch to the basic Markdown editor and paste the whole of article.md. It stays a draft while it says published: false.",
  hashnode:
    "Paste the contents of article.md into a new Hashnode draft. Enter the title and tags separately. Set the original article URL in the draft settings and review code blocks.",
  medium:
    "Open article.html locally and copy the rendered body into a new Medium story. Enter the title separately. Review tags and set the canonical link in story settings. Leave it as a draft.",
  substack:
    "Open article.html locally and copy the rendered body into a new Substack post. Enter the title separately. Keep the source link at the end. Check formatting and save as a draft without sending email.",
};
const renderer = unified()
  .use(parse)
  .use(gfm)
  .use(rehype)
  .use(sanitize)
  .use(stringify);
function privateDir(path: string) {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  const stat = lstatSync(path);
  check(
    stat.isDirectory() && !(stat.mode & 0o077),
    "Expected a private export directory",
  );
}
function onDisk(file: string) {
  try {
    const st = lstatSync(file);
    check(st.isFile() && st.nlink === 1, "Unsafe export file");
    return readFileSync(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}
export function exportDrafts(
  root: string,
  dir: string,
  site: string,
  args: unknown,
) {
  const { file_path, platforms } = inputs.export_drafts.parse(args);
  const { snapshot, warnings } = convert(root, file_path, site);
  const { source, slug, article } = snapshot;
  const { title, tags, body_markdown, canonical_url } = article;
  const key = sha(source).slice(0, 24);
  const base = join(dir, "exports");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  check(realpathSync(dir) === dir, "Unexpected project state path");
  privateDir(base);
  const lock = new DatabaseSync(join(base, "mutex.sqlite"));
  const db = new DatabaseSync(join(base, "index.sqlite"));
  try {
    // Serialize local writers across the durable plan and per-file renames.
    lock.exec("PRAGMA busy_timeout=30000; BEGIN IMMEDIATE");
    db.exec(
      "CREATE TABLE IF NOT EXISTS bundles (id TEXT PRIMARY KEY, digest TEXT NOT NULL); CREATE TABLE IF NOT EXISTS pending (id TEXT PRIMARY KEY, beforeHashes TEXT NOT NULL, afterHashes TEXT NOT NULL); BEGIN IMMEDIATE",
    );
    const plans = platforms.map((platform) => {
      const folder = join(base, platform, key);
      privateDir(join(base, platform));
      privateDir(folder);
      const markdown =
        body_markdown +
        (platform === "substack"
          ? "\n\n[Original article](" + canonical_url + ")"
          : "") +
        "\n";
      const html = String(renderer.processSync(markdown));
      const rendered =
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer"><title>' +
        escape(title) +
        '</title><link rel="canonical" href="' +
        escape(canonical_url) +
        '"></head><body><article>' +
        html +
        "</article></body></html>\n";
      const metadata = {
        platform,
        source,
        slug,
        title,
        tags: tags ? tags.split(",") : [],
        canonical_url,
        local_only: true,
        send_email: false,
        instructions: instructions[platform],
      };
      const files: Record<string, string> = {
        "article.md":
          platform === "devto"
            ? "---\n" +
              yaml(
                {
                  title,
                  published: false,
                  tags: tags ? tags.replaceAll(",", ", ") : undefined,
                  canonical_url,
                },
                { lineWidth: 0 },
              ) +
              "---\n\n" +
              markdown
            : markdown,
        "article.html": rendered,
        "metadata.json": JSON.stringify(metadata, null, 2) + "\n",
      };
      const id = "local-" + platform + "-" + key;
      const prior = db.prepare("SELECT digest FROM bundles WHERE id=?").get(id);
      const previous = Object.keys(files).map((name) =>
        onDisk(join(folder, name)),
      );
      const before = previous.map((v) => (v === null ? null : sha(v)));
      const after = Object.values(files).map((v) => sha(v));
      const digest = sha(JSON.stringify(after));
      const pending = db
        .prepare("SELECT beforeHashes,afterHashes FROM pending WHERE id=?")
        .get(id);
      if (pending) {
        // An interruption can leave each file in either of the two known states.
        const old = JSON.parse(String(pending.beforeHashes)),
          planned = JSON.parse(String(pending.afterHashes));
        check(
          before.every((v, i) => v === old[i] || v === planned[i]),
          "Manual edits detected during export recovery",
        );
      } else if (prior) {
        check(
          sha(JSON.stringify(before)) === prior.digest,
          "Local export was changed or removed. Preserve your edits and restore the generated files before retrying.",
        );
      } else
        check(
          before.every((v) => v === null),
          "Untracked export files already exist",
        );
      const status = pending
        ? "recovered"
        : !prior
          ? "created"
          : digest === prior.digest
            ? "unchanged"
            : "updated";
      if (status !== "unchanged")
        db.prepare("INSERT OR REPLACE INTO pending VALUES (?,?,?)").run(
          id,
          JSON.stringify(before),
          JSON.stringify(after),
        );
      return { platform, id, folder, digest, files, status, before };
    });
    db.exec("COMMIT");
    db.exec("BEGIN IMMEDIATE");
    for (const plan of plans) {
      if (plan.status === "unchanged") continue;
      for (const [i, [name, text]] of Object.entries(plan.files).entries()) {
        const path = join(plan.folder, name);
        const previous = onDisk(path);
        check(
          (previous === null ? null : sha(previous)) === plan.before[i],
          "Export changed while saving",
        );
        if (sha(text) !== plan.before[i]) atomic(path, text, true);
      }
      db.prepare("INSERT OR REPLACE INTO bundles VALUES (?,?)").run(
        plan.id,
        plan.digest,
      );
      db.prepare("DELETE FROM pending WHERE id=?").run(plan.id);
    }
    db.exec("COMMIT");
    return {
      local_only: true,
      canonical_url,
      warnings,
      exports: plans.map(({ platform, id, folder, digest, status }) => ({
        platform,
        export_id: id,
        directory: folder,
        sha256: digest,
        status,
        primary: ["devto", "hashnode"].includes(platform)
          ? "article.md"
          : "article.html",
      })),
    };
  } finally {
    db.close();
    lock.close();
  }
}

export function describeExport({
  canonical_url,
  warnings,
  exports,
}: ReturnType<typeof exportDrafts>) {
  return [
    ...exports.map(
      (e) =>
        e.platform.padEnd(9) +
        e.status.padEnd(10) +
        join(e.directory, e.primary),
    ),
    "",
    "Original article: " + canonical_url,
    ...(warnings.length
      ? ["", "Check:", ...warnings.map((w) => "- " + w)]
      : []),
    "",
    "Paste each file into that site's editor. Steps are in metadata.json beside it.",
  ].join("\n");
}
