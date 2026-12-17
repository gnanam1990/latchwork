import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { initialWorkspace, stageSaferPlan, type WorkspaceState } from './planning';
import { OpenUiPanel, type PanelHost } from './openui-library';
import { DEVTOOLS_AUTO_MOUNT_FLAG } from './private-renderer';

function host(workspace: WorkspaceState): PanelHost {
  return {
    workspace,
    modelStatus: 'ready',
    modelDetail: 'Ready · inference stays in this browser',
    focusApply: () => undefined,
  };
}

function render(lines: string[], workspace: WorkspaceState, mode: 'model' | 'fixed' = 'model') {
  return renderToStaticMarkup(
    <OpenUiPanel panel={{ mode, lines, reason: mode === 'fixed' ? 'Local model not loaded' : null }} host={host(workspace)} />,
  );
}

const staged = stageSaferPlan(initialWorkspace);

describe('OpenUI devtools', () => {
  it('marks the devtools as mounted before the renderer loads, so no inspector or CDN script starts', () => {
    expect(DEVTOOLS_AUTO_MOUNT_FLAG).toBe(Symbol.for('openui.devtools.autoMount'));
    expect(Reflect.get(globalThis, DEVTOOLS_AUTO_MOUNT_FLAG)).toBe(true);
  });
});

describe('OpenUiPanel', () => {
  it('renders each line with figures that come from the host workspace', () => {
    const html = render(['root = RiskSummary("detail")', 'root = LockedConstraints("budget")'], staged);

    expect(html).toContain('2 tight handoffs');
    expect(html).toContain('0 conflicts');
    expect(html).toContain('$12,500 ceiling');
    expect(html).not.toContain('Friday · 5:00 PM');
  });

  it('shows the staged move from the planner, not from the model', () => {
    const html = render(['root = ProposalDiff(0)'], staged);

    expect(html).toContain('Verify dependency graph');
    expect(html).toContain('Validate dependencies before connecting the WebMCP tool surface.');
    expect(html).toContain('2 → 0 tight handoffs');
  });

  it('renders the lane board for one lane only', () => {
    const html = render(['root = LaneBoard("next")'], initialWorkspace);

    expect(html).toContain('Run safety review');
    expect(html).toContain('Prepare demo scenario');
    expect(html).not.toContain('Publish walkthrough');
  });

  it('only points to the human Apply button and never applies', () => {
    const html = render(['root = ApplyGate()'], staged);

    expect(html).toContain('Go to the Apply button');
    expect(html).not.toMatch(/>Apply proposed plan/);
    expect(html).toContain('Nothing changes until you press Apply yourself.');
  });

  it('pins the staged diff above the apply button even when the model chose no diff', () => {
    const html = render(['root = ModelStatus()'], staged);

    expect(html).toContain('Pinned by Latchwork · staged change');
    expect(html).toContain('Verify dependency graph');
    expect(html).toContain('2 → 0 tight handoffs');
  });

  it('does not pin a second diff when the panel already shows it, or when nothing is staged', () => {
    expect(render(['root = ProposalDiff(0)'], staged)).not.toContain('Pinned by Latchwork');
    expect(render(['root = ModelStatus()'], initialWorkspace)).not.toContain('Pinned by Latchwork');
  });

  it('labels a fixed panel honestly', () => {
    const html = render(['root = RiskSummary("brief")'], initialWorkspace, 'fixed');

    expect(html).toContain('Fixed panel');
    expect(html).toContain('Local model not loaded');
    expect(html).not.toContain('Composed by the local model');
  });

  it('labels a model panel as composed on this device', () => {
    const html = render(['root = ModelStatus()'], initialWorkspace);

    expect(html).toContain('Composed by the local model');
    expect(html).toContain('Ready · inference stays in this browser');
  });
});
