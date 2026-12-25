/**
 * Exhaustive model checker for the publish lifecycle.
 *
 * Mirrors specs/publish-lifecycle.spk rule for rule, so the state space can be
 * checked in CI without the Spock binary. Spock 0.20 reports the same number of
 * distinct states and generated steps; test/verify.test.ts pins both.
 */
import type { ProjectionMode, PublishLifecycleState } from "@found/core";

/** Number of distinct contents the text can take. Matches `TEXTS` in the spec. */
export const TEXTS = 3;

export interface LifecycleState {
  mode: ProjectionMode;
  /** A redacted placeholder makes no claim, so it needs no citation. */
  redacted: boolean;
  stage: PublishLifecycleState;
  cited: boolean;
  currentContentHash: number;
  reviewedContentHash: number | null;
  livingMention: boolean;
  pii: boolean;
}

/** The design's rules. Switching one off must produce a violation. */
export interface LifecycleRules {
  editRevokes: boolean;
  flagRevokes: boolean;
  reviewNeedsCitation: boolean;
  publishNeedsCleanText: boolean;
}

export const DESIGN_RULES: Readonly<LifecycleRules> = {
  editRevokes: true,
  flagRevokes: true,
  reviewNeedsCitation: true,
  publishNeedsCleanText: true,
};

export interface Step {
  action: string;
  next: LifecycleState;
}

export type InvariantName =
  | "InvNoStaleHashPublished"
  | "InvNoUncitedPublished"
  | "InvNoLivingLeakPublished"
  | "InvMonotonicRevocation";

export interface Violation {
  invariant: InvariantName;
  /** Shortest run that reaches the violation, starting at an initial state. */
  trace: { action: string; state: LifecycleState }[];
}

export interface ModelCheckResult {
  ok: boolean;
  /** Distinct reachable states. */
  states: number;
  /** Steps taken from reachable states, counting each action and argument. */
  edges: number;
  /** States on the longest shortest path, counting the initial one. */
  depth: number;
  publishedStates: number;
  /** True when every reachable state can still reach `published`. */
  canAlwaysPublish: boolean;
  /** At most one violation per invariant, each with a shortest trace. */
  violations: Violation[];
}

function initialStates(): LifecycleState[] {
  const states: LifecycleState[] = [];
  for (const mode of ["public-strict", "family-passcode"] as const) {
    for (const redacted of [false, true]) {
      for (const pii of [false, true]) {
        states.push({
          mode,
          redacted,
          stage: "proposed",
          cited: false,
          currentContentHash: 0,
          reviewedContentHash: null,
          livingMention: false,
          pii,
        });
      }
    }
  }
  return states;
}

function revoked(s: LifecycleState): LifecycleState {
  return { ...s, stage: "proposed", cited: false, reviewedContentHash: null };
}

function isClean(s: LifecycleState): boolean {
  return !s.pii && (s.mode === "family-passcode" || !s.livingMention);
}

function steps(s: LifecycleState, rules: LifecycleRules): Step[] {
  const out: Step[] = [];
  const mayRelease =
    s.reviewedContentHash === s.currentContentHash && (isClean(s) || !rules.publishNeedsCleanText);

  if (s.stage === "proposed") {
    out.push({ action: "addCitation", next: { ...s, stage: "cited", cited: true } });
  }
  if (
    s.stage === "cited" ||
    (s.stage === "proposed" && (s.redacted || !rules.reviewNeedsCitation))
  ) {
    out.push({
      action: "reviewText",
      next: { ...s, stage: "reviewed", reviewedContentHash: s.currentContentHash },
    });
  }
  const edited = rules.editRevokes ? revoked(s) : s;
  for (let text = 0; text < TEXTS; text++) {
    if (text === s.currentContentHash) continue;
    for (const pii of [false, true]) {
      out.push({
        action: `editText(${text}, ${pii})`,
        next: { ...edited, currentContentHash: text, pii },
      });
    }
    if (s.livingMention) {
      out.push({
        action: `stripLivingMention(${text})`,
        next: { ...edited, currentContentHash: text, livingMention: false },
      });
    }
  }
  if (!s.livingMention) {
    out.push({
      action: "flagLivingMention",
      next: { ...(rules.flagRevokes ? revoked(s) : s), livingMention: true },
    });
  }
  if (s.stage === "reviewed" && mayRelease) {
    out.push({ action: "markPublishable", next: { ...s, stage: "publishable" } });
  }
  if (s.stage === "publishable" && mayRelease) {
    out.push({ action: "publish", next: { ...s, stage: "published" } });
  }
  if (s.stage === "published") {
    out.push({ action: "unpublish", next: { ...s, stage: "reviewed" } });
  }
  return out;
}

