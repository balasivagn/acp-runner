import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { runAcpTurn } from "./acp-turn.js";

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "./test-fixtures/echo-acp-agent.mjs",
);

describe("runAcpTurn", () => {
  it("runs a real ACP stdio turn and denies permissions by default", async () => {
    const messages: string[] = [];
    const reasoning: string[] = [];

    const result = await runAcpTurn({
      command: [process.execPath, fixturePath],
      cwd: process.cwd(),
      onMessageDelta: ({ text }) => {
        messages.push(text);
      },
      onReasoningDelta: ({ text }) => {
        reasoning.push(text);
      },
      permissionPolicy: "deny",
      prompt: [{ text: "hello", type: "text" }],
      timeoutMs: 5_000,
    });

    expect(result).toEqual({
      reasoning: "thinking",
      response: "echo: hello; permission=reject",
      sessionId: "new-session",
      stopReason: "end_turn",
    });
    expect(messages).toEqual(["echo: hello; permission=reject"]);
    expect(reasoning).toEqual(["thinking"]);
  });

  it("loads an existing ACP session and can allow permissions", async () => {
    const result = await runAcpTurn({
      command: [process.execPath, fixturePath],
      cwd: process.cwd(),
      existingSessionId: "existing-session",
      permissionPolicy: "allow",
      prompt: [{ text: "follow-up", type: "text" }],
      timeoutMs: 5_000,
    });

    expect(result.response).toBe("echo: follow-up; permission=allow");
    expect(result.sessionId).toBe("existing-session");
  });
});
