import { createLibrary, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';
import { calculateMetrics, type LaneId, type WorkspaceState } from './planning';

/*
 * The agent-panel vocabulary without renderers. The grammar, the validator and the
 * React renderers all import this one file, so the model, the parser and the browser
 * share one set of names. Props are integers or enum values only: the model never
 * writes free text, numbers of its own, or actions.
 */

export const LANE_IDS = ['now', 'next', 'ready'] as const satisfies readonly LaneId[];
export const RISK_DEPTHS = ['brief', 'detail'] as const;

export const lockedConstraintsProps = z.strictObject({
  focus: z.string().regex(/^[a-z][a-z-]*$/).describe('"all" or one locked constraint id from the facts'),
});
export const riskSummaryProps = z.strictObject({
  depth: z.enum(RISK_DEPTHS).describe('brief or detail'),
});
export const proposalDiffProps = z.strictObject({
  move: z.int().min(0).max(9).describe('Index of one staged move'),
});
export const laneBoardProps = z.strictObject({
  lane: z.enum(LANE_IDS).describe('now, next or ready'),
});
export const modelStatusProps = z.strictObject({});
export const applyGateProps = z.strictObject({});

export const PANEL_DESCRIPTIONS = {
  LockedConstraints: 'The locked decisions that no plan may change.',
  RiskSummary: 'Conflicts and tight handoffs, as the planner counts them.',
  ProposalDiff: 'One staged move from the safe planner, with its before and after counts.',
  LaneBoard: 'The cards in one lane of the plan, in order.',
  ModelStatus: 'Whether the browser-local model is loaded and where it runs.',
  ApplyGate: 'Points the person to their own Apply button. It never applies anything.',
} as const;

export const PANEL_COMPONENT_NAMES = [
  'LockedConstraints',
  'RiskSummary',
  'ProposalDiff',
  'LaneBoard',
  'ModelStatus',
  'ApplyGate',
] as const;

export type PanelComponentName = (typeof PANEL_COMPONENT_NAMES)[number];

export const PANEL_PROPS = {
  LockedConstraints: lockedConstraintsProps,
  RiskSummary: riskSummaryProps,
  ProposalDiff: proposalDiffProps,
  LaneBoard: laneBoardProps,
  ModelStatus: modelStatusProps,
  ApplyGate: applyGateProps,
} as const;

/** Renderer-free library used for the JSON schema that `createParser` validates against. */
export const panelSpec = createLibrary({
  root: 'RiskSummary',
  components: PANEL_COMPONENT_NAMES.map((name) => defineComponent({
    name,
    description: PANEL_DESCRIPTIONS[name],
    props: PANEL_PROPS[name],
    component: null,
  })),
});

export type PanelModelStatus = 'checking' | 'unsupported' | 'idle' | 'loading' | 'ready' | 'thinking' | 'error';

/** What the model may know: ids and counts that existing planning code already computes. */
export interface PanelFacts {
  constraintIds: string[];
  lanes: LaneId[];
  conflicts: number;
  tightHandoffs: number;
  proposalMoves: number;
  modelStatus: PanelModelStatus;
}

export function buildPanelFacts(workspace: WorkspaceState, modelStatus: PanelModelStatus): PanelFacts {
  const metrics = calculateMetrics(workspace.steps);
  return {
    constraintIds: workspace.constraints.map((constraint) => constraint.id),
    lanes: LANE_IDS.filter((lane) => workspace.steps.some((step) => step.lane === lane)),
    conflicts: metrics.conflicts,
    tightHandoffs: metrics.tightHandoffs,
    proposalMoves: workspace.proposal?.moves.length ?? 0,
    modelStatus,
  };
}
