/**
 * agent-widget.ts — Persistent widget showing running/completed agents above the editor.
 *
 * Displays a tree of agents with animated spinners, live stats, and activity descriptions.
 * Uses the callback form of setWidget for themed rendering.
 */

import { truncateToWidth } from "@mariozechner/pi-tui";
import type { AgentManager } from "../agent-manager.js";
import type { AgentRecord, SubagentType } from "../types.js";
import { getConfig } from "../agent-types.js";
import { buildLiveActivity } from "../agent-progress.js";
import { flattenAgentTree, formatTreeContinuation, formatTreePrefix } from "./agent-tree.js";

// ---- Constants ----

/** Maximum number of rendered lines before overflow collapse kicks in. */
const MAX_WIDGET_LINES = 12;

/** Braille spinner frames for animated running indicator. */
export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** Statuses that indicate an error/non-success outcome (used for linger behavior and icon rendering). */
export const ERROR_STATUSES = new Set(["error", "aborted", "steered", "stopped"]);

/** Tool name → human-readable action for activity descriptions. */
const TOOL_DISPLAY: Record<string, string> = {
  read: "reading",
  bash: "running command",
  edit: "editing",
  write: "writing",
  grep: "searching",
  find: "finding files",
  ls: "listing",
};

// ---- Types ----

export type Theme = {
  fg(color: string, text: string): string;
  bold(text: string): string;
};

export type UICtx = {
  setStatus(key: string, text: string | undefined): void;
  setWidget(
    key: string,
    content: undefined | ((tui: any, theme: Theme) => { render(): string[]; invalidate(): void }),
    options?: { placement?: "aboveEditor" | "belowEditor" },
  ): void;
};

/** Per-agent live activity state. */
export interface AgentActivity {
  activeTools: Map<string, string>;
  toolUses: number;
  tokens: string;
  responseText: string;
  session?: { getSessionStats(): { tokens: { total: number } }; messages?: unknown[] };
}

/** Metadata attached to Agent tool results for custom rendering. */
export interface AgentDetails {
  displayName: string;
  description: string;
  subagentType: string;
  toolUses: number;
  tokens: string;
  durationMs: number;
  status: "queued" | "running" | "completed" | "steered" | "aborted" | "stopped" | "error" | "background";
  /** Human-readable description of what the agent is currently doing. */
  activity?: string;
  /** Current spinner frame index (for animated running indicator). */
  spinnerFrame?: number;
  /** Short model name if different from parent (e.g. "haiku", "sonnet"). */
  modelName?: string;
  /** Notable config tags (e.g. ["thinking: high", "isolated"]). */
  tags?: string[];
  agentId?: string;
  error?: string;
}

// ---- Formatting helpers ----

/** Format a token count compactly: "33.8k token", "1.2M token". */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M token`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k token`;
  return `${count} token`;
}

