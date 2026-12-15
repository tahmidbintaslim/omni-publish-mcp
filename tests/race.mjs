import { workerData as ctx, parentPort } from "node:worker_threads";
import {
  existsSync,
  appendFileSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { execute } from "../dist/helper/engine.js";
const path = ctx.dir + "/remote";
ctx.adapter = () => ({
  verify: async () => ({ accountId: "17" }),
  owned: async () =>
    existsSync(path) ? [JSON.parse(readFileSync(path, "utf8"))] : [],
  write: async (id, article) => {
    appendFileSync(ctx.dir + "/writes", "POST");
    await new Promise((r) => setTimeout(r, 100));
    writeFileSync(
      path,
      JSON.stringify({ article, id: "481", live: false, revision: "1" }),
    );
    return "481";
  },
});
const result = await execute(ctx, "create_drafts", {
  snapshot_id: ctx.snapshot_id,
  platforms: ["devto"],
});
parentPort.postMessage(result.status);
