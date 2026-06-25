import type { ContentBlock } from "@agentclientprotocol/sdk";

export type AcpContentBlock = ContentBlock;

export type AcpPermissionPolicy = "allow" | "deny";

export interface AcpRunnerConfig {
  readonly command: readonly string[];
  readonly permissions?: AcpPermissionPolicy;
  readonly timeoutMs?: number;
}

export interface AcpTurnInput {
  readonly command: readonly string[];
  readonly cwd: string;
  readonly existingSessionId?: string;
  readonly permissionPolicy: AcpPermissionPolicy;
  readonly prompt: readonly AcpContentBlock[];
  readonly timeoutMs: number;
  readonly onMessageDelta?: (input: {
    readonly delta: string;
    readonly text: string;
  }) => void | Promise<void>;
  readonly onReasoningDelta?: (input: {
    readonly delta: string;
    readonly text: string;
  }) => void | Promise<void>;
}

export interface AcpTurnResult {
  readonly response: string;
  readonly reasoning: string;
  readonly sessionId: string;
  readonly stopReason?: string;
}
