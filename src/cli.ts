#!/usr/bin/env -S node --disable-warning=ExperimentalWarning
import {
  enableBuffer,
  bufferCall,
  discover,
} from "./helper/adapters/buffer.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { config, check, explain } from "./contracts.js";
import { describeExport, exportDrafts } from "./source/export.js";
import { dir, root, settings, native, exportSite } from "./helper/runtime.js";
import { initialize } from "./helper/journal.js";
import { serve, version } from "./server.js";
const help = `Omni Publish ${version}: turn one Markdown or MDX article into drafts.

Without an account (any computer):
  export FILE --site https://example.org/blog/ [--platforms devto,hashnode,medium,substack] [--json]

Connect an account (macOS):
  init --site https://example.org/blog/ --account DEV_USERNAME [--hashnode-publication ID] [--allow-drafts]
  login
  buffer-login
  buffer-enable ACCOUNT ORG CHANNEL...

For Claude, Codex and other MCP clients:
  serve-drafts   drafts only (default)
  serve          also DEV publishing, after a review on this Mac

Guide: https://github.com/tahmidbintaslim/omni-publish-mcp#readme`;
try {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "buffer-login") {
    check(!args.length, "Enter the key only in the macOS dialog");
    const profile = bufferCall("login", "discover");
    console.log(
      JSON.stringify(
        { account: profile.id, organizations: discover(profile.id) },
        null,
        2,
      ),
    );
  } else if (cmd === "buffer-enable") {
    enableBuffer(dir, args);
    console.log("Enabled selected Buffer channels for private drafts.");
  } else if (cmd === "export") {
    const { positionals, values } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        site: { type: "string" },
        platforms: { type: "string" },
        json: { type: "boolean" },
      },
    });
    check(
      positionals.length === 1,
      "Name one article: export path/to/article.md --site https://example.org/blog/",
    );
    const site = values.site
      ? config.shape.site.parse(values.site)
      : exportSite();
    const platforms = (
      values.platforms ?? "devto,hashnode,medium,substack"
    ).split(",");
    const result = exportDrafts(root, dir, site, {
      file_path: positionals[0],
      platforms,
    });
    console.log(
      values.json || !process.stdout.isTTY
        ? JSON.stringify(result, null, 2)
        : describeExport(result),
    );
  } else if (cmd === "init") {
    const { values } = parseArgs({
      args,
      options: {
        site: { type: "string" },
        "hashnode-publication": { type: "string" },
        account: { type: "string" },
        "allow-drafts": { type: "boolean" },
      },
    });
    const cfg = config.parse({
      site: values.site,
      hashnodePublicationId: values["hashnode-publication"],
      account: values.account,
      allowDrafts: !!values["allow-drafts"],
    });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    initialize(dir);
    writeFileSync(dir + "/config.json", JSON.stringify(cfg), {
      mode: 0o600,
      flag: "wx",
    });
    console.log("Initialized local project state in " + dir);
  } else if (cmd === "login") {
    check(args.length === 0, "Use login without arguments");
    check(
      native(
        settings().hashnodePublicationId ? "hashnode-profile" : "store",
        settings().account,
      ) !== null,
      "Keychain setup cancelled or failed",
    );
    console.log("Saved publishing key in Keychain.");
  } else if (!cmd || cmd === "serve-drafts") await serve(true);
  else if (cmd === "serve") await serve();
  else if (["help", "--help", "-h"].includes(cmd)) console.log(help);
  else if (["--version", "-v"].includes(cmd)) console.log(version);
  else check(false, 'Unknown command "' + cmd + '".\n\n' + help);
} catch (e) {
  const { code, message } = e as NodeJS.ErrnoException;
  console.error(
    code?.startsWith("ERR_PARSE_ARGS")
      ? message
      : code === "EEXIST"
        ? "This folder is already set up. Its settings are in " + dir
        : explain(e, "Something went wrong reading this folder's saved state."),
  );
  process.exitCode = 1;
}
