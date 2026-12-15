import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reviewDecision } from "../dist/helper/runtime.js";
test("AppKit Cancel button produces a content-bound cancellation", () => {
  const review = JSON.stringify({
    action: "Local cancellation test",
    sample: "Example — no DEV request",
  });
  const result = spawnSync(
    fileURLToPath(new URL("../dist/keychain", import.meta.url)),
    ["check-cancel", "example"],
    {
      env: { ...process.env, OMNI_TEST_CANCEL: "1" },
      input: review,
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.equal(result.status, 0);
  assert.equal(reviewDecision(result.stdout, review), false);
  assert.throws(() => reviewDecision(result.stdout, review + "!"));
});
