import { run } from "./runtime.js";
import { Fault } from "../contracts.js";
process.once("message", async ({ name, args }) => {
  try {
    process.send!({ result: await run(name, args) });
  } catch (e) {
    process.send!({
      error:
        e instanceof Fault
          ? e.message
          : "Check project setup, journal and article syntax.",
    });
  } finally {
    process.disconnect();
  }
});
