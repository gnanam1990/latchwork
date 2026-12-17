'use client';

import './private-renderer';
import { createLibrary, defineComponent, Renderer } from '@openuidev/react-lang';
import { createContext, useContext } from 'react';
import { calculateMetrics, describeConflicts, type WorkspaceState } from './planning';
import type { LocalPanel } from './openui-local';
import {
  applyGateProps,
  laneBoardProps,
  lockedConstraintsProps,
  modelStatusProps,
  PANEL_DESCRIPTIONS,
  proposalDiffProps,
  riskSummaryProps,
  type PanelModelStatus,
} from './openui-spec';

/** Everything a component shows comes from here. Programs only carry ids and indexes. */
export interface PanelHost {
  workspace: WorkspaceState;
  modelStatus: PanelModelStatus;
  modelDetail: string;
  /** Moves keyboard focus to the human Apply button. It never applies anything. */
  focusApply: () => void;
}

const HostContext = createContext<PanelHost | null>(null);

function useHost(): PanelHost {
  const host = useContext(HostContext);
  if (!host) throw new Error('OpenUI panel rendered without host data.');
  return host;
}

function LockedConstraintsView({ focus }: { focus: string }) {
  const { workspace } = useHost();
  const shown = workspace.constraints.filter((constraint) => focus === 'all' || constraint.id === focus);
  if (shown.length === 0) return null;
  return (
    <div className="oui-block">
      <span className="oui-kicker">Locked decisions</span>
      {shown.map((constraint) => (
        <div className="change-row" key={constraint.id}>
          <i className="time-save">●</i>
          <p><strong>{constraint.label}</strong><br /><span>{constraint.value}</span></p>
        </div>
      ))}
    </div>
  );
}

function RiskSummaryView({ depth }: { depth: 'brief' | 'detail' }) {
  const { workspace } = useHost();
  const metrics = calculateMetrics(workspace.steps);
  const details = describeConflicts(workspace.steps);
  return (
    <div className="oui-block">
      <span className="oui-kicker">Plan risks</span>
      <h3>{`${metrics.conflicts} conflicts · ${metrics.tightHandoffs} tight handoffs`}</h3>
      {depth === 'detail' && (
        <ul className="oui-list">
          {details.map((detail, index) => <li key={`${index}-${detail}`}>{detail}</li>)}
          <li>Every locked constraint is preserved.</li>
        </ul>
      )}
    </div>
  );
}

function ProposalDiffView({ move }: { move: number }) {
  const { workspace } = useHost();
  const proposal = workspace.proposal;
  const planned = proposal?.moves[move];
  if (!proposal || !planned) return null;
  const step = workspace.steps.find((candidate) => candidate.id === planned.stepId);
  return (
    <div className="oui-block">
      <span className="oui-kicker">{proposal.title}</span>
      <div className="change-row">
        <i className="move-up">↑</i>
        <p><strong>{step?.title ?? planned.stepId}</strong><br /><span>{planned.reason}</span></p>
      </div>
      <div className="change-row">
        <i className="time-save">−</i>
        <p>
          <strong>Expected impact</strong><br />
          <span>{`${proposal.before.tightHandoffs} → ${proposal.after.tightHandoffs} tight handoffs`}</span>
        </p>
      </div>
    </div>
  );
}

function LaneBoardView({ lane }: { lane: 'now' | 'next' | 'ready' }) {
  const { workspace } = useHost();
  const cards = workspace.steps
    .filter((step) => step.lane === lane)
    .sort((left, right) => left.position - right.position);
  return (
    <div className="oui-block">
      <span className="oui-kicker">{`Lane · ${lane}`}</span>
      <ol className="oui-list">
        {cards.map((card) => (
          <li key={card.id}>{card.title}{card.locked ? ' · locked' : ''}</li>
        ))}
      </ol>
    </div>
  );
}

function ModelStatusView() {
  const { modelStatus, modelDetail } = useHost();
  return (
    <div className="oui-block">
      <span className="oui-kicker">Local model</span>
      <p><span className={`model-status-dot ${modelStatus}`} /> {modelDetail}</p>
    </div>
  );
}

function ApplyGateView() {
  const { focusApply } = useHost();
  return (
    <div className="oui-block oui-gate">
      <p>Nothing changes until you press Apply yourself.</p>
      <button className="explain-button" type="button" onClick={focusApply}>Go to the Apply button ↓</button>
    </div>
  );
}

/** The six panel components. The library defines no actions, so a program cannot trigger any. */
export const panelLibrary = createLibrary({
  root: 'RiskSummary',
  components: [
    defineComponent({
      name: 'LockedConstraints',
      description: PANEL_DESCRIPTIONS.LockedConstraints,
      props: lockedConstraintsProps,
      component: ({ props }) => <LockedConstraintsView focus={props.focus} />,
    }),
    defineComponent({
      name: 'RiskSummary',
      description: PANEL_DESCRIPTIONS.RiskSummary,
      props: riskSummaryProps,
      component: ({ props }) => <RiskSummaryView depth={props.depth} />,
    }),
    defineComponent({
      name: 'ProposalDiff',
      description: PANEL_DESCRIPTIONS.ProposalDiff,
      props: proposalDiffProps,
      component: ({ props }) => <ProposalDiffView move={props.move} />,
    }),
    defineComponent({
      name: 'LaneBoard',
      description: PANEL_DESCRIPTIONS.LaneBoard,
      props: laneBoardProps,
      component: ({ props }) => <LaneBoardView lane={props.lane} />,
    }),
    defineComponent({
      name: 'ModelStatus',
      description: PANEL_DESCRIPTIONS.ModelStatus,
      props: modelStatusProps,
      component: () => <ModelStatusView />,
    }),
    defineComponent({
      name: 'ApplyGate',
      description: PANEL_DESCRIPTIONS.ApplyGate,
      props: applyGateProps,
      component: () => <ApplyGateView />,
    }),
  ],
});

export function OpenUiPanel({ panel, host }: { panel: LocalPanel; host: PanelHost }) {
  // The person who presses Apply must always see what Apply commits. When a proposal is
  // staged and the chosen panel has no diff, Latchwork pins one itself, outside the
  // model's choice and labelled as such.
  const pinDiff = Boolean(host.workspace.proposal?.moves.length)
    && !panel.lines.some((line) => line.startsWith('root = ProposalDiff('));
  return (
    <HostContext.Provider value={host}>
      <section className="openui-panel" aria-label="Agent panel" aria-live="polite">
        <span className={`oui-badge ${panel.mode}`}>
          {panel.mode === 'model'
            ? 'Composed by the local model · OpenUI'
            : `Fixed panel · ${panel.reason ?? 'code-built'}`}
        </span>
        {panel.lines.map((line, index) => (
          <Renderer key={`${index}-${line}`} library={panelLibrary} response={line} isStreaming={false} />
        ))}
        {pinDiff && (
          <>
            <span className="oui-badge">Pinned by Latchwork · staged change</span>
            {host.workspace.proposal?.moves.map((planned, move) => (
              <ProposalDiffView key={`${move}-${planned.stepId}`} move={move} />
            ))}
          </>
        )}
      </section>
    </HostContext.Provider>
  );
}
