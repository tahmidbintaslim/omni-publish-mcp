import { fork } from "node:child_process";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { root } from "./helper/runtime.js";
import { config, inputs } from "./contracts.js";

export const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };
const local = { readOnlyHint: false, openWorldHint: false };
const remote = { readOnlyHint: false, openWorldHint: true };
const safe = { destructiveHint: false, idempotentHint: true };
// Title and behavior hints that clients show before a tool runs.
const shown = {
  buffer_channels: ["List Buffer channels", { readOnlyHint: true }],
  buffer_save_draft: ["Save a Buffer draft", { ...remote, ...safe }],
  export_drafts: ["Export drafts to files", { ...local, ...safe }],
  validate_and_prepare: ["Check an article", { ...local, ...safe }],
  verify_connections: [
    "Check the connected account",
    { readOnlyHint: true, openWorldHint: true },
  ],
  create_drafts: ["Save a DEV or Hashnode draft", { ...remote, ...safe }],
  preview_payload: ["Prepare a publish review", { ...remote, ...safe }],
  publish_and_syndicate: [
    "Publish after review",
    { ...remote, destructiveHint: true },
  ],
} as const;
const descriptions = {
  buffer_channels:
    "List locally enabled Buffer channels for unscheduled drafts.",
  buffer_save_draft:
    "Save text to an enabled Buffer channel as an unscheduled draft. Reuse source_id to update. Never schedules or publishes.",
  export_drafts:
    "Turn one Markdown or MDX file into ready-to-paste DEV, Hashnode, Medium or Substack drafts on this computer. No account, network access or publishing. Returns file locations and warnings: show both to the author.",
  validate_and_prepare:
    "Check one Markdown or MDX file offline and save a local snapshot. Returns warnings about anything converted: show them to the author.",
  verify_connections:
    "Check the configured DEV or Hashnode account. Unknown scopes and limits are null.",
  create_drafts:
    "Send the snapshot to the configured destination as a draft. Changes to live articles stay local.",
  preview_payload:
    "Create a five-minute review handle for one draft. Review happens locally.",
  publish_and_syndicate:
    "Review one DEV publication or rehearse Hashnode cancellation. Hashnode cannot publish.",
};
function call(name: string, args: unknown) {
  return new Promise<{ result?: unknown; error?: string }>((resolve) => {
    const child = fork(new URL("./helper/worker.js", import.meta.url), [], {
      cwd: root,
      execArgv: [],
      env: {
        HOME: process.env.HOME,
        PATH: "/usr/bin:/bin",
        OMNI_EXPORT_SITE: process.env.OMNI_EXPORT_SITE,
      },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const fail = () =>
      resolve({ error: "Local helper unavailable. Check project setup." });
    child.once("error", fail).once("exit", fail).once("message", resolve);
    child.send({ name, args });
  });
}
export async function serve(draftsOnly = false) {
  if (process.env.OMNI_EXPORT_SITE !== undefined)
    config.shape.site.parse(process.env.OMNI_EXPORT_SITE);
  const server = new McpServer({ name: "omni-publish", version });
  for (const name of Object.keys(inputs) as (keyof typeof inputs)[]) {
    if (process.env.OMNI_EXPORT_SITE !== undefined && name !== "export_drafts")
      continue;
    if (draftsOnly && name === "publish_and_syndicate") continue;
    server.registerTool(
      name,
      {
        title: shown[name][0],
        annotations: shown[name][1],
        description: descriptions[name],
        inputSchema: inputs[name],
      },
      async (args: unknown) => {
        const { result, error } = await call(name, args);
        return {
          isError: !!error,
          content: [
            { type: "text" as const, text: error ?? JSON.stringify(result) },
          ],
        };
      },
    );
  }
  await server.connect(new StdioServerTransport());
}
