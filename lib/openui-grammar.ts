import type { LocalChatMessage } from './local-agent';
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

// Plain words per line. The live 1B run showed that a shared "one lane" label made the
// model fall back to a locked-decision line, so each lane says what it holds.
const LINE_GUIDE: Array<[RegExp, string]> = [
  [/^root = RiskSummary\("brief"\)$/, 'risk counts: conflicts and tight handoffs'],
  [/^root = RiskSummary\("detail"\)$/, 'risks, bottlenecks, what could go wrong, with reasons'],
  [/^root = LockedConstraints\("all"\)$/, 'every locked decision that cannot change'],
  [/^root = LockedConstraints\("([a-z-]+)"\)$/, 'only the locked $1 decision'],
  [/^root = LaneBoard\("now"\)$/, 'cards being worked on now'],
  [/^root = LaneBoard\("next"\)$/, 'cards coming up next'],
  [/^root = LaneBoard\("ready"\)$/, 'cards that are done and ready'],
  [/^root = ModelStatus\(\)$/, 'whether the model runs offline on this device'],
  [/^root = ProposalDiff\(/, 'the staged change, before and after'],
  [/^root = ApplyGate\(\)$/, "point to the person's own Apply button"],
];

/**
 * Few-shot turns. The 1B model follows example chat turns far better than rules or
 * inline examples, which it copied in list order. An example is shown only when every
 * line of its answer is allowed right now.
 */
const PANEL_EXAMPLES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Explain the current risks', ['root = RiskSummary("detail")', 'root = LockedConstraints("all")']],
  ['What is in the next lane?', ['root = LaneBoard("next")']],
  ['Is the model on this device?', ['root = ModelStatus()']],
  ['Find a safer plan', ['root = ProposalDiff(0)', 'root = ApplyGate()']],
  ['Which decisions are locked?', ['root = LockedConstraints("all")']],
];

function describeLine(candidate: string): string {
  for (const [pattern, description] of LINE_GUIDE) {
    const match = candidate.match(pattern);
    if (match) return description.replace('$1', match[1] ?? '');
  }
  return 'panel';
}

/**
 * The question is the person's own text, sent as a plain user turn. An `<untrusted>`
 * wrapper measurably confused the 1B model (2 of 3 demo questions got the wrong panel in
 * the live run). Safety does not rest on the prompt: the grammar and the allowed-line
 * validator limit any answer to panels that the facts already allow.
 */
function cleanQuestion(text: string): string {
  return text.replace(/[<>]/g, ' ').trim().slice(0, MAX_QUESTION_CHARS);
}

export function buildPanelMessages(
  question: string,
  facts: PanelFacts,
  lines: readonly string[],
): LocalChatMessage[] {
  const system = [
    'You arrange the Latchwork agent panel. Reply with 1 to 3 lines copied exactly from the allowed list, most useful first. No other text.',
    'You cannot apply, unlock, move or change anything. The person applies plans with their own button.',
    `Facts from the planner: ${facts.conflicts} conflicts, ${facts.tightHandoffs} tight handoffs, ${facts.proposalMoves} staged moves.`,
    'Allowed lines:',
    ...lines.map((candidate) => `${candidate}   # ${describeLine(candidate)}`),
  ].join('\n');
  const examples = PANEL_EXAMPLES
    .filter(([, answer]) => answer.every((candidate) => lines.includes(candidate)))
    .flatMap(([example, answer]): LocalChatMessage[] => [
      { role: 'user', content: cleanQuestion(example) },
      { role: 'assistant', content: answer.join('\n') },
    ]);
  return [
    { role: 'system', content: system },
    ...examples,
    { role: 'user', content: cleanQuestion(question) },
  ];
}
