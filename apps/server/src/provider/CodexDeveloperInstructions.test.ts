import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  it("limits the owner handoff instruction to configured staff workspaces", () => {
    const root = "/home/user/projects/team";
    const context = (cwd: string | null, staffRoot?: string) =>
      buildCodexAdditionalContext(
        { model: "test" },
        { browser: true, device: true, homeWidgets: true, cwd, staffRoot },
      );
    const standard = context(null);
    NodeAssert.deepEqual(context(root + "/staff/designer"), standard);
    for (const cwd of [null, root + "-other", root + "/staff/other", root + "/staff/writer/docs"]) {
      NodeAssert.deepEqual(context(cwd, root), standard);
    }
    for (const cwd of [root, root + "/staff/chief-of-staff", root + "/staff/writer"]) {
      const entries = Object.values(context(cwd, root));
      NodeAssert.ok(entries.some(({ value }) => value.includes("project AGENTS.md")));
      for (const { value } of entries) {
        NodeAssert.ok(Buffer.byteLength(value) <= CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES);
      }
    }
  });

  describe.each([
    { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
  ])("with runtime $model", (runtime) => {
    it.each([{ browser: true, device: true }])(
      "keeps every entry within Codex's per-entry cap with tools %j",
      (availability) => {
        const context = buildCodexAdditionalContext(runtime, availability);

        for (const [key, entry] of Object.entries(context)) {
          // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
          const bytes = Buffer.byteLength(entry.value, "utf8");
          const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
          NodeAssert.ok(
            bytes <= limit,
            `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
          );
        }
      },
    );
  });
});
