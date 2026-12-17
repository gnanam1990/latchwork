import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { constants, Script } from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { initialWorkspace, stageSaferPlan } from './planning';
import { buildPanelFacts } from './openui-spec';
import { allowedPanelLines, buildPanelGrammar } from './openui-grammar';

/*
 * WebLLM 0.2.84 bundles @mlc-ai/web-xgrammar 0.1.27 and compiles
 * `response_format: { type: 'grammar' }` with it. This test loads that same xgrammar
 * build (a UMD file with the wasm inlined) and checks our EBNF against it, so the
 * grammar is proven without a GPU or a model download.
 */

interface XGrammar {
  Grammar: { fromEBNF(ebnf: string, rootRule?: string): Promise<unknown> };
  Testings: { isGrammarAcceptString(grammar: unknown, input: string): Promise<boolean> };
}

function loadXGrammar(): XGrammar {
  const require = createRequire(import.meta.url);
  const file = require.resolve('@mlc-ai/web-xgrammar');
  const cjsModule = { exports: {} as Record<string, unknown> };
  // The emscripten loader uses a dynamic import inside the UMD body, so the script needs
  // Node's default module loader.
  const wrapper = new Script(
    `(function (exports, require, module, __filename, __dirname) {${readFileSync(file, 'utf8')}\n})`,
    { filename: file, importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
  ).runInThisContext() as (...args: unknown[]) => void;
  wrapper(cjsModule.exports, require, cjsModule, file, dirname(file));
  return cjsModule.exports as unknown as XGrammar;
}

let xgrammar: XGrammar;

beforeAll(() => {
  xgrammar = loadXGrammar();
});

describe.each([
  ['no proposal', initialWorkspace],
  ['a staged proposal', stageSaferPlan(initialWorkspace)],
])('panel grammar under xgrammar 0.1.27 with %s', (_label, workspace) => {
  const lines = allowedPanelLines(buildPanelFacts(workspace, 'ready'));
  const accepts = async (input: string) => xgrammar.Testings.isGrammarAcceptString(
    await xgrammar.Grammar.fromEBNF(buildPanelGrammar(lines)),
    input,
  );

  it('compiles and accepts one to three allowed lines', async () => {
    expect(await accepts(lines[0]!)).toBe(true);
    expect(await accepts(lines.at(-1)!)).toBe(true);
    expect(await accepts(lines.slice(0, 3).join('\n'))).toBe(true);
  });

  it.each([
    ['four lines', () => lines.slice(0, 4).join('\n')],
    ['free text', () => 'The plan looks safe.'],
    ['an unknown component', () => 'root = Apply()'],
    ['single-quoted enums', () => "root = RiskSummary('brief')"],
    ['a trailing newline', () => `${lines[0]}\n`],
    ['a number of its own', () => 'root = ProposalDiff(7)'],
  ])('rejects %s', async (_case, input) => {
    expect(await accepts(input())).toBe(false);
  });
});
