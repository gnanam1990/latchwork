# Live proof: the 1B model composes the OpenUI panel

Date: 2026-12-18
Model: `Llama-3.2-1B-Instruct-q4f16_1-MLC` through WebLLM 0.2.84 (grammar mode, xgrammar 0.1.27)
Hardware: NVIDIA GeForce RTX 4080 Laptop GPU (12 GB, Lovelace, `shader-f16`), Windows 11
Browser: Chromium 156 with WebGPU, on the local dev server (`npm run dev`)
Workspace: the synthetic demo plan (`initialWorkspace`) for every question

## Result

| Set | Questions | Valid program | Fell back | Panel fits the question (before → after this change) |
| --- | ---: | ---: | ---: | ---: |
| Video-script questions | 3 | 3 | 0 | 1 → **3** |
| Other dev questions | 9 | 9 | 0 | 6 → 7 |
| Held-out set 1 | 10 | 10 | 0 | 4 → 7 |
| Held-out set 2 (written after tuning ended) | 10 | 10 | 0 | 3 → 5 |
| **Total** | **32** | **32** | **0** | **14 → 22** |

- **Valid program** means the model's output passed `parsePanelPrograms`: the allowed-line check and OpenUI's `createParser` with the component schemas. Every answer, before and after this change, was valid. The grammar does its job, and the fixed panel was never needed.
- **Fits the question** is a stricter, hand-written check per question. Examples: a risk question must show `RiskSummary`, "what is next" must show `LaneBoard("next")`, and a staged-plan question must show `ProposalDiff`. It measures usefulness, not safety.
- Each set ran three times, and the counts were identical each time. The panel call uses temperature 0. The action decision (temperature 0.1) changed on 2 dev questions between rounds, and the panel counts did not move.
- Latency after warm-up: median about 0.5 s per question for both local calls (action decision plus panel). The first question after a load took about 9 s while the GPU kernels compiled.
- Model load: the first download (about 0.66 GB, 22 shards into IndexedDB) took about 70 s. A cached reload took 9–14 s.

## The video script through the real UI

With the final code, the **Load** button, the question box and **Run locally** were driven in the page itself:

| Question | Action | Panel | Badge |
| --- | --- | --- | --- |
| Find a safer plan without moving locked work | `stage_safer_plan` | `ProposalDiff(0)`, `ApplyGate()` | Composed by the local model |
| Explain the current risks | `explain` | `RiskSummary("detail")`, `LockedConstraints("all")` (plus the diff, pinned by Latchwork) | Composed by the local model |
| Show me what is next | `stage_safer_plan` | `LaneBoard("next")` (plus the pinned diff) | Composed by the local model |

The page sent no network request while it answered these three questions.

## What changed and why

The first live run found the problem that the tests could not: every answer was valid, but almost every answer was a single line, and the model leaned towards `LockedConstraints("launch")`. "Find a safer plan" showed one locked decision instead of the diff, and "Show me what is next" did not show the Next lane.

Variants tried live, in order:

1. Topic rules plus inline examples in one prompt: worse. The model copied the allowed list in order.
2. A `Q:`/`A:` few-shot in one prompt: the model copied the first example for almost every question.
3. **Real chat turns** (system, then user/assistant example pairs, then the question): much better. This is the change.
4. Plain per-lane descriptions ("cards coming up next", not "the cards in one lane"): small gain, kept.
5. Listing single-constraint lines last: no gain, dropped.
6. Wrapping the question in `<untrusted>…</untrusted>`: 2 of 3 video-script questions went wrong, so the question is now a plain user turn with `<` and `>` stripped and a 280-character cap. Safety never rested on that tag. The grammar and the allowed-line validator limit any answer to panels that the facts already allow.

An example is shown only when every line of its answer is allowed right now, so the staged-plan example appears only while a proposal is staged.

## Question sets

- Video script: "Find a safer plan without moving locked work", "Explain the current risks", "Show me what is next".
- Other dev: "Keep the plan unchanged", "What could go wrong with this launch?", "Which decisions are locked?", "Is the model running on this device?", "Show the cards in the Now lane", "Stage a safer plan and show me the diff", "What should I review before I apply?", "Summarize the plan", "Show the ready lane".
- Held-out 1: "Where are the bottlenecks?", "List everything that cannot change", "What's happening right now?", "Which tasks are queued up after this?", "Is this running offline?", "Propose a less risky schedule", "How risky is the current plan?", "What is done and ready to ship?", "Show the proposed change before I approve it", "Tell me about the launch deadline".
- Held-out 2: "Which steps are blocked by tight handoffs?", "Show the work in progress", "What comes after the current work?", "Which items are finished?", "Does this need the internet?", "Make the schedule safer", "What is fixed and cannot move?", "Give me the risk breakdown", "What would change if I accept?", "What is the budget limit?".

Held-out set 1 was seen during tuning (variants 4–5), so held-out set 2 is the cleaner number: 5 of 10 fit.

## Method

The run used the repo's own code path, loaded from the dev server into the page: `createBrowserLocalModel`, then `runLocalAgent`, then `composeLocalPanel`, as `askLocalModel` in `app/page.tsx` does. The "before" column sent the previous prompt text from `main` as one user turn to the same loaded model, which is exactly what `main` sends.

## Limits

- One GPU, one browser, one synthetic plan. Lower-memory GPUs, other browsers and other plans were not measured.
- 10 of 32 panels still miss the question. The usual miss is `LockedConstraints("launch")` or another single locked decision when a question names a lane, the network or a risk. They are still valid panels, and the fixed panel is never needed.
- The action decision (an earlier prompt, not changed here) stages a plan for many questions that only ask to look, such as "Show me what is next". Staging is a reviewable proposal, never applied, so the board does not change.
- Airplane mode itself was not toggled. The evidence is that the page made no request while it answered. The model was already cached, and the model worker's own requests are not visible to that check.
