import { describe, expect, it } from "vitest";
import { buildRuntimeMetaBlock, extractRuntimeMeta } from "../src/runtime-meta.js";

describe("runtime-meta", () => {
  it("round-trips the current agent id through the prompt block", () => {
    const block = buildRuntimeMetaBlock("agent-root-1");

    expect(extractRuntimeMeta(`prefix\n${block}\nsuffix`)).toEqual({
      agentId: "agent-root-1",
    });
  });

  it("returns empty metadata when no runtime block is present", () => {
    expect(extractRuntimeMeta("plain prompt")).toEqual({});
  });
});
