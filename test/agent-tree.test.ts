import { describe, expect, it } from "vitest";
import { buildAgentTree, flattenAgentTree } from "../src/ui/agent-tree.js";
import type { AgentRecord } from "../src/types.js";

function record(overrides: Partial<AgentRecord> & Pick<AgentRecord, "id" | "type" | "description" | "status" | "toolUses" | "startedAt">): AgentRecord {
  return {
    id: overrides.id,
    type: overrides.type,
    description: overrides.description,
    status: overrides.status,
    toolUses: overrides.toolUses,
    startedAt: overrides.startedAt,
    parentAgentId: overrides.parentAgentId,
  };
}

describe("agent-tree", () => {
  it("builds a stable parent-child tree from parentAgentId", () => {
    const tree = buildAgentTree([
      record({ id: "parent", type: "task-orchestrator", description: "Parent", status: "running", toolUses: 0, startedAt: 1 }),
      record({ id: "child-a", type: "scout", description: "Child A", status: "running", toolUses: 0, startedAt: 2, parentAgentId: "parent" }),
      record({ id: "child-b", type: "scout", description: "Child B", status: "queued", toolUses: 0, startedAt: 3, parentAgentId: "parent" }),
    ]);

    expect(tree).toHaveLength(1);
    expect(tree[0].record.id).toBe("parent");
    expect(tree[0].children.map((child) => child.record.id)).toEqual(["child-a", "child-b"]);
  });

  it("falls back to root nodes when parentAgentId is missing", () => {
    const tree = buildAgentTree([
      record({ id: "orphan", type: "scout", description: "Orphan", status: "running", toolUses: 0, startedAt: 1, parentAgentId: "missing" }),
    ]);

    expect(tree.map((node) => node.record.id)).toEqual(["orphan"]);
  });

  it("flattens the tree with stable depth and last-sibling markers", () => {
    const flattened = flattenAgentTree([
      record({ id: "parent", type: "task-orchestrator", description: "Parent", status: "running", toolUses: 0, startedAt: 1 }),
      record({ id: "child-a", type: "scout", description: "Child A", status: "running", toolUses: 0, startedAt: 2, parentAgentId: "parent" }),
      record({ id: "child-b", type: "scout", description: "Child B", status: "completed", toolUses: 1, startedAt: 3, parentAgentId: "parent" }),
    ]);

    expect(flattened.map(({ record, depth, isLast }) => ({ id: record.id, depth, isLast }))).toEqual([
      { id: "parent", depth: 0, isLast: true },
      { id: "child-a", depth: 1, isLast: false },
      { id: "child-b", depth: 1, isLast: true },
    ]);
  });
});
