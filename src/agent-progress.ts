import { extractText } from "./context.js";

export interface NestedAgentSummary {
  id: string;
  displayName: string;
  description?: string;
  status: string;
  toolUses?: number;
  duration?: string;
}

export interface WaitableAgentRecord {
  status: string;
}

const RUNNING_STATUSES = new Set(["queued", "running"]);
const AGENT_ID_PATTERN = /^Agent ID:\s*(.+)$/im;
const AGENT_RESULT_ID_PATTERN = /^Agent:\s*(.+)$/im;
const DESCRIPTION_PATTERN = /^Description:\s*(.+)$/im;
const TYPE_PATTERN = /^Type:\s*([^|\n]+)/im;
const RESULT_STATUS_PATTERN = /Status:\s*([^|\n]+)/i;
const TOOL_USES_PATTERN = /Tool uses:\s*(\d+)/i;
const DURATION_PATTERN = /Duration:\s*([^|\n]+)/i;

function normalizeStatus(status: string | undefined): string {
  const normalized = String(status ?? "").trim().toLowerCase();
  if (!normalized) return "unknown";
  if (normalized === "background") return "running";
  return normalized;
}

function parseToolResultText(message: unknown): string {
  const content = (message as { content?: unknown })?.content;
  return Array.isArray(content) ? extractText(content as unknown[]) : "";
}

function parseAgentToolResult(text: string): NestedAgentSummary | undefined {
  const id = text.match(AGENT_ID_PATTERN)?.[1]?.trim();
  if (!id) return undefined;

  const displayName = text.match(TYPE_PATTERN)?.[1]?.trim() ?? "Agent";
  const description = text.match(DESCRIPTION_PATTERN)?.[1]?.trim();
  const status = text.includes("queued") ? "queued" : "running";

  return { id, displayName, description, status };
}

function parseGetResultToolResult(text: string): NestedAgentSummary | undefined {
  const id = text.match(AGENT_RESULT_ID_PATTERN)?.[1]?.trim();
  if (!id) return undefined;

  const displayName = text.match(TYPE_PATTERN)?.[1]?.trim() ?? "Agent";
  const description = text.match(DESCRIPTION_PATTERN)?.[1]?.trim();
  const status = normalizeStatus(text.match(RESULT_STATUS_PATTERN)?.[1]);
  const toolUses = Number(text.match(TOOL_USES_PATTERN)?.[1] ?? "");
  const duration = text.match(DURATION_PATTERN)?.[1]?.trim();

  return {
    id,
    displayName,
    description,
    status,
    toolUses: Number.isFinite(toolUses) ? toolUses : undefined,
    duration,
  };
}

export function collectNestedAgentSummaries(messages: unknown[]): NestedAgentSummary[] {
  const summaries = new Map<string, NestedAgentSummary>();

  for (const message of messages) {
    if ((message as { role?: string })?.role !== "toolResult") continue;

    const toolName = String((message as { toolName?: unknown }).toolName ?? "");
    const details = (message as { details?: Record<string, unknown> }).details;
    const detailMap = details ?? {};
    let parsed: NestedAgentSummary | undefined;

    if (toolName === "Agent") {
      const id = typeof detailMap.agentId === "string" ? detailMap.agentId : undefined;
      if (id) {
        parsed = {
          id,
          displayName: typeof detailMap.displayName === "string" ? detailMap.displayName : "Agent",
          description: typeof detailMap.description === "string" ? detailMap.description : undefined,
          status: normalizeStatus(typeof detailMap.status === "string" ? detailMap.status : "background"),
          toolUses: typeof detailMap.toolUses === "number" ? detailMap.toolUses : undefined,
        };
      }
      parsed ??= parseAgentToolResult(parseToolResultText(message));
    } else if (toolName === "get_subagent_result") {
      parsed = parseGetResultToolResult(parseToolResultText(message));
    }

    if (!parsed) continue;
    const existing = summaries.get(parsed.id);
    summaries.set(parsed.id, { ...existing, ...parsed });
  }

  return [...summaries.values()];
}

export function formatNestedAgentSummaryLines(summaries: NestedAgentSummary[], maxLines = 4): string[] {
  if (summaries.length === 0) return [];

  const visible = summaries.slice(0, maxLines);
  const lines = visible.map((summary) => {
    const label = summary.description ? `${summary.displayName} — ${summary.description}` : summary.displayName;
    const extras: string[] = [summary.status];
    if (typeof summary.toolUses === "number") extras.push(`${summary.toolUses} tool use${summary.toolUses === 1 ? "" : "s"}`);
    if (summary.duration) extras.push(summary.duration);
    return `↳ ${label} (${extras.join(" · ")})`;
  });

  const remaining = summaries.length - visible.length;
  if (remaining > 0) lines.push(`↳ +${remaining} more nested agent${remaining === 1 ? "" : "s"}`);
  return lines;
}

export function buildLiveActivity(baseActivity: string, messages: unknown[], maxNestedLines = 4): string {
  const nestedLines = formatNestedAgentSummaryLines(collectNestedAgentSummaries(messages), maxNestedLines);
  return nestedLines.length === 0 ? baseActivity : [baseActivity, ...nestedLines].join("\n");
}

export function buildNestedAgentReport(messages: unknown[], maxLines = 8): string {
  const nestedLines = formatNestedAgentSummaryLines(collectNestedAgentSummaries(messages), maxLines)
    .map((line) => line.replace(/^↳\s*/, "- "));
  return nestedLines.length === 0 ? "" : ["Nested agents:", ...nestedLines].join("\n");
}

export async function waitForAgentCompletion(
  record: WaitableAgentRecord,
  signal: AbortSignal | undefined,
  onTick: () => void,
  pollMs = 1000,
): Promise<void> {
  while (RUNNING_STATUSES.has(record.status)) {
    if (signal?.aborted) {
      throw new Error("get_subagent_result wait aborted");
    }
    onTick();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, pollMs);

      const onAbort = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(new Error("get_subagent_result wait aborted"));
      };

      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}
