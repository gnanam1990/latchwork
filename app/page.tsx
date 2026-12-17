'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyStagedProposal,
  calculateMetrics,
  describeConflicts,
  initialWorkspace,
  stageSaferPlan,
  type LaneId,
  type WorkspaceState,
} from '../lib/planning';
import { OpenUiPanel } from '../lib/openui-library';
import { composeLocalPanel, revalidatePanel, type LocalPanel } from '../lib/openui-local';
import { buildPanelFacts } from '../lib/openui-spec';
import {
  acceptLocalAgentResult,
  runLocalAgent,
  type LocalTextModel,
} from '../lib/local-agent';
import { installDocumentTools } from '../lib/webmcp';
import {
  createBrowserLocalModel,
  DEFAULT_LOCAL_MODEL,
  describeLocalModelError,
  supportsWebGpu,
} from '../lib/webllm-engine';

type ModelStatus = 'checking' | 'unsupported' | 'idle' | 'loading' | 'ready' | 'thinking' | 'error';

const laneOrder: Array<{ id: LaneId; title: string }> = [
  { id: 'now', title: 'Now' },
  { id: 'next', title: 'Next' },
  { id: 'ready', title: 'Ready' },
];

function formatMinutes(minutes: number, launch: boolean | undefined): string {
  if (launch) return 'Fri · 5 PM';
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

function formatDuration(milliseconds: number): string {
  return milliseconds < 1000 ? `${Math.round(milliseconds)} ms` : `${(milliseconds / 1000).toFixed(1)} s`;
}

export default function Home() {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [modelStatus, setModelStatus] = useState<ModelStatus>('checking');
  const [modelProgress, setModelProgress] = useState(0);
  const [modelDetail, setModelDetail] = useState('Checking WebGPU support…');
  const [agentRequest, setAgentRequest] = useState('Find a safer plan without moving locked work.');
  const [panel, setPanel] = useState<LocalPanel | null>(null);
  const [lastDecision, setLastDecision] = useState<string | null>(null);
  const applyButtonRef = useRef<HTMLButtonElement | null>(null);
  const workspaceRef = useRef(workspace);
  const workspaceRevisionRef = useRef(0);
  const modelRef = useRef<LocalTextModel | null>(null);
  const modelLoadInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const commitWorkspace = useCallback((next: WorkspaceState) => {
    if (next === workspaceRef.current) return;
    workspaceRef.current = next;
    workspaceRevisionRef.current += 1;
    setWorkspace(next);
  }, []);
  const metrics = calculateMetrics(workspace.steps);
  const lanes = useMemo(
    () => laneOrder.map((lane) => ({
      ...lane,
      cards: workspace.steps
        .filter((step) => step.lane === lane.id)
        .sort((left, right) => left.position - right.position),
    })),
    [workspace.steps],
  );

  useEffect(() => {
    const updateSupport = async () => {
      const isSupported = await supportsWebGpu();
      if (!mountedRef.current) return;
      if (isSupported) {
        setModelStatus('idle');
        setModelDetail('WebGPU ready · model not loaded');
      } else {
        setModelStatus('unsupported');
        setModelDetail('WebGPU unavailable · safe planner still works');
      }
    };
    queueMicrotask(() => void updateSupport());
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const model = modelRef.current;
      modelRef.current = null;
      void model?.dispose?.();
    };
  }, []);

  useEffect(() => installDocumentTools({
    getState: () => workspaceRef.current,
    findConflicts: () => {
      const current = calculateMetrics(workspaceRef.current.steps);
      return {
        conflicts: current.conflicts,
        tightHandoffs: current.tightHandoffs,
        details: describeConflicts(workspaceRef.current.steps),
      };
    },
    stageSaferPlan: () => {
      const staged = stageSaferPlan(workspaceRef.current);
      commitWorkspace(staged);
      return staged.proposal;
    },
  }), [commitWorkspace]);

  const stageProposal = () => {
    commitWorkspace(stageSaferPlan(workspaceRef.current));
    setPanel({ mode: 'fixed', lines: [], reason: 'Safe planner · no model used' });
  };
  const applyProposal = () => commitWorkspace(applyStagedProposal(workspaceRef.current));

  const loadLocalModel = async () => {
    if (modelLoadInFlightRef.current) return;
    modelLoadInFlightRef.current = true;
    setModelStatus('loading');
    setModelProgress(0);
    setModelDetail('Starting private model download…');
    let recoveredAfterRetry = false;
    try {
      const previousModel = modelRef.current;
      modelRef.current = null;
      await previousModel?.dispose?.();
      const model = await createBrowserLocalModel(({ progress, text, phase }) => {
        if (phase === 'retrying') recoveredAfterRetry = true;
        if (!mountedRef.current) return;
        setModelProgress(Math.max(0, Math.min(1, progress)));
        setModelDetail(text || 'Loading local model…');
      });
      if (!mountedRef.current) {
        await model.dispose?.();
        return;
      }
      modelRef.current = model;
      setModelProgress(1);
      setModelStatus('ready');
      setModelDetail(recoveredAfterRetry
        ? 'Ready · recovered after one automatic retry · inference stays in this browser'
        : 'Ready · inference stays in this browser');
    } catch (error) {
      if (!mountedRef.current) return;
      modelRef.current = null;
      setModelStatus('error');
      const detail = describeLocalModelError(error);
      setModelDetail(recoveredAfterRetry ? `Automatic retry failed · ${detail}` : detail);
    } finally {
      modelLoadInFlightRef.current = false;
    }
  };

  const askLocalModel = async () => {
    const model = modelRef.current;
    if (!model) return;
    const startRevision = workspaceRevisionRef.current;
    const startWorkspace = workspaceRef.current;
    const startedAt = performance.now();
    setModelStatus('thinking');
    setModelDetail('Reasoning locally…');
    try {
      const result = await runLocalAgent(model, startWorkspace, agentRequest);
      const acceptedWorkspace = acceptLocalAgentResult(
        result,
        startRevision,
        workspaceRevisionRef.current,
      );
      if (!acceptedWorkspace) {
        setLastDecision(`discarded · ${formatDuration(performance.now() - startedAt)}`);
        setModelStatus('ready');
        setModelDetail('Decision discarded · workspace changed while the model was thinking');
        setPanel({ mode: 'fixed', lines: [], reason: 'Plan changed while the model was thinking' });
        return;
      }
      commitWorkspace(acceptedWorkspace);
      const composeRevision = workspaceRevisionRef.current;
      setModelDetail('Arranging the panel locally…');
      // The model only picks panel components here. It receives the staged workspace
      // read-only and returns program text that is validated before it renders.
      const composed = await composeLocalPanel(model, acceptedWorkspace, 'ready', agentRequest);
      if (!mountedRef.current) return;
      // A panel chosen for an older plan is never shown as the model's, even if its lines still fit.
      setPanel(composeRevision === workspaceRevisionRef.current
        ? composed
        : { mode: 'fixed', lines: [], reason: 'Plan changed while the model was thinking' });
      setLastDecision(`${result.decision.action} · ${formatDuration(performance.now() - startedAt)}`);
      setModelStatus('ready');
      setModelDetail(`Ready · ${result.decision.rationale}`);
    } catch (error) {
      setLastDecision(`rejected · ${formatDuration(performance.now() - startedAt)}`);
      setPanel({ mode: 'fixed', lines: [], reason: 'Local decision rejected' });
      setModelStatus('ready');
      setModelDetail(error instanceof Error
        ? `Decision rejected · ${error.message}`
        : 'Decision rejected · local output could not be validated.');
    }
  };

  // Re-checked on every render, so a program never outlives the facts it points to.
  const shownPanel = revalidatePanel(panel, buildPanelFacts(workspace, modelStatus));

  const modelStatusLabel = modelStatus === 'ready' || modelStatus === 'thinking'
    ? 'Local model ready'
    : 'Safe planner ready';

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="Latchwork home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span>Latchwork</span>
        </a>
        <div className="project-switcher">
          <span className="project-dot" />
          <strong>WebMCP Launch</strong>
          <span className="chevron">⌄</span>
        </div>
        <div className="top-actions">
          <span className="sync-state"><i /> {modelStatusLabel}</span>
          <button className="avatar" type="button" aria-label="Open profile">GS</button>
        </div>
      </header>

      <section className="workspace" id="workspace">
        <aside className="constraints-panel">
          <div className="eyebrow-row">
            <span className="eyebrow">Locked context</span>
            <button className="icon-button" type="button" aria-label="Add constraint">+</button>
          </div>
          <h1>Lock what matters.<br />Solve the rest.</h1>
          <p className="intro">Your non-negotiables stay fixed while the agent explores every viable path.</p>

          <div className="constraint-list">
            {workspace.constraints.map((constraint, index) => (
              <article className="constraint-card" key={constraint.label}>
                <span className={`constraint-icon ${['coral', 'blue', 'lime'][index]}`} aria-hidden="true">⌁</span>
                <div>
                  <span>{constraint.label}</span>
                  <strong>{constraint.value}</strong>
                </div>
                <span className="mini-lock" aria-label="Locked">●</span>
              </article>
            ))}
          </div>

          <button className="add-constraint" type="button"><span>+</span> Add constraint</button>
          <div className="privacy-note">
            <span className="privacy-pulse" />
            <p><strong>Private by design</strong><br />Planning stays in this browser.</p>
          </div>
        </aside>

        <section className="board-panel" aria-label="Launch plan">
          <div className="board-heading">
            <div>
              <span className="eyebrow">Active scenario</span>
              <h2>{workspace.scenario}</h2>
            </div>
            <div className="board-actions">
              <button className="ghost-button" type="button"><span>↗</span> Compare</button>
              <button className="dark-button" type="button" onClick={stageProposal}><span>✦</span> Safe planner</button>
            </div>
          </div>

          <div className="health-strip">
            <span><i className="health-dot green" /> {metrics.conflicts} conflicts</span>
            <span><i className="health-dot amber" /> {metrics.tightHandoffs} tight handoffs</span>
            <span><i className="health-dot blue" /> {(metrics.focusedMinutes / 60).toFixed(1)}h focused work</span>
          </div>

          <div className="lanes">
            {lanes.map((lane) => (
              <section className="lane" key={lane.id}>
                <header>
                  <h3>{lane.title}</h3>
                  <span>{lane.cards.length}</span>
                </header>
                <div className="lane-stack">
                  {lane.cards.map((card) => (
                    <article
                      className={`work-card ${card.accent ? 'agent-card' : ''} ${card.launch ? 'launch-card' : ''}`}
                      key={card.id}
                    >
                      <div className="card-topline">
                        <span className="drag-handle" aria-hidden="true">⠿</span>
                        {card.locked && <span className="locked-pill">Locked</span>}
                      </div>
                      <h4>{card.title}</h4>
                      <footer>
                        <span className="owner"><i>{card.owner.slice(0, 1)}</i>{card.owner}</span>
                        <span>{formatMinutes(card.minutes, card.launch)}</span>
                      </footer>
                    </article>
                  ))}
                </div>
                <button className="lane-add" type="button">+ Add step</button>
              </section>
            ))}
          </div>
        </section>

        <aside className="agent-panel">
          <div className="agent-heading">
            <div className="agent-orb" aria-hidden="true"><span /></div>
            <div><span className="eyebrow">Local collaborator</span><h2>Agent</h2></div>
            <button className="more-button" type="button" aria-label="Agent options">•••</button>
          </div>

          <section className="model-card" aria-label="Browser-local model">
            <div className="model-status-row">
              <span className={`model-status-dot ${modelStatus}`} />
              <strong>{modelStatus === 'ready' ? 'Local model online' : modelStatus === 'thinking' ? 'Thinking locally' : 'Local model'}</strong>
              <span className="model-size">0.66 GB download · 0.9 GB GPU</span>
            </div>
            <p>{modelDetail}</p>
            {lastDecision && <p className="model-diagnostic">Last decision · {lastDecision}</p>}
            {modelStatus === 'loading' && (
              <div className="model-progress" aria-label={`Model loading ${Math.round(modelProgress * 100)}%`}>
                <i style={{ width: `${Math.round(modelProgress * 100)}%` }} />
              </div>
            )}
            {(modelStatus === 'idle' || modelStatus === 'error') && (
              <button className="load-model-button" type="button" onClick={loadLocalModel}>
                {modelStatus === 'error' ? 'Retry model load' : `Load ${DEFAULT_LOCAL_MODEL.replace('-q4f16_1-MLC', '')}`}
              </button>
            )}
            {modelStatus === 'unsupported' && <span className="model-help">Use a WebGPU browser to enable the language model.</span>}
          </section>

          <div className="agent-compose">
            <label htmlFor="agent-request">Ask the local collaborator</label>
            <textarea
              id="agent-request"
              value={agentRequest}
              onChange={(event) => setAgentRequest(event.target.value)}
              rows={3}
              maxLength={280}
            />
            <button
              className="run-model-button"
              type="button"
              onClick={askLocalModel}
              disabled={modelStatus !== 'ready' || !agentRequest.trim()}
            >
              {modelStatus === 'thinking' ? 'Thinking…' : 'Run locally'} <span>✦</span>
            </button>
          </div>

          <OpenUiPanel
            panel={shownPanel}
            host={{
              workspace,
              modelStatus,
              modelDetail,
              focusApply: () => applyButtonRef.current?.focus(),
            }}
          />

          <div className="approval-footer">
            <div className="approval-box">
              <button ref={applyButtonRef} className="approve-button" type="button" onClick={applyProposal} disabled={!workspace.proposal}>Apply proposed plan <span>→</span></button>
              <button className="explain-button" type="button">Explain the tradeoffs</button>
            </div>
            <p className="approval-note"><span>●</span> Nothing changes until you approve.</p>
          </div>
        </aside>
      </section>
    </main>
  );
}
