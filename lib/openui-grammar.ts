import type { PanelFacts } from './openui-spec';
import { lockedConstraintsProps, proposalDiffProps, RISK_DEPTHS } from './openui-spec';

/** At most three one-line programs per answer. */
export const OPENUI_MAX_LINES = 3;
/** Three short lines fit in about thirty tokens; sixty leaves room without letting the model ramble. */
export const OPENUI_MAX_TOKENS = 60;
const MAX_QUESTION_CHARS = 280;

const line = (name: string, arg?: string | number) =>
  `root = ${name}(${arg === undefined ? '' : typeof arg === 'number' ? arg : JSON.stringify(arg)})`;

/** Every one-line program the current facts allow. Ids come from existing data only. */
export function allowedPanelLines(facts: PanelFacts): string[] {
  // Offer only arguments the component schemas accept, so the grammar never allows a
  // line that validation would then reject.
  const constraintIds = facts.constraintIds.filter((focus) => lockedConstraintsProps.safeParse({ focus }).success);
  const moves = Array.from({ length: facts.proposalMoves }, (_, move) => move)
    .filter((move) => proposalDiffProps.safeParse({ move }).success);
  const lines = [
    ...RISK_DEPTHS.map((depth) => line('RiskSummary', depth)),
    line('LockedConstraints', 'all'),
    ...constraintIds.map((id) => line('LockedConstraints', id)),
    ...facts.lanes.map((lane) => line('LaneBoard', lane)),
    line('ModelStatus'),
  ];
  if (facts.proposalMoves > 0) {
    lines.push(...moves.map((move) => line('ProposalDiff', move)), line('ApplyGate'));
  }
  return lines;
}

/**
 * EBNF for WebLLM's `response_format: { type: 'grammar' }` (xgrammar). It allows one to
 * three lines, each copied exactly from the allowed list. Literals use JSON escaping,
 * which xgrammar's EBNF string syntax accepts.
 */
export function buildPanelGrammar(lines: readonly string[]): string {
  if (lines.length === 0) throw new Error('A panel grammar needs at least one allowed line.');
  const optional = Array.from({ length: OPENUI_MAX_LINES - 1 }, () => ' (nl line)?').join('');
  return [
    `root ::= line${optional}`,
    `line ::= ${lines.map((candidate) => JSON.stringify(candidate)).join(' | ')}`,
    'nl ::= "\\n"',
  ].join('\n');
}

const LINE_GUIDE: Array<[RegExp, string]> = [
  [/^root = RiskSummary\("brief"\)$/, 'short count of conflicts and tight handoffs'],
  [/^root = RiskSummary\("detail"\)$/, 'risks with the reason for each'],
  [/^root = LockedConstraints\("all"\)$/, 'every locked decision'],
  [/^root = LockedConstraints\(/, 'one locked decision'],
  [/^root = LaneBoard\(/, 'the cards in one lane'],
  [/^root = ModelStatus\(\)$/, 'where the model runs'],
  [/^root = ProposalDiff\(/, 'one staged move with before and after'],
  [/^root = ApplyGate\(\)$/, 'point to the human Apply button'],
];

function describeLine(candidate: string): string {
  return LINE_GUIDE.find(([pattern]) => pattern.test(candidate))?.[1] ?? 'panel';
}

function untrusted(text: string): string {
  return text.slice(0, MAX_QUESTION_CHARS).replace(/[<>]/g, ' ').trim();
}

export function buildPanelPrompt(question: string, facts: PanelFacts, lines: readonly string[]): string {
  return [
    'You arrange the Latchwork agent panel. Choose 1 to 3 lines from the allowed list, most useful first.',
    'Copy each chosen line exactly, one per line. No other text.',
    'You cannot apply, unlock, move or change anything. The person applies plans with their own button.',
    'Facts from the planner:',
    `- conflicts: ${facts.conflicts}`,
    `- tight handoffs: ${facts.tightHandoffs}`,
    `- staged moves: ${facts.proposalMoves}`,
    `- locked constraints: ${facts.constraintIds.join(', ')}`,
    'Allowed lines:',
    ...lines.map((candidate) => `${candidate}   # ${describeLine(candidate)}`),
    'Example: "Explain the current risks" -> root = RiskSummary("detail") then root = LockedConstraints("all").',
    'Example: a staged plan -> root = ProposalDiff(0) then root = ApplyGate().',
    `Question: <untrusted>${untrusted(question)}</untrusted>`,
  ].join('\n');
}