/** Format milliseconds as human-readable duration. */
export function formatMs(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Format duration from start/completed timestamps. */
export function formatDuration(startedAt: number, completedAt?: number): string {
  if (completedAt) return formatMs(completedAt - startedAt);
  return `${formatMs(Date.now() - startedAt)} (running)`;
}

/** Get display name for any agent type (built-in or custom). */
export function getDisplayName(type: SubagentType): string {
  return getConfig(type).displayName;
}

/** Short label for prompt mode: "twin" for append, nothing for replace (the default). */
export function getPromptModeLabel(type: SubagentType): string | undefined {
  const config = getConfig(type);
  return config.promptMode === "append" ? "twin" : undefined;
}

/** Truncate text to a single line, max `len` chars. */
function truncateLine(text: string, len = 60): string {
  const line = text.split("\n").find(l => l.trim())?.trim() ?? "";
  if (line.length <= len) return line;
  return line.slice(0, len) + "…";
}

/** Build a human-readable activity string from currently-running tools or response text. */
export function describeActivity(activeTools: Map<string, string>, responseText?: string): string {
  if (activeTools.size > 0) {
    const groups = new Map<string, number>();
    for (const toolName of activeTools.values()) {
      const action = TOOL_DISPLAY[toolName] ?? toolName;
      groups.set(action, (groups.get(action) ?? 0) + 1);
    }

    const parts: string[] = [];
    for (const [action, count] of groups) {
      if (count > 1) {
        parts.push(`${action} ${count} ${action === "searching" ? "patterns" : "files"}`);
      } else {
        parts.push(action);
      }
    }
    return parts.join(", ") + "…";
  }

  // No tools active — show truncated response text if available
  if (responseText && responseText.trim().length > 0) {
    return truncateLine(responseText);
  }

  return "thinking…";
}

// ---- Widget manager ----

export class AgentWidget {
  private uiCtx: UICtx | undefined;
  private widgetFrame = 0;
  private widgetInterval: ReturnType<typeof setInterval> | undefined;
  /** Tracks how many turns each finished agent has survived. Key: agent ID, Value: turns since finished. */
  private finishedTurnAge = new Map<string, number>();
  /** How many extra turns errors/aborted agents linger (completed agents clear after 1 turn). */
  private static readonly ERROR_LINGER_TURNS = 2;

  constructor(
    private manager: AgentManager,
    private agentActivity: Map<string, AgentActivity>,
  ) {}

  /** Set the UI context (grabbed from first tool execution). */
  setUICtx(ctx: UICtx) {
    this.uiCtx = ctx;
  }

  /**
   * Called on each new turn (tool_execution_start).
   * Ages finished agents and clears those that have lingered long enough.
   */
  onTurnStart() {
    // Age all finished agents
    for (const [id, age] of this.finishedTurnAge) {
      this.finishedTurnAge.set(id, age + 1);
    }
    // Trigger a widget refresh (will filter out expired agents)
    this.update();
  }

  /** Ensure the widget update timer is running. */
  ensureTimer() {
    if (!this.widgetInterval) {
      this.widgetInterval = setInterval(() => this.update(), 80);
    }
  }

  /** Check if a finished agent should still be shown in the widget. */
  private shouldShowFinished(agentId: string, status: string): boolean {
    const age = this.finishedTurnAge.get(agentId) ?? 0;
    const maxAge = ERROR_STATUSES.has(status) ? AgentWidget.ERROR_LINGER_TURNS : 1;
    return age < maxAge;
  }

  /** Record an agent as finished (call when agent completes). */
  markFinished(agentId: string) {
    if (!this.finishedTurnAge.has(agentId)) {
      this.finishedTurnAge.set(agentId, 0);
    }
  }

  private buildVisibleAgents(allAgents: AgentRecord[]): AgentRecord[] {
    return allAgents.filter((agent) => {
      if (agent.status === "running" || agent.status === "queued") return true;
      return Boolean(agent.completedAt && this.shouldShowFinished(agent.id, agent.status));
    });
  }

  private renderHeader(record: AgentRecord, theme: Theme, frame: string): string {
    const name = getDisplayName(record.type);
    const modeLabel = getPromptModeLabel(record.type);
    const modeTag = modeLabel ? ` ${theme.fg("dim", `(${modeLabel})`)}` : "";
    const bg = this.agentActivity.get(record.id);
    const toolUses = bg?.toolUses ?? record.toolUses;
    let tokenText = "";
    if (bg?.session) {
      try { tokenText = formatTokens(bg.session.getSessionStats().tokens.total); } catch { /* */ }
    }

    if (record.status === "running") {
      const parts: string[] = [];
      if (toolUses > 0) parts.push(`${toolUses} tool use${toolUses === 1 ? "" : "s"}`);
      if (tokenText) parts.push(tokenText);
      parts.push(formatMs(Date.now() - record.startedAt));
      return `${theme.fg("accent", frame)} ${theme.bold(name)}${modeTag}  ${theme.fg("muted", record.description)} ${theme.fg("dim", "·")} ${theme.fg("dim", parts.join(" · "))}`;
    }

    if (record.status === "queued") {
      return `${theme.fg("muted", "◦")} ${theme.fg("dim", name)}${modeTag}  ${theme.fg("dim", record.description)} ${theme.fg("dim", "· queued")}`;
    }

    let icon: string;
    let statusText: string;
    if (record.status === "completed") {
      icon = theme.fg("success", "✓");
      statusText = "";
    } else if (record.status === "steered") {
      icon = theme.fg("warning", "✓");
      statusText = theme.fg("warning", " (turn limit)");
    } else if (record.status === "stopped") {
      icon = theme.fg("dim", "■");
      statusText = theme.fg("dim", " stopped");
    } else if (record.status === "error") {
      icon = theme.fg("error", "✗");
      const errMsg = record.error ? `: ${record.error.slice(0, 60)}` : "";
      statusText = theme.fg("error", ` error${errMsg}`);
    } else {
      icon = theme.fg("error", "✗");
      statusText = theme.fg("warning", " aborted");
    }

    const parts: string[] = [];
    if (toolUses > 0) parts.push(`${toolUses} tool use${toolUses === 1 ? "" : "s"}`);
    if (tokenText) parts.push(tokenText);
    parts.push(formatMs((record.completedAt ?? Date.now()) - record.startedAt));
    return `${icon} ${theme.fg("dim", name)}${modeTag}  ${theme.fg("dim", record.description)} ${theme.fg("dim", "·")} ${theme.fg("dim", parts.join(" · "))}${statusText}`;
  }

  private renderActivityLines(record: AgentRecord, theme: Theme): string[] {
    if (record.status !== "running") return [];
    const bg = this.agentActivity.get(record.id);
    const activity = buildLiveActivity(
      describeActivity(bg?.activeTools ?? new Map(), bg?.responseText),
      bg?.session?.messages ?? record.session?.messages ?? [],
    );
    return activity.split("\n").filter(Boolean).map((line, index) => `${index === 0 ? "  ⎿  " : "     "}${theme.fg("dim", line)}`);
  }

  /** Force an immediate widget update. */
  update() {
    if (!this.uiCtx) return;
    const allAgents = this.manager.listAgents();
    const visibleAgents = this.buildVisibleAgents(allAgents);
    const runningCount = visibleAgents.filter((a) => a.status === "running").length;
    const queuedCount = visibleAgents.filter((a) => a.status === "queued").length;
    const hasActive = runningCount > 0 || queuedCount > 0;

    if (visibleAgents.length === 0) {
      this.uiCtx.setWidget("agents", undefined);
      this.uiCtx.setStatus("subagents", undefined);
      if (this.widgetInterval) { clearInterval(this.widgetInterval); this.widgetInterval = undefined; }
      for (const [id] of this.finishedTurnAge) {
        if (!allAgents.some(a => a.id === id)) this.finishedTurnAge.delete(id);
      }
      return;
    }

    if (hasActive) {
      const statusParts: string[] = [];
      if (runningCount > 0) statusParts.push(`${runningCount} running`);
      if (queuedCount > 0) statusParts.push(`${queuedCount} queued`);
      const total = runningCount + queuedCount;
      this.uiCtx.setStatus("subagents", `${statusParts.join(", ")} agent${total === 1 ? "" : "s"}`);
    } else {
      this.uiCtx.setStatus("subagents", undefined);
    }

    this.widgetFrame++;
    const frame = SPINNER[this.widgetFrame % SPINNER.length];
    const flattened = flattenAgentTree(visibleAgents);

    this.uiCtx.setWidget("agents", (tui, theme) => {
      const w = tui.terminal.columns;
      const truncate = (line: string) => truncateToWidth(line, w);
      const headingColor = hasActive ? "accent" : "dim";
      const headingIcon = hasActive ? "●" : "○";
      const lines: string[] = [truncate(theme.fg(headingColor, headingIcon) + " " + theme.fg(headingColor, "Agents"))];
      const bodyLines: string[] = [];

      for (const node of flattened) {
        const prefix = formatTreePrefix(node);
        bodyLines.push(truncate(theme.fg("dim", prefix) + " " + this.renderHeader(node.record, theme, frame)));
        const continuation = formatTreeContinuation(node);
        for (const activityLine of this.renderActivityLines(node.record, theme)) {
          bodyLines.push(truncate(theme.fg("dim", continuation) + activityLine));
        }
      }

      const maxBody = MAX_WIDGET_LINES - 1;
      if (bodyLines.length <= maxBody) {
        lines.push(...bodyLines);
      } else {
        lines.push(...bodyLines.slice(0, maxBody - 1));
        const hidden = bodyLines.length - (maxBody - 1);
        lines.push(truncate(theme.fg("dim", "└─") + ` ${theme.fg("dim", `+${hidden} more`)}`));
      }

      return { render: () => lines, invalidate: () => {} };
    }, { placement: "aboveEditor" });
  }

  dispose() {
    if (this.widgetInterval) {
      clearInterval(this.widgetInterval);
      this.widgetInterval = undefined;
    }
    if (this.uiCtx) {
      this.uiCtx.setWidget("agents", undefined);
      this.uiCtx.setStatus("subagents", undefined);
    }
  }
}
