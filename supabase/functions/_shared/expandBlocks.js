// src/locators/playwright.ts
var COUNT = String.raw`[(\[]?\d{1,3}\+?[)\]]?`;

// src/regression/limits.ts
var MAX_BUDGET_MS = 30 * 6e4;

// src/pdf/types.ts
var PDF_LIMITS = { bytes: 25 * 1024 * 1024, pages: 500, characters: 1e6 };

// src/shared/checkpointKinds.ts
var CHECKPOINT_KIND_LABELS = {
  visible: "Visible",
  hidden: "Hidden",
  enabled: "Enabled",
  text_equals: "Text equals",
  text_contains: "Text contains",
  url_matches: "URL matches",
  count: "Item count",
  table: "Table check",
  pdf: "PDF check"
};
var CHECKPOINT_KINDS = Object.keys(CHECKPOINT_KIND_LABELS);
var ELEMENT_CHECKPOINT_KINDS = CHECKPOINT_KINDS.filter((k) => k !== "table" && k !== "pdf");

// src/testcase/branches.ts
var hasBranching = (steps) => steps.some((s) => s.decision || s.branch);
var placed = (step, ref) => {
  const { branch: _old, ...rest } = step;
  return ref ? { ...rest, branch: ref } : rest;
};
function toTree(steps) {
  const root = [];
  const nodes = /* @__PURE__ */ new Map();
  for (const step of steps) {
    const node = { step, then: [], else: [] };
    const parent = step.branch ? nodes.get(step.branch.decisionId) : void 0;
    (parent?.step.decision ? parent[step.branch.path] : root).push(node);
    nodes.set(step.id, node);
  }
  return root;
}
function fromTree(tree) {
  const out = [];
  const walk = (nodes, ref) => {
    for (const node of nodes) {
      out.push({ ...placed(node.step, ref), step: out.length + 1 });
      if (node.step.decision) {
        walk(node.then, { decisionId: node.step.id, path: "then" });
        walk(node.else, { decisionId: node.step.id, path: "else" });
      }
    }
  };
  walk(tree, void 0);
  return out;
}
function activeSteps(steps) {
  const keep = (nodes) => nodes.filter((n) => n.step.included).map((n) => ({ step: n.step, then: keep(n.then), else: keep(n.else) }));
  return hasBranching(steps) ? fromTree(keep(toTree(steps))) : steps.filter((s) => s.included);
}

// src/regression/redact.ts
var SENSITIVE_LABEL = /\b(password|passcode|passwd|pwd|secret|token|api[-_ ]?key|otp|one[- ]time|verification code|cvv|cvc|pin|ssn)\b/i;
var EMAIL_LABEL = /\be-?mail\b/i;
var PHONE_LABEL = /\b(phone|mobile|tel(?:ephone)?|whatsapp)\b/i;
var CARD_LABEL = /\b(card|credit|debit|iban|account number|routing)\b/i;
var PERSONAL_LABEL = /\b(first name|last name|full name|surname|given name|date of birth|dob|birthday|address|street|postcode|zip|passport|national id)\b/i;
var PII_LABEL = new RegExp(
  [SENSITIVE_LABEL, EMAIL_LABEL, PHONE_LABEL, CARD_LABEL, PERSONAL_LABEL].map((r) => r.source).join("|"),
  "i"
);
var SENSITIVE_PARAM = "(?:token|auth|authorization|key|api[-_]?key|apikey|secret|password|passwd|pwd|pass|sig|signature|code|session|sid|access[-_]?token|refresh[-_]?token|id[-_]?token|jwt|otp|csrf|email|phone)";
var URL_PARAM = new RegExp(`([?&;]${SENSITIVE_PARAM}=)[^&\\s"'<>]+`, "gi");

// src/services/exportService.ts
function navigationRoute(action) {
  return action.result.match(/→\s*(\S+)/)?.[1];
}

// src/testdata/plan.ts
var WORD_CHARS = "[\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}]";
var WORD_CHAR = new RegExp(WORD_CHARS, "u");

// src/blocks/model.ts
var isBlockStep = (step) => !!step.blockId;
function stepsAsUsed(steps, use) {
  const [only] = steps;
  if (!only || steps.length > 1 || !use.blockId?.startsWith("lib-")) return [...steps];
  const check = { assertion: use.assertion, assertValue: use.assertValue, target: use.target, frameSelector: use.frameSelector, table: use.table, pdf: use.pdf };
  const own = use.ownCheck ? { action: use.action, expected: use.expected, optional: use.optional, timeoutSec: use.timeoutSec, waitFixed: use.waitFixed, ...check } : { action: use.action, expected: use.expected, ...use.assertion ? check : {}, ...use.optional ? { optional: true } : {} };
  return [{ ...only, ...own }];
}
function routeAfter(action, current) {
  if (action.kind === "navigation") return navigationRoute(action) ?? (action.externalOrigin ? void 0 : current);
  const changed = action.outcome?.urlChangedTo;
  return changed?.startsWith("/") && !action.frameSelector ? changed : current;
}

