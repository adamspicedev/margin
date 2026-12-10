import { describe, expect, it } from "vitest";
import { parseUnifiedPatch, resolveCommentLocation } from "./diff.ts";

const samplePatch = [
  "@@ -10,4 +10,5 @@ export const greet = () => {",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 20;",
  "+const c = 30;",
  " return a + b;",
].join("\n");

describe("parseUnifiedPatch", () => {
  it("tracks exact RIGHT and LEFT diff line numbers and annotates lines", () => {
    const parsed = parseUnifiedPatch(samplePatch);
    expect([...parsed.rightLines]).toEqual([10, 11, 12, 13]);
    expect([...parsed.leftLines]).toEqual([10, 11, 12]);
    expect(parsed.annotated).toContain("L11 -const b = 2;");
    expect(parsed.annotated).toContain("R11 +const b = 20;");
    expect(parsed.annotated).toContain("R12 +const c = 30;");
  });
});

describe("resolveCommentLocation", () => {
  const parsed = parseUnifiedPatch(samplePatch);

  it("keeps an exact RIGHT diff line valid", () => {
    expect(resolveCommentLocation({ patch: parsed, line: 12, side: "RIGHT" })).toEqual({
      line: 12,
      side: "RIGHT",
      diffValid: true,
    });
  });

  it("snaps a minor off-by-one line onto the nearest valid diff line", () => {
    expect(resolveCommentLocation({ patch: parsed, line: 14, side: "RIGHT" })).toEqual({
      line: 13,
      side: "RIGHT",
      diffValid: true,
    });
  });

  it("marks lines far outside any hunk as diffValid=false", () => {
    expect(resolveCommentLocation({ patch: parsed, line: 99, side: "RIGHT" })).toEqual({
      line: 99,
      side: "RIGHT",
      diffValid: false,
    });
  });
});
