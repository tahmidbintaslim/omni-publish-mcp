import { run } from "./runtime.js";
import { explain } from "../contracts.js";
process.once("message", async ({ name, args }) => {
  try {
    process.send!({ result: await run(name, args) });
  } catch (e) {
    process.send!({
      error: explain(
        e,
        "Something went wrong reading this folder's saved state. Nothing was sent.",
      ),
    });
  } finally {
    process.disconnect();
  }
});
