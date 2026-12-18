# Latchwork

**Lock what matters. Solve the rest.**

Latchwork is a private, constraint-aware planning workspace where a person fixes the decisions that must not move and an agent explores safer alternatives around them.

The foundation includes a working visual planning board, browser-local language-model reasoning, deterministic proposal staging, human-only final application, a reusable bounded multi-step runtime, and real browser WebMCP tool registration through `document.modelContext.registerTool(...)`.

## Current foundation

- Visual planning lanes and locked constraints
- Deterministic conflict and handoff analysis
- Optional Llama 3.2 1B inference in a dedicated Web Worker through WebLLM
- Schema-constrained local decisions with a closed `stage_safer_plan`, `explain`, or `none` action set
- Reviewable staged plan changes
- Human-controlled final apply action
- WebMCP tools with read-only annotations and abort-signal cleanup
- A model-neutral multi-step runtime with dynamic tool refresh, bounded intermediate-result history, fail-closed core JSON Schema validation, approval pauses, isolated event traces, fail-closed write failures, and step limits
- Unit tests for lock enforcement, proposal application, and the WebMCP surface
- Pull-request CI covering lint, type safety, tests, production build, and dependency audit

The deterministic safety planner remains available without a model. On WebGPU-capable browsers, the user can explicitly load `Llama-3.2-1B-Instruct-q4f16_1-MLC` and ask it to reason over the current workspace. The model weights are downloaded into the browser's IndexedDB cache on first use (approximately 0.66 GB, with approximately 0.9 GB of WebGPU memory required); inference and workspace prompts then stay in the browser.

Model output is untrusted. Latchwork constrains it to a JSON decision schema, rejects malformed or unsupported actions, and passes accepted staging requests through the same deterministic lock-preserving planner. A model cannot directly mutate the workspace or apply a proposal.

See [the local runtime benchmark](docs/local-runtime-benchmark.md) for measured load behavior, focused decision latency, WebMCP proof, and current coverage limits.

See [the team work split](docs/agent-native-runtime-team-work-split.md) for the PRD-aligned responsibilities of Gnanasekaran, Anandh, and Vasanth; the parallel Day 1–6+ execution plan; ownership boundaries; milestones; and Day 3 success gate.

The reusable runtime contract is implemented and tested independently of the current one-shot UI flow. Connecting the browser-local model and current WebMCP tool definitions through that runtime is the next integration slice; the README does not claim that integration is complete yet.

## Local model states

| State | What happens |
| --- | --- |
| WebGPU ready, model unloaded | The deterministic safe planner works; model download starts only after an explicit click |
| Model loading | Download and initialization progress is shown in the agent panel |
| Transient IndexedDB interruption | Latchwork terminates the failed worker and retries once from cached progress |
| Model ready | Requests run in a dedicated browser worker and validated decisions may stage a proposal |
| Unsupported or failed | The failure is shown honestly; deterministic planning remains available |

## Offline generative UI (OpenUI)

The agent panel is generated UI that works with no internet. After you ask a question, the browser-local Llama 3.2 1B model picks and orders the panel's components as [OpenUI Lang](https://www.openui.com) programs, and `@openuidev/react-lang`'s `<Renderer>` draws them. Once the model is cached, all of this runs in the browser, including in airplane mode.

### What OpenUI does here

- The panel has six components: `LockedConstraints`, `RiskSummary`, `ProposalDiff`, `LaneBoard`, `ModelStatus` and `ApplyGate`.
- For each question the model writes one to three one-line programs, such as `root = ProposalDiff(0)` or `root = RiskSummary("detail")`. A risk question and a "find a safer plan" question get different panels.
- Arguments are integers or enum values only. The model writes no free text, no figures and no actions.
- Every figure comes from the existing planning code (`calculateMetrics`, `stageSaferPlan`, `describeConflicts`). Components look figures up from the workspace by id or index.

### How the output is constrained

1. **Grammar.** WebLLM 0.2.84 supports `response_format: { type: 'grammar', grammar }`. It compiles the EBNF with xgrammar 0.1.27 and masks every token outside it. For each request, `lib/openui-grammar.ts` builds a grammar that allows only one to three lines copied from the list that the current facts allow. The prompt is a short chat: the facts and allowed lines, a few example question-and-answer turns that use only lines allowed right now, then the question. Generation is capped at `max_tokens: 60`.
2. **Validation.** `lib/openui-local.ts` checks every line against the allowed list and OpenUI's own `createParser` with the component schemas. Queries, mutations, unknown components and unknown ids are all rejected.
3. **Fallback.** If the model is missing, fails, or writes anything invalid, a code-built panel renders instead. It carries a visible "Fixed panel" badge that gives the reason. A model panel carries "Composed by the local model". The panel is re-validated on every render, so a stale program never outlives its facts. For example, a staged diff disappears once you apply the plan.

`lib/openui-xgrammar.test.ts` loads the same xgrammar build that WebLLM bundles and proves the grammar compiles, accepts allowed panels and rejects anything else. No GPU is needed.

### Guardrails

- The model never applies, unlocks or changes anything. The panel library defines no actions. `ApplyGate` only moves keyboard focus to your own **Apply proposed plan** button.
- Whenever a proposal is staged, you see the move before you apply it. If the model's panel has no diff, Latchwork pins one, labelled "Pinned by Latchwork · staged change".
- Panel composition receives the workspace read-only and returns program text only. A test asserts that the workspace is unchanged.
- `lib/private-renderer.ts` sets OpenUI's devtools flag before the renderer loads, so the development inspector never mounts and no extra script is fetched.
- OpenUI's runtime telemetry is opt-in and never runs in a browser. Its install-time ping is skipped when `DO_NOT_TRACK=1` is set, which CI sets.

### Run it offline

```bash
DO_NOT_TRACK=1 npm install
npm run dev
```

1. Open the app in a WebGPU browser (recent Chrome or Edge) and click **Load Llama-3.2-1B-Instruct** once. The first download is about 0.66 GB; later loads come from the browser cache.
2. Turn on airplane mode or disconnect the network.
3. Ask "Find a safer plan without moving locked work", then "Explain the current risks". The panel changes per question. Nothing changes until you press Apply.

### Limits

- A WebGPU browser is needed for the model. Without WebGPU, or before the model is loaded, you get the fixed panel and the deterministic Safe planner.
- A 1B model sometimes picks a less useful panel. It always stays inside the grammar and the validator.
- Each question makes two local model calls: one action decision and one panel choice (up to 60 tokens). That adds latency on slow GPUs.
- The full live path was recorded once, on one GPU and one browser: all 32 test questions produced a valid program with no fallback, and 22 of 32 panels fit the question. See [the live 1B proof](docs/live-1b-openui-proof.md).
- "Explain the tradeoffs" is still a placeholder button.

## WebMCP tools

| Tool | Purpose | Agent can apply final changes? |
| --- | --- | --- |
| `get_workspace_state` | Read the scenario, constraints, steps, and staged proposal | No |
| `find_constraint_conflicts` | Inspect conflicts and tight handoffs | No |
| `stage_safer_plan` | Prepare a proposal that preserves locked work | No |

Final application stays in the visible human interface.

The model receives only the current scenario snapshot needed for its decision. No API key or hosted inference service is used.

## Local development

Requirements: Node.js 22.19 or newer.

```bash
npm install
npm run dev
```

Run the complete merge gate:

```bash
npm run verify
```

## Repository workflow

After the one-time repository bootstrap, changes reach `main` only through a feature branch and pull request. A pull request must include local verification evidence, pass GitHub CI, and receive an evidence-based code review before merge. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
