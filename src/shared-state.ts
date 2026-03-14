import type { AgentRecord } from "./types.js";
import type { AgentActivity } from "./ui/agent-widget.js";

const AGENT_RECORDS_KEY = Symbol.for("pi-subagents:agent-records");
const AGENT_ACTIVITY_KEY = Symbol.for("pi-subagents:agent-activity");

function getSharedMap<T>(key: symbol): Map<string, T> {
  const globalState = globalThis as Record<PropertyKey, unknown>;
  const existing = globalState[key];
  if (existing instanceof Map) return existing as Map<string, T>;

  const created = new Map<string, T>();
  globalState[key] = created;
  return created;
}

export function getSharedAgentRecords(): Map<string, AgentRecord> {
  return getSharedMap<AgentRecord>(AGENT_RECORDS_KEY);
}

export function getSharedAgentActivity(): Map<string, AgentActivity> {
  return getSharedMap<AgentActivity>(AGENT_ACTIVITY_KEY);
}