function brokenStateInvariants(s: LifecycleState): InvariantName[] {
  if (s.stage !== "published") return [];
  const broken: InvariantName[] = [];
  if (s.currentContentHash !== s.reviewedContentHash) broken.push("InvNoStaleHashPublished");
  if (!s.cited && !s.redacted) broken.push("InvNoUncitedPublished");
  if (s.pii || (s.mode === "public-strict" && s.livingMention)) {
    broken.push("InvNoLivingLeakPublished");
  }
  return broken;
}

function revokesOnEdit(from: LifecycleState, to: LifecycleState): boolean {
  return (
    from.currentContentHash === to.currentContentHash ||
    (to.stage === "proposed" && to.reviewedContentHash === null)
  );
}

function key(s: LifecycleState): string {
  return [
    s.mode,
    s.redacted,
    s.stage,
    s.cited,
    s.currentContentHash,
    s.reviewedContentHash,
    s.livingMention,
    s.pii,
  ].join("|");
}

interface Node {
  state: LifecycleState;
  action: string;
  parent: Node | null;
  depth: number;
  /** States with a step into this one. */
  predecessors: Node[];
}

function traceTo(node: Node): Violation["trace"] {
  const trace: Violation["trace"] = [];
  for (let n: Node | null = node; n; n = n.parent) {
    trace.push({ action: n.action, state: n.state });
  }
  return trace.reverse();
}

/** Visit every reachable state breadth-first and check every invariant. */
export function checkLifecycle(rules: LifecycleRules = DESIGN_RULES): ModelCheckResult {
  const nodes = new Map<string, Node>();
  const violations = new Map<InvariantName, Violation>();
  const queue: Node[] = [];
  let edges = 0;

  const visit = (state: LifecycleState, action: string, parent: Node | null): Node => {
    const id = key(state);
    const known = nodes.get(id);
    if (known) return known;
    const node: Node = {
      state,
      action,
      parent,
      depth: parent ? parent.depth + 1 : 1,
      predecessors: [],
    };
    nodes.set(id, node);
    queue.push(node);
    for (const invariant of brokenStateInvariants(state)) {
      if (!violations.has(invariant)) violations.set(invariant, { invariant, trace: traceTo(node) });
    }
    return node;
  };

  for (const state of initialStates()) visit(state, "init", null);

  // `queue` grows while it is walked; the loop ends when no new state appears.
  for (const node of queue) {
    for (const { action, next } of steps(node.state, rules)) {
      edges++;
      visit(next, action, node).predecessors.push(node);
      if (!revokesOnEdit(node.state, next) && !violations.has("InvMonotonicRevocation")) {
        violations.set("InvMonotonicRevocation", {
          invariant: "InvMonotonicRevocation",
          trace: [...traceTo(node), { action, state: next }],
        });
      }
    }
  }

  const published = queue.filter((n) => n.state.stage === "published");
  const reachesPublished = new Set(published);
  for (const node of reachesPublished) {
    for (const predecessor of node.predecessors) reachesPublished.add(predecessor);
  }
  const canAlwaysPublish = reachesPublished.size === nodes.size;

  return {
    ok: violations.size === 0 && canAlwaysPublish,
    states: nodes.size,
    edges,
    depth: Math.max(...queue.map((n) => n.depth)),
    publishedStates: published.length,
    canAlwaysPublish,
    violations: [...violations.values()],
  };
}

export interface MutationResult {
  rule: keyof LifecycleRules;
  expected: InvariantName[];
  found: InvariantName[];
  ok: boolean;
}

const MUTATIONS: Record<keyof LifecycleRules, InvariantName[]> = {
  editRevokes: ["InvNoStaleHashPublished", "InvMonotonicRevocation"],
  flagRevokes: ["InvNoLivingLeakPublished"],
  reviewNeedsCitation: ["InvNoUncitedPublished"],
  publishNeedsCleanText: ["InvNoLivingLeakPublished"],
};

/** Drop each rule in turn and confirm the checker notices. */
export function checkMutations(): MutationResult[] {
  return (Object.keys(MUTATIONS) as (keyof LifecycleRules)[]).map((rule) => {
    const expected = MUTATIONS[rule];
    const found = checkLifecycle({ ...DESIGN_RULES, [rule]: false }).violations.map(
      (v) => v.invariant
    );
    return { rule, expected, found, ok: expected.every((name) => found.includes(name)) };
  });
}

export function formatTrace(violation: Violation): string {
  const lines = violation.trace.map(
    ({ action, state }, i) => `  ${i + 1}. ${action} -> ${JSON.stringify(state)}`
  );
  return [`${violation.invariant} violated:`, ...lines].join("\n");
}
