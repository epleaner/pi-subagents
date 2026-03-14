const RUNTIME_META_PATTERN = /<pi_subagent_runtime>\s*([\s\S]*?)\s*<\/pi_subagent_runtime>/i;
const AGENT_ID_PATTERN = /^agentId:\s*(.+)$/im;

export interface RuntimeMeta {
  agentId?: string;
}

export function buildRuntimeMetaBlock(agentId: string | undefined): string | undefined {
  if (!agentId) return undefined;
  return [
    "<pi_subagent_runtime>",
    `agentId: ${agentId}`,
    "</pi_subagent_runtime>",
  ].join("\n");
}

export function extractRuntimeMeta(prompt: string | undefined): RuntimeMeta {
  const block = String(prompt ?? "").match(RUNTIME_META_PATTERN)?.[1];
  if (!block) return {};

  const agentId = block.match(AGENT_ID_PATTERN)?.[1]?.trim();
  return agentId ? { agentId } : {};
}