// src/blocks/expand.ts
var INLINED_SEPARATOR = "~";
function inlinedFrom(actionId) {
  const at = actionId.lastIndexOf(INLINED_SEPARATOR);
  if (at <= 0) return null;
  return { actionId: actionId.slice(0, at), blockStepId: actionId.slice(at + 1).replace(/-assert$/, "") };
}
var missingBlockSelector = (blockId) => `[data-bhramastra-missing-block="${blockId.replace(/[^A-Za-z0-9._-]/g, "_")}"]`;
function expandBlocks(blocks) {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  return (tc) => tc.steps.some(isBlockStep) ? expandTestCase(tc, byId) : tc;
}
function baseRecording(tc, byId) {
  if (tc.recording) return tc.recording;
  const first = tc.steps.filter(isBlockStep).map((s) => byId.get(s.blockId)).find((b) => !!b);
  if (!first) return void 0;
  const session = { ...first.recording.session, id: tc.sessionId };
  return { session, actions: [], checkpoints: [] };
}
function advance(cursor, action) {
  if (!action) return;
  cursor.route = routeAfter(action, cursor.route);
  if (typeof action.sourceTabId === "number") cursor.tab = action.sourceTabId;
  cursor.lastTs = action.timestamp;
}
function expandTestCase(tc, byId) {
  const base = baseRecording(tc, byId);
  const hostActions = new Map((base?.actions ?? []).map((a) => [a.id, a]));
  const cursor = {
    route: base?.session.entryRoute,
    tab: base?.actions.find((a) => typeof a.sourceTabId === "number")?.sourceTabId,
    lastTs: void 0
  };
  const steps = [];
  const added = { steps: [], actions: [], checkpoints: [], variables: [...base?.session.testData ?? []] };
  let use = 0;
  const atDecision = /* @__PURE__ */ new Map();
  const rewound = /* @__PURE__ */ new Set();
  for (const step of activeSteps(tc.steps)) {
    if (step.decision) atDecision.set(step.id, { ...cursor });
    const ref = step.branch;
    if (ref?.path === "else" && !rewound.has(ref.decisionId)) {
      rewound.add(ref.decisionId);
      Object.assign(cursor, atDecision.get(ref.decisionId));
    }
    if (!isBlockStep(step)) {
      steps.push(step);
      if (step.actionId) advance(cursor, hostActions.get(step.actionId));
      continue;
    }
    use += 1;
    const block = byId.get(step.blockId);
    const part = block ? inlineBlock(block, step, use, cursor, tc.sessionId, added.variables) : missingBlock(step, cursor, tc.sessionId);
    steps.push(...part.steps);
    added.actions.push(...part.actions);
    added.checkpoints.push(...part.checkpoints);
    added.variables = part.variables.length ? part.variables : added.variables;
  }
  const renumbered = steps.map((s, i) => ({ ...s, step: i + 1 }));
  if (!base) return { ...tc, steps: renumbered };
  const testData = added.variables.length ? { testData: added.variables } : {};
  return {
    ...tc,
    steps: renumbered,
    recording: {
      session: { ...base.session, ...testData },
      actions: [...base.actions, ...added.actions],
      checkpoints: [...base.checkpoints, ...added.checkpoints]
    }
  };
}
function tabMapper(actions, hostTab, use) {
  const blockTabs = [...new Set(actions.map((a) => a.sourceTabId).filter((t) => typeof t === "number"))];
  const map = new Map(blockTabs.map((t, i) => [t, i === 0 ? hostTab : -(use * 1e3 + i)]));
  return (tab) => typeof tab === "number" ? map.get(tab) : void 0;
}
function mergeVariables(current, incoming) {
  const variables = [...current];
  const renamed = /* @__PURE__ */ new Map();
  for (const v of incoming) {
    const same = variables.find((x) => x.name === v.name);
    if (same && same.envName === v.envName && same.defaultValue === v.defaultValue && same.secret === v.secret) continue;
    if (!same) {
      variables.push(v);
      continue;
    }
    let n = 2;
    while (variables.some((x) => x.name === `${v.name}_${n}`)) n += 1;
    const name = `${v.name}_${n}`;
    renamed.set(v.name, name);
    variables.push({ ...v, name, envName: `${v.envName}_${n}` });
  }
  return { variables, renamed };
}
function inlineBlock(block, blockStep, use, cursor, sessionId, variables) {
  const suffix = `${INLINED_SEPARATOR}${blockStep.id}`;
  const offset = use / 1e3;
  const { session, actions, checkpoints } = block.recording;
  const tab = tabMapper(actions, cursor.tab, use);
  const merged = mergeVariables(variables, session.testData ?? []);
  const byId = new Map(actions.map((a) => [a.id, a]));
  const inlinedActions = actions.map((a) => {
    const sourceTabId = tab(a.sourceTabId);
    const dataRef = a.dataRef ? merged.renamed.get(a.dataRef) ?? a.dataRef : void 0;
    const { sourceTabId: _tab, dataRef: _ref, ...rest } = a;
    return {
      ...rest,
      id: `${a.id}${suffix}`,
      sessionId,
      timestamp: a.timestamp + offset,
      ...sourceTabId !== void 0 ? { sourceTabId } : {},
      ...dataRef ? { dataRef } : {}
    };
  });
  const inlinedChecks = checkpoints.map((c) => {
    const sourceTabId = tab(c.sourceTabId);
    const { sourceTabId: _tab, ...rest } = c;
    return { ...rest, id: `${c.id}${suffix}`, sessionId, createdAt: c.createdAt + offset, ...sourceTabId !== void 0 ? { sourceTabId } : {} };
  });
  const used = stepsAsUsed(block.steps, blockStep);
  const pausesBefore = blockStep.waitFixed && blockStep.timeoutSec ? used.findIndex((s) => s.included !== false) : -1;
  const steps = used.map((s, i) => {
    const { blockId: _nested, actionId, branch: own, ...rest } = s;
    const side = own ? { ...own, decisionId: `${own.decisionId}${suffix}` } : blockStep.branch;
    const wait = i === pausesBefore ? { timeoutSec: blockStep.timeoutSec, waitFixed: true } : !rest.timeoutSec && blockStep.timeoutSec && !blockStep.waitFixed ? { timeoutSec: blockStep.timeoutSec } : {};
    return { ...rest, ...wait, id: `${s.id}${suffix}`, ...side ? { branch: side } : {}, ...actionId && byId.has(actionId) ? { actionId: `${actionId}${suffix}` } : {} };
  });
  const replayed = steps.filter((s) => s.included && s.actionId).map((s) => inlinedActions.find((a) => a.id === s.actionId));
  const entry = entryNavigation(block, replayed[0], cursor, suffix, sessionId);
  const out = { steps, actions: inlinedActions, checkpoints: inlinedChecks, variables: merged.variables };
  if (entry) {
    out.steps = [blockStep.branch ? { ...entry.step, branch: blockStep.branch } : entry.step, ...steps];
    out.actions = [entry.action, ...inlinedActions];
    cursor.route = session.entryRoute;
  }
  for (const action of replayed) advance(cursor, action);
  return out;
}
function entryNavigation(block, first, cursor, suffix, sessionId) {
  const route = block.recording.session.entryRoute;
  if (cursor.route === route) return null;
  if (first?.kind === "navigation" && navigationRoute(first)) return null;
  const id = `entry${suffix}`;
  const timestamp = (cursor.lastTs ?? first?.timestamp ?? block.recording.session.startedAt) - 0.5;
  const action = {
    id,
    sessionId,
    step: 0,
    kind: "navigation",
    elementType: "navigation",
    label: `Open ${route} (start of block "${block.name}")`,
    selector: "window.location",
    timestamp,
    durationMs: 0,
    result: `Route changed \u2192 ${route}`,
    ...first?.pageName ? { pageName: first.pageName } : {},
    ...typeof cursor.tab === "number" ? { sourceTabId: cursor.tab } : {}
  };
  const step = {
    id,
    actionId: id,
    step: 0,
    action: `Open ${route} to start "${block.name}"`,
    expected: `URL matches ${route}`,
    assertion: "url_matches",
    assertValue: route,
    target: "",
    observed: `Block "${block.name}" was recorded starting on ${route}`,
    validation: "inferred",
    included: true,
    edited: true
  };
  return { step, action };
}
function missingBlock(blockStep, cursor, sessionId) {
  const id = `missing-block${INLINED_SEPARATOR}${blockStep.id}`;
  const selector = missingBlockSelector(blockStep.blockId);
  const what = blockStep.action.trim() || "A block step";
  const message = `Missing block: ${what} cannot run. The block was deleted or has not reached this computer; restore it or remove this step.`;
  const timestamp = cursor.lastTs ?? 0;
  const action = { id, sessionId, step: 0, kind: "checkpoint", label: message, selector, timestamp, durationMs: 0, result: "Failed" };
  const checkpoint = { id, sessionId, kind: "visible", selector, expectedValue: "", actualValue: "", status: "pass", createdAt: timestamp };
  const step = {
    id,
    actionId: id,
    step: 0,
    action: message,
    expected: "This step fails until the block is restored or the step is removed.",
    assertion: "visible",
    assertValue: "",
    target: selector,
    observed: "Block not found",
    validation: "failed",
    included: true,
    edited: true
  };
  return { steps: [blockStep.branch ? { ...step, branch: blockStep.branch } : step], actions: [action], checkpoints: [checkpoint], variables: [] };
}
export {
  INLINED_SEPARATOR,
  expandBlocks,
  inlinedFrom,
  mergeVariables,
  missingBlockSelector
};
