import type { AgentRecord } from "../types.js";

export interface AgentTreeNode {
  record: AgentRecord;
  children: AgentTreeNode[];
}

export interface FlattenedAgentNode {
  record: AgentRecord;
  depth: number;
  isLast: boolean;
  ancestorHasNext: boolean[];
}

export function buildAgentTree(records: AgentRecord[]): AgentTreeNode[] {
  const nodes = records.map((record) => ({ record, children: [] as AgentTreeNode[] }));
  const byId = new Map(nodes.map((node) => [node.record.id, node]));
  const roots: AgentTreeNode[] = [];

  for (const node of nodes) {
    const parentId = node.record.parentAgentId;
    const parent = parentId ? byId.get(parentId) : undefined;
    if (parent && parent !== node) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export function flattenAgentTree(records: AgentRecord[]): FlattenedAgentNode[] {
  const flattened: FlattenedAgentNode[] = [];

  const walk = (nodes: AgentTreeNode[], depth: number, ancestorHasNext: boolean[]) => {
    nodes.forEach((node, index) => {
      const isLast = index === nodes.length - 1;
      flattened.push({
        record: node.record,
        depth,
        isLast,
        ancestorHasNext,
      });
      walk(node.children, depth + 1, [...ancestorHasNext, !isLast]);
    });
  };

  walk(buildAgentTree(records), 0, []);
  return flattened;
}

export function formatTreePrefix(node: Pick<FlattenedAgentNode, "ancestorHasNext" | "isLast">): string {
  const ancestor = node.ancestorHasNext.map((hasNext) => (hasNext ? "│  " : "   ")).join("");
  return ancestor + (node.isLast ? "└─" : "├─");
}

export function formatTreeContinuation(node: Pick<FlattenedAgentNode, "ancestorHasNext" | "isLast">): string {
  const ancestor = node.ancestorHasNext.map((hasNext) => (hasNext ? "│  " : "   ")).join("");
  return ancestor + (node.isLast ? "   " : "│  ");
}
