import { fork } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { root } from "./helper/runtime.js";
import { config, inputs } from "./contracts.js";

const descriptions = {
  buffer_channels:
    "List locally enabled Buffer channels for unscheduled drafts.",
  buffer_save_draft:
    "Save text to an enabled Buffer channel as an unscheduled draft. Reuse source_id to update. Never schedules or publishes.",
  export_drafts:
    "Export local Hashnode, Medium or Substack draft bundles. No authentication, network access, publication or delivery.",
  validate_and_prepare:
    "Validate one project-relative MD or MDX file offline and save a local snapshot.",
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
  const server = new McpServer({ name: "omni-publish", version: "0.1.0" });
  for (const name of Object.keys(inputs) as (keyof typeof inputs)[]) {
    if (process.env.OMNI_EXPORT_SITE !== undefined && name !== "export_drafts")
      continue;
    if (draftsOnly && name === "publish_and_syndicate") continue;
    server.registerTool(
      name,
      { description: descriptions[name], inputSchema: inputs[name] },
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
