import { describe, expect, it } from 'vitest';
import { initialWorkspace, stageSaferPlan } from './planning';
import {
  applyGateProps,
  buildPanelFacts,
  laneBoardProps,
  lockedConstraintsProps,
  modelStatusProps,
  PANEL_COMPONENT_NAMES,
  panelSpec,
  proposalDiffProps,
  riskSummaryProps,
} from './openui-spec';

describe('panel component schemas', () => {
  it.each([
    ['LockedConstraints', lockedConstraintsProps, { focus: 'budget' }, { focus: 7 }],
    ['RiskSummary', riskSummaryProps, { depth: 'detail' }, { depth: 'everything' }],
    ['ProposalDiff', proposalDiffProps, { move: 0 }, { move: 1.5 }],
    ['LaneBoard', laneBoardProps, { lane: 'next' }, { lane: 'later' }],
    ['ModelStatus', modelStatusProps, {}, { note: 'hello' }],
    ['ApplyGate', applyGateProps, {}, { apply: true }],
  ] as const)('%s parses a valid fixture and rejects a bad one', (_name, schema, good, bad) => {
    expect(schema.safeParse(good).success).toBe(true);
    expect(schema.safeParse(bad).success).toBe(false);
  });

  it('defines exactly the six panel components and no actions', () => {
    expect([...PANEL_COMPONENT_NAMES].sort()).toEqual(
      ['ApplyGate', 'LaneBoard', 'LockedConstraints', 'ModelStatus', 'ProposalDiff', 'RiskSummary'],
    );
    expect(Object.keys(panelSpec.components).sort()).toEqual([...PANEL_COMPONENT_NAMES].sort());
    expect(Object.keys(panelSpec.actions ?? {})).toEqual([]);
  });
});

describe('buildPanelFacts', () => {
  it('copies only ids, counts and the model state from existing code', () => {
    const facts = buildPanelFacts(stageSaferPlan(initialWorkspace), 'ready');

    expect(facts).toEqual({
      constraintIds: ['launch', 'budget', 'review'],
      lanes: ['now', 'next', 'ready'],
      conflicts: 0,
      tightHandoffs: 2,
      proposalMoves: 1,
      modelStatus: 'ready',
    });
  });

  it('reports no staged moves before a proposal exists', () => {
    expect(buildPanelFacts(initialWorkspace, 'unsupported').proposalMoves).toBe(0);
  });
});
