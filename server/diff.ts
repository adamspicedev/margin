// Parses unified diff patches from GitHub's PR files endpoint so we can:
// 1. Annotate diffs with explicit RIGHT/LEFT line numbers for the AI reviewer.
// 2. Verify every inline comment lands on a real diff line before submitting
//    to GitHub (which otherwise rejects the entire review with HTTP 422).

const hunkHeaderPattern = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export interface ParsedPatch {
  rightLines: Set<number>;
  leftLines: Set<number>;
  annotated: string;
}

export const parseUnifiedPatch = (patch: string): ParsedPatch => {
  const rightLines = new Set<number>();
  const leftLines = new Set<number>();
  const out: string[] = [];

  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const raw of patch.split("\n")) {
    const header = hunkHeaderPattern.exec(raw);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      inHunk = true;
      out.push(raw);
    } else if (!inHunk) {
      out.push(raw);
    } else if (raw.startsWith("+")) {
      rightLines.add(newLine);
      out.push(`R${newLine} ${raw}`);
      newLine += 1;
    } else if (raw.startsWith("-")) {
      leftLines.add(oldLine);
      out.push(`L${oldLine} ${raw}`);
      oldLine += 1;
    } else if (raw.startsWith("\\")) {
      out.push(raw);
    } else {
      // Context line exists on both sides of the hunk.
      leftLines.add(oldLine);
      rightLines.add(newLine);
      out.push(`R${newLine} ${raw}`);
      oldLine += 1;
      newLine += 1;
    }
  }

  return { rightLines, leftLines, annotated: out.join("\n") };
};

export interface ResolvedLocation {
  line: number | null;
  side: "RIGHT" | "LEFT";
  diffValid: boolean;
}

const findNearest = (lines: Set<number>, target: number, maxDelta: number): number | null => {
  if (lines.has(target)) return target;
  for (let d = 1; d <= maxDelta; d += 1) {
    if (lines.has(target + d)) return target + d;
    if (lines.has(target - d)) return target - d;
  }
  return null;
};

// Snaps small off-by-one/two AI line mistakes onto the nearest valid diff line
// within the same file, or flags diffValid=false so submission puts it in the body.
export const resolveCommentLocation = (args: {
  patch: ParsedPatch | undefined;
  line: number | null;
  side: "RIGHT" | "LEFT";
}): ResolvedLocation => {
  const { patch, line, side } = args;
  if (!patch || line === null || line <= 0) {
    return { line: line && line > 0 ? line : null, side, diffValid: false };
  }

  const primary = side === "RIGHT" ? patch.rightLines : patch.leftLines;
  const secondary = side === "RIGHT" ? patch.leftLines : patch.rightLines;
  const secondarySide: "RIGHT" | "LEFT" = side === "RIGHT" ? "LEFT" : "RIGHT";

  if (primary.has(line)) return { line, side, diffValid: true };
  if (secondary.has(line)) return { line, side: secondarySide, diffValid: true };

  const nearPrimary = findNearest(primary, line, 3);
  if (nearPrimary !== null) return { line: nearPrimary, side, diffValid: true };

  const nearSecondary = findNearest(secondary, line, 2);
  if (nearSecondary !== null) return { line: nearSecondary, side: secondarySide, diffValid: true };

  return { line, side, diffValid: false };
};
