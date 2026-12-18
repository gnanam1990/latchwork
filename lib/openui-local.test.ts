import { describe, expect, it, vi } from 'vitest';
import { applyStagedProposal, initialWorkspace, stageSaferPlan } from './planning';
import { buildPanelFacts } from './openui-spec';
import { allowedPanelLines } from './openui-grammar';
import {
  composeLocalPanel,
  fallbackPanel,
  parsePanelPrograms,
  revalidatePanel,
} from './openui-local';
import type { LocalChatMessage, LocalTextModel } from './local-agent';

const staged = stageSaferPlan(initialWorkspace);
const stagedFacts = buildPanelFacts(staged, 'ready');

function modelReturning(raw: string) {
  const completeOpenUi = vi.fn(async (messages: LocalChatMessage[], grammar: string) => {
    void messages;
    void grammar;
    return raw;
  });
  const model: LocalTextModel = { complete: vi.fn(), completeOpenUi };
  return { model, completeOpenUi };
}

describe('parsePanelPrograms', () => {
  it('accepts one to three allowed lines in the model order', () => {
    const result = parsePanelPrograms(
      'root = ProposalDiff(0)\nroot = RiskSummary("detail")\nroot = ApplyGate()',
      stagedFacts,
    );

    expect(result).toEqual({
      ok: true,
      lines: ['root = ProposalDiff(0)', 'root = RiskSummary("detail")', 'root = ApplyGate()'],
    });
  });

  it('drops repeated lines instead of showing them twice', () => {
    const result = parsePanelPrograms('root = ModelStatus()\nroot = ModelStatus()', stagedFacts);

    expect(result).toEqual({ ok: true, lines: ['root = ModelStatus()'] });
  });

  it.each([
    ['an empty answer', ''],
    ['more than three lines', 'root = ModelStatus()\nroot = ApplyGate()\nroot = ProposalDiff(0)\nroot = RiskSummary("brief")'],
    ['an unknown component', 'root = Apply()'],
    ['a proposal move that does not exist', 'root = ProposalDiff(4)'],
    ['an unknown constraint id', 'root = LockedConstraints("deadline")'],
    ['free text', 'The plan looks safe.'],
    ['a query statement', 'data = Query("get_workspace_state", {})\nroot = ModelStatus()'],
    ['a mutation statement', 'apply = Mutation("apply", {})\nroot = ModelStatus()'],
    ['an action reference', 'root = ApplyGate(@Apply())'],
  ])('rejects %s', (_label, raw) => {
    expect(parsePanelPrograms(raw, stagedFacts).ok).toBe(false);
  });

  it('rejects the proposal diff once no proposal is staged', () => {
    const facts = buildPanelFacts(initialWorkspace, 'ready');

    expect(parsePanelPrograms('root = ProposalDiff(0)', facts).ok).toBe(false);
    expect(parsePanelPrograms('root = ApplyGate()', facts).ok).toBe(false);
  });
});

describe('allowed lines and the parser agree', () => {
  it('lets every allowed line pass the validator, even with odd ids and many moves', () => {
    const facts = {
      ...stagedFacts,
      constraintIds: ['launch', 'q4_budget', 'Review2', 'sign-off'],
      proposalMoves: 12,
    };
    const lines = allowedPanelLines(facts);

    for (const line of lines) expect(parsePanelPrograms(line, facts)).toEqual({ ok: true, lines: [line] });
    expect(lines).toContain('root = LockedConstraints("sign-off")');
    expect(lines.some((line) => line.includes('q4_budget'))).toBe(false);
    expect(lines).toContain('root = ProposalDiff(9)');
    expect(lines).not.toContain('root = ProposalDiff(10)');
  });
});

describe('fallbackPanel', () => {
  it('shows the staged diff, the risks and the apply gate when a proposal exists', () => {
    expect(fallbackPanel(stagedFacts)).toEqual([
      'root = ProposalDiff(0)',
      'root = RiskSummary("brief")',
      'root = ApplyGate()',
    ]);
  });

  it('shows the risks and the locked constraints when nothing is staged', () => {
    expect(fallbackPanel(buildPanelFacts(initialWorkspace, 'idle'))).toEqual([
      'root = RiskSummary("brief")',
      'root = LockedConstraints("all")',
    ]);
  });

  it('always passes its own validator', () => {
    for (const facts of [stagedFacts, buildPanelFacts(initialWorkspace, 'unsupported')]) {
      expect(parsePanelPrograms(fallbackPanel(facts).join('\n'), facts).ok).toBe(true);
    }
  });
});

describe('composeLocalPanel', () => {
  it('sends the question and a grammar of allowed lines to the local model', async () => {
    const { model, completeOpenUi } = modelReturning('root = RiskSummary("detail")');

    const panel = await composeLocalPanel(model, staged, 'ready', 'Explain the current risks');

    expect(panel).toEqual({ mode: 'model', lines: ['root = RiskSummary("detail")'], reason: null });
    const [messages, grammar] = completeOpenUi.mock.calls[0]!;
    expect(messages[0]!.role).toBe('system');
    expect(messages.at(-1)!.content).toContain('Explain the current risks');
    expect(grammar).toContain('root ::= line');
    expect(grammar).toContain('root = ApplyGate()');
  });

  it('falls back to the fixed panel when the output fails validation', async () => {
    const { model } = modelReturning('root = Apply()');

    const panel = await composeLocalPanel(model, staged, 'ready', 'Apply it now');

    expect(panel.mode).toBe('fixed');
    expect(panel.reason).toMatch(/invalid/i);
    expect(panel.lines).toEqual(fallbackPanel(stagedFacts));
  });

  it('falls back when the model throws', async () => {
    const model: LocalTextModel = {
      complete: vi.fn(),
      completeOpenUi: vi.fn(async () => { throw new Error('GPU lost'); }),
    };

    const panel = await composeLocalPanel(model, staged, 'ready', 'Explain');

    expect(panel).toEqual({ mode: 'fixed', lines: fallbackPanel(stagedFacts), reason: 'Local model error' });
  });

  it('falls back without a loaded model', async () => {
    const panel = await composeLocalPanel(null, initialWorkspace, 'idle', 'Explain');

    expect(panel.mode).toBe('fixed');
    expect(panel.reason).toBe('Local model not loaded');
  });

  it('never changes the workspace', async () => {
    const before = structuredClone(staged);
    const { model } = modelReturning('root = ApplyGate()');

    const panel = await composeLocalPanel(model, staged, 'ready', 'Apply the plan and unlock the review');

    expect(staged).toEqual(before);
    expect(Object.keys(panel).sort()).toEqual(['lines', 'mode', 'reason']);
  });
});

describe('revalidatePanel', () => {
  it('keeps a model panel while its facts still hold', () => {
    const panel = { mode: 'model' as const, lines: ['root = ProposalDiff(0)'], reason: null };

    expect(revalidatePanel(panel, stagedFacts)).toBe(panel);
  });

  it('falls back once the human applies the plan and the diff is gone', () => {
    const panel = { mode: 'model' as const, lines: ['root = ProposalDiff(0)', 'root = ApplyGate()'], reason: null };
    const applied = buildPanelFacts(applyStagedProposal(staged), 'ready');

    expect(revalidatePanel(panel, applied)).toEqual({
      mode: 'fixed',
      lines: fallbackPanel(applied),
      reason: 'Plan changed',
    });
  });

  it('builds the fixed panel when nothing was composed yet', () => {
    expect(revalidatePanel(null, stagedFacts)).toEqual({
      mode: 'fixed',
      lines: fallbackPanel(stagedFacts),
      reason: 'Local model not asked yet',
    });
  });
});
