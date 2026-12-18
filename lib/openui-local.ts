import { createParser } from '@openuidev/lang-core';
import type { LocalTextModel } from './local-agent';
import type { WorkspaceState } from './planning';
import {
  buildPanelFacts,
  PANEL_COMPONENT_NAMES,
  panelSpec,
  type PanelFacts,
  type PanelModelStatus,
} from './openui-spec';
import {
  allowedPanelLines,
  buildPanelGrammar,
  buildPanelMessages,
  OPENUI_MAX_LINES,
} from './openui-grammar';

/** A panel is 1–3 validated one-line programs plus an honest label of who chose them. */
export interface LocalPanel {
  mode: 'model' | 'fixed';
  lines: string[];
  reason: string | null;
}

export type PanelParseResult = { ok: true; lines: string[] } | { ok: false; error: string };

const MAX_RAW_CHARS = 400;
const parser = createParser(panelSpec.toJSONSchema());
const componentNames = new Set<string>(PANEL_COMPONENT_NAMES);

/**
 * Validate model output. Every line must be one of the allowed lines for the current
 * facts and must also pass OpenUI's own parser and prop schemas.
 */
export function parsePanelPrograms(raw: string, facts: PanelFacts): PanelParseResult {
  if (raw.length > MAX_RAW_CHARS) return { ok: false, error: 'output too long' };
  const candidates = raw.split('\n').map((candidate) => candidate.trim()).filter(Boolean);
  if (candidates.length === 0) return { ok: false, error: 'empty output' };
  if (candidates.length > OPENUI_MAX_LINES) return { ok: false, error: 'too many lines' };

  const allowed = new Set(allowedPanelLines(facts));
  const lines: string[] = [];
  for (const candidate of candidates) {
    if (!allowed.has(candidate)) return { ok: false, error: `line not allowed: ${candidate.slice(0, 40)}` };
    const error = checkWithOpenUiParser(candidate);
    if (error) return { ok: false, error };
    if (!lines.includes(candidate)) lines.push(candidate);
  }
  return { ok: true, lines };
}

function checkWithOpenUiParser(program: string): string | null {
  const parsed = parser.parse(program);
  if (parsed.meta.incomplete) return 'incomplete program';
  if (parsed.meta.errors.length > 0) return `parse: ${parsed.meta.errors[0]?.code ?? 'error'}`;
  if (parsed.meta.unresolved.length > 0 || parsed.meta.orphaned.length > 0) return 'stray statements';
  if (parsed.queryStatements.length > 0 || parsed.mutationStatements.length > 0) return 'queries are not allowed';
  if (!parsed.root || !componentNames.has(parsed.root.typeName)) return 'unknown component';
  return null;
}

/** The code-built panel shown whenever the model is absent, wrong or out of date. */
export function fallbackPanel(facts: PanelFacts): string[] {
  return facts.proposalMoves > 0
    ? ['root = ProposalDiff(0)', 'root = RiskSummary("brief")', 'root = ApplyGate()']
    : ['root = RiskSummary("brief")', 'root = LockedConstraints("all")'];
}

const fixed = (facts: PanelFacts, reason: string): LocalPanel => ({
  mode: 'fixed',
  lines: fallbackPanel(facts),
  reason,
});

/**
 * Ask the browser-local model to pick and order panel components. The model only
 * returns program text; this function never touches the workspace.
 */
export async function composeLocalPanel(
  model: LocalTextModel | null,
  workspace: WorkspaceState,
  modelStatus: PanelModelStatus,
  question: string,
): Promise<LocalPanel> {
  const facts = buildPanelFacts(workspace, modelStatus);
  if (!model?.completeOpenUi) return fixed(facts, 'Local model not loaded');

  const lines = allowedPanelLines(facts);
  let raw: string;
  try {
    raw = await model.completeOpenUi(buildPanelMessages(question, facts, lines), buildPanelGrammar(lines));
  } catch {
    return fixed(facts, 'Local model error');
  }

  const parsed = parsePanelPrograms(raw, facts);
  return parsed.ok
    ? { mode: 'model', lines: parsed.lines, reason: null }
    : fixed(facts, `Model output invalid · ${parsed.error}`);
}

/** Re-check a stored panel against the latest facts, so a stale program never renders. */
export function revalidatePanel(panel: LocalPanel | null, facts: PanelFacts): LocalPanel {
  if (!panel) return fixed(facts, 'Local model not asked yet');
  if (panel.mode === 'fixed') return { ...panel, lines: fallbackPanel(facts) };
  return parsePanelPrograms(panel.lines.join('\n'), facts).ok ? panel : fixed(facts, 'Plan changed');
}
