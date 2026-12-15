#!/usr/bin/env node
import {
  enableBuffer,
  bufferCall,
  discover,
} from "./helper/adapters/buffer.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { config, check, Fault } from "./contracts.js";
import { exportDrafts } from "./source/export.js";
import { dir, root, settings, native } from "./helper/runtime.js";
import { initialize } from "./helper/journal.js";
import { serve } from "./server.js";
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
      options: { site: { type: "string" }, platforms: { type: "string" } },
    });
    check(
      positionals.length === 1,
      "Use export path/to/article.mdx --site https://example.org/blog/",
    );
    const prefix = values.site ?? process.env.OMNI_EXPORT_SITE;
    const site =
      prefix === undefined ? settings().site : config.shape.site.parse(prefix);
    const platforms = (values.platforms ?? "hashnode,medium,substack").split(
      ",",
    );
    console.log(
      JSON.stringify(
        exportDrafts(root, dir, site, { file_path: positionals[0], platforms }),
        null,
        2,
      ),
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
  else
    console.log(
      "omni-publish-mcp init --site https://example.org/blog/ --account username [--hashnode-publication ID] [--allow-drafts] | login | buffer-login | buffer-enable ACCOUNT ORG CHANNEL... | serve | serve-drafts | export FILE --site URL [--platforms hashnode,medium,substack]",
    );
} catch (e) {
  console.error(
    e instanceof Fault
      ? e.message
      : "Check arguments and project setup. Init requires a new project, HTTPS site and DEV username.",
  );
  process.exitCode = 1;
}
