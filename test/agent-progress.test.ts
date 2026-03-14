import { describe, expect, it } from "vitest";
import {
  buildLiveActivity,
  buildNestedAgentReport,
  collectNestedAgentSummaries,
  formatNestedAgentSummaryLines,
  waitForAgentCompletion,
} from "../src/agent-progress.js";

describe("agent-progress", () => {
  it("collects nested agent summaries from Agent and get_subagent_result tool results", () => {
    const messages = [
      {
        role: "toolResult",
        toolName: "Agent",
        content: [{ type: "text", text: "Agent started in background.\nAgent ID: child-1\nType: Worker\nDescription: Implement retry banner" }],
        details: {
          agentId: "child-1",
          displayName: "Worker",
          description: "Implement retry banner",
          status: "background",
        },
      },
      {
        role: "toolResult",
        toolName: "get_subagent_result",
        content: [{ type: "text", text: "Agent: child-1\nType: Worker | Status: completed | Tool uses: 3 | Duration: 12.0s\nDescription: Implement retry banner\n\nDone." }],
      },
      {
        role: "toolResult",
        toolName: "Agent",
        content: [{ type: "text", text: "Agent queued in background.\nAgent ID: child-2\nType: Reviewer\nDescription: Review retry banner\nPosition: queued (max 4 concurrent)" }],
      },
    ];

    expect(collectNestedAgentSummaries(messages)).toEqual([
      {
        id: "child-1",
        displayName: "Worker",
        description: "Implement retry banner",
        status: "completed",
        toolUses: 3,
        duration: "12.0s",
      },
      {
        id: "child-2",
        displayName: "Reviewer",
        description: "Review retry banner",
        status: "queued",
      },
    ]);
  });

  it("formats nested agent summaries for multiline progress output", () => {
    const lines = formatNestedAgentSummaryLines([
      { id: "1", displayName: "Worker", description: "Implement retry banner", status: "running", toolUses: 2, duration: "4.0s" },
      { id: "2", displayName: "Reviewer", description: "Review retry banner", status: "queued" },
    ]);

    expect(lines).toEqual([
      "↳ Worker — Implement retry banner (running · 2 tool uses · 4.0s)",
      "↳ Reviewer — Review retry banner (queued)",
    ]);
  });

  it("builds live activity with nested agent lines appended", () => {
    const activity = buildLiveActivity("searching…", [
      {
        role: "toolResult",
        toolName: "Agent",
        content: [{ type: "text", text: "Agent started in background.\nAgent ID: child-1\nType: Worker\nDescription: Implement retry banner" }],
      },
    ]);

    expect(activity).toBe([
      "searching…",
      "↳ Worker — Implement retry banner (running)",
    ].join("\n"));
  });

  it("builds a completed nested-agent report from child session messages", () => {
    const report = buildNestedAgentReport([
      {
        role: "toolResult",
        toolName: "Agent",
        content: [{ type: "text", text: "Agent started in background.\nAgent ID: child-1\nType: Worker\nDescription: Implement retry banner" }],
        details: {
          agentId: "child-1",
          displayName: "Worker",
          description: "Implement retry banner",
          status: "background",
        },
      },
      {
        role: "toolResult",
        toolName: "Agent",
        content: [{ type: "text", text: "Agent queued in background.\nAgent ID: child-2\nType: Reviewer\nDescription: Review retry banner" }],
        details: {
          agentId: "child-2",
          displayName: "Reviewer",
          description: "Review retry banner",
          status: "queued",
        },
      },
      {
        role: "toolResult",
        toolName: "get_subagent_result",
        content: [{ type: "text", text: "Agent: child-1\nType: Worker | Status: completed | Tool uses: 3 | Duration: 12.0s\nDescription: Implement retry banner\n\nDone." }],
      },
      {
        role: "toolResult",
        toolName: "get_subagent_result",
        content: [{ type: "text", text: "Agent: child-2\nType: Reviewer | Status: running | Tool uses: 1 | Duration: 5.0s\nDescription: Review retry banner\n\nStill working." }],
      },
    ]);

    expect(report).toBe([
      "Nested agents:",
      "- Worker — Implement retry banner (completed · 3 tool uses · 12.0s)",
      "- Reviewer — Review retry banner (running · 1 tool use · 5.0s)",
    ].join("\n"));
  });

  it("stops waiting as soon as the record completes", async () => {
    const record = { status: "running" };
    let ticks = 0;
    setTimeout(() => {
      record.status = "completed";
    }, 5);

    await waitForAgentCompletion(record, undefined, () => {
      ticks += 1;
    }, 1);

    expect(ticks).toBeGreaterThan(0);
  });

  it("aborts wait polling when the caller signal aborts", async () => {
    const controller = new AbortController();
    const record = { status: "running" };
    setTimeout(() => controller.abort(), 5);

    await expect(waitForAgentCompletion(record, controller.signal, () => {}, 50)).rejects.toThrow(
      "get_subagent_result wait aborted",
    );
  });
});
