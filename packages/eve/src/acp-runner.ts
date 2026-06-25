import { defineRunner } from "eve";

import { DEFAULT_ACP_TURN_TIMEOUT_MS, runAcpTurn } from "@balasivagn/acp-runner-core";
import type { AcpContentBlock, AcpRunnerConfig } from "@balasivagn/acp-runner-core";

export const ACP_SESSION_ID_STATE_KEY = "$acp.sessionId";

export function acpRunner(config: AcpRunnerConfig) {
  validateAcpRunnerConfig(config);

  return defineRunner({
    createStep(context) {
      return async (session, input) => {
        const existingSessionId = readAcpSessionId(session);
        const turnInput = {
          command: config.command,
          cwd: context.cwd ?? process.cwd(),
          permissionPolicy: config.permissions ?? "deny",
          prompt: buildPrompt(session, input),
          timeoutMs: config.timeoutMs ?? DEFAULT_ACP_TURN_TIMEOUT_MS,
        };
        const result = await runAcpTurn(
          existingSessionId === undefined ? turnInput : { ...turnInput, existingSessionId },
        );
        const nextSession = applyAcpResult(session, input, result);

        return context.mode === "task"
          ? { next: { done: true, output: result.response }, session: nextSession }
          : { next: null, session: nextSession };
      };
    },
  });
}

function validateAcpRunnerConfig(config: AcpRunnerConfig): void {
  if (!Array.isArray(config.command) || config.command.length === 0) {
    throw new Error('acpRunner(): "command" must be a non-empty array of strings.');
  }
  for (const entry of config.command) {
    if (typeof entry !== "string" || entry.length === 0) {
      throw new Error('acpRunner(): "command" entries must be non-empty strings.');
    }
  }
  if (config.permissions !== undefined && config.permissions !== "allow" && config.permissions !== "deny") {
    throw new Error('acpRunner(): "permissions" must be either "allow" or "deny".');
  }
  if (
    config.timeoutMs !== undefined &&
    (!Number.isInteger(config.timeoutMs) || config.timeoutMs <= 0)
  ) {
    throw new Error('acpRunner(): "timeoutMs" must be a positive integer when provided.');
  }
}

function buildPrompt(session: RunnerSession, input: RunnerInput | undefined): AcpContentBlock[] {
  const blocks: AcpContentBlock[] = [];
  if (readAcpSessionId(session) === undefined && session.agent.system.trim().length > 0) {
    blocks.push({
      text: `System instructions:\n${session.agent.system}`,
      type: "text",
    });
  }
  for (const context of input?.context ?? []) {
    blocks.push({ text: context, type: "text" });
  }
  if (typeof input?.message === "string") {
    blocks.push({ text: input.message, type: "text" });
  } else if (Array.isArray(input?.message)) {
    for (const part of input.message) {
      if (part.type === "text") {
        blocks.push({ text: part.text, type: "text" });
      }
    }
  }
  return blocks;
}

export function readAcpSessionId(session: RunnerSession): string | undefined {
  const value = session.state?.[ACP_SESSION_ID_STATE_KEY];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function applyAcpResult(
  session: RunnerSession,
  input: RunnerInput | undefined,
  result: { readonly response: string; readonly sessionId: string },
): RunnerSession {
  const history = [...session.history];
  if (input?.message !== undefined) {
    history.push({ content: input.message, role: "user" });
  }
  history.push({
    content: [{ text: result.response, type: "text" }],
    role: "assistant",
  });

  return {
    ...session,
    history,
    state: {
      ...session.state,
      [ACP_SESSION_ID_STATE_KEY]: result.sessionId,
    },
  };
}

type RunnerSession = Parameters<ReturnType<ReturnType<typeof defineRunner>["createStep"]>>[0];
type RunnerInput = Parameters<ReturnType<ReturnType<typeof defineRunner>["createStep"]>>[1];
