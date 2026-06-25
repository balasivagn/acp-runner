import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";

import {
  PROTOCOL_VERSION,
  client as createAcpClient,
  methods,
  ndJsonStream,
  type ClientContext,
  type InitializeResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
} from "@agentclientprotocol/sdk";

import type { AcpPermissionPolicy, AcpTurnInput, AcpTurnResult } from "./types.js";

export const DEFAULT_ACP_TURN_TIMEOUT_MS = 300_000;

export async function runAcpTurn(input: AcpTurnInput): Promise<AcpTurnResult> {
  const executable = input.command[0];
  if (!executable) {
    throw new Error("ACP runner command must be non-empty.");
  }

  const child = spawn(executable, input.command.slice(1), {
    cwd: input.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });

  let response = "";
  let reasoning = "";
  const connection = createAcpClient({ name: "eve-acp" })
    .onRequest(methods.client.session.requestPermission, (context) =>
      resolvePermissionRequest(context.params, input.permissionPolicy),
    )
    .onNotification(methods.client.session.update, async (context) => {
      const update = context.params.update;
      if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
        response += update.content.text;
        await input.onMessageDelta?.({
          delta: update.content.text,
          text: response,
        });
      } else if (update.sessionUpdate === "agent_thought_chunk" && update.content.type === "text") {
        reasoning += update.content.text;
        await input.onReasoningDelta?.({
          delta: update.content.text,
          text: reasoning,
        });
      }
    })
    .connect(
      ndJsonStream(
        Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
      ),
    );
  const client = connection.agent;

  const turn = async (): Promise<AcpTurnResult> => {
    const initialized = await client.request(methods.agent.initialize, {
      clientCapabilities: {},
      clientInfo: { name: "eve-acp", version: "0.1.0" },
      protocolVersion: PROTOCOL_VERSION,
    });
    assertCompatibleProtocol(initialized);

    const sessionInput: {
      client: ClientContext;
      cwd: string;
      existingSessionId?: string;
      initialized: InitializeResponse;
    } = {
      client,
      cwd: input.cwd,
      initialized,
    };
    if (input.existingSessionId !== undefined) {
      sessionInput.existingSessionId = input.existingSessionId;
    }

    const sessionId = await resolveAcpSessionId(sessionInput);

    const promptResponse = await client.request(methods.agent.session.prompt, {
      prompt: [...input.prompt],
      sessionId,
    });

    return {
      response,
      reasoning,
      sessionId,
      stopReason: promptResponse.stopReason,
    };
  };

  try {
    return await withTimeout(turn(), input.timeoutMs);
  } catch (error) {
    const details = stderr.trim();
    if (details.length > 0) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${message}\nACP process stderr: ${details}`, { cause: error });
    }
    throw error;
  } finally {
    connection.close();
    await terminateChildProcess(child);
  }
}

function assertCompatibleProtocol(initialized: InitializeResponse): void {
  if (initialized.protocolVersion !== PROTOCOL_VERSION) {
    throw new Error(
      `ACP protocol mismatch: eve-acp requested ${PROTOCOL_VERSION}, agent selected ${initialized.protocolVersion}.`,
    );
  }
}

async function resolveAcpSessionId(input: {
  readonly client: ClientContext;
  readonly cwd: string;
  readonly existingSessionId?: string;
  readonly initialized: InitializeResponse;
}): Promise<string> {
  if (input.existingSessionId && input.initialized.agentCapabilities?.loadSession) {
    await input.client.request(methods.agent.session.load, {
      cwd: input.cwd,
      mcpServers: [],
      sessionId: input.existingSessionId,
    });
    return input.existingSessionId;
  }

  const created = await input.client.request(methods.agent.session.new, {
    cwd: input.cwd,
    mcpServers: [],
  });
  return created.sessionId;
}

function resolvePermissionRequest(
  request: RequestPermissionRequest,
  policy: AcpPermissionPolicy,
): RequestPermissionResponse {
  const preferredKind = policy === "allow" ? "allow_once" : "reject_once";
  const option =
    request.options.find((candidate) => candidate.kind === preferredKind) ??
    request.options.find((candidate) =>
      policy === "allow"
        ? candidate.kind.startsWith("allow_")
        : candidate.kind.startsWith("reject_"),
    );

  return option
    ? { outcome: { optionId: option.optionId, outcome: "selected" } }
    : { outcome: { outcome: "cancelled" } };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`ACP prompt timed out after ${timeoutMs}ms.`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

async function terminateChildProcess(child: ReturnType<typeof spawn>): Promise<void> {
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
  if (child.exitCode !== null || child.signalCode !== null) return;

  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  child.kill("SIGTERM");

  let forceKill: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      closed,
      new Promise<void>((resolve) => {
        forceKill = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill("SIGKILL");
          }
          resolve();
        }, 2_000);
      }),
    ]);
  } finally {
    if (forceKill !== undefined) clearTimeout(forceKill);
  }
}
