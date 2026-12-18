# Burn The Chat entry: Latchwork

Draft only. Do not post until the owner approves the post, the video and the teammate list.

## Post

- **Name:** Latchwork: offline generative UI
- **One line:** A 1B model running in your browser builds the agent panel as OpenUI, with no internet, while your locked decisions stay locked.
- **Track:** Playing with Fire (Wildcard)
- **Repo:** https://github.com/gnanam1990/latchwork
- **Video:** [add link after recording]
- **Teammates:** [add names and handles before posting]

**OpenUI does:** a browser-local Llama 3.2 1B picks and orders one to three OpenUI components for each question. These are the locked constraints, risks, the staged diff, one lane, the model status and an apply gate. WebLLM's grammar mode keeps it inside a per-request grammar, then `createParser` validates the result. The planner computes every figure, and the model cannot apply, unlock or change anything.

**Proof:** in a recorded live run (RTX 4080 laptop GPU, Chromium with WebGPU), all 32 test questions produced a valid OpenUI program with no fallback. The three video questions got the panel they ask for, and 22 of 32 overall did. Details, held-out sets and limits are in [docs/live-1b-openui-proof.md](live-1b-openui-proof.md).

## X post

> Latchwork: generative UI, no internet. A 1B model in the browser picks the agent panel as OpenUI Lang in a grammar; createParser checks it. Live: 32/32 valid, 22/32 on topic. It can't apply anything.
>
> Playing with Fire @openuidev
> github.com/gnanam1990/latchwork
> [video link]

277 of 280 characters once the video link is in (X counts each link as 23).

## Video script (about 1 minute, recorded in airplane mode)

Before recording: load the model once while online, then turn on airplane mode. Show the airplane icon in the recording. Use the synthetic demo plan only.

| Time | On screen | Voice-over |
|---|---|---|
| 0–5 s | Latchwork board, airplane mode visible | "Planning agents usually need the cloud. This one builds its own UI with no internet." |
| 5–20 s | Type "Find a safer plan without moving locked work", then Run locally | "A 1B model runs in the browser. It stages a safer plan and picks the panel: the diff, the risks and the apply gate." |
| 20–35 s | Type "Explain the current risks", then Run locally | "A different question gets a different panel: risks in detail plus the locked decisions. Every number comes from the planner, not the model." |
| 35–45 s | Type "Show me what is next", then Run locally | "The panel is OpenUI Lang. A grammar allows only one to three known lines, with integers or enums as arguments." |
| 45–55 s | Point at "Go to the Apply button" and the "Composed by the local model" badge | "The model cannot apply anything. Its button only moves focus to my Apply button. Invalid output falls back to a fixed panel, labelled as one." |
| 55–60 s | Repo URL | "Latchwork, on GitHub. OpenUI does the panel; I do the deciding." |

Rehearse once before recording: the 1B model's panel choice per question can vary.

## Before posting

- [ ] Recorded in airplane mode with the synthetic plan
- [ ] Model panel badge visible at least once
- [ ] README limits section is still true
- [ ] Teammates named and tagged
- [ ] Video link added to the X post, and @openuidev tagged
- [ ] Owner OK for the post
