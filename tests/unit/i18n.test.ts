import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import { LANGUAGES, loadLanguage, translate } from '@/i18n';

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
    f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []
  );

/** An example of a text in the code, with something in each gap */
function example(node: ts.Node): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return [...example(node.whenTrue), ...example(node.whenFalse)];
  if (!ts.isTemplateExpression(node)) return [];
  const gap = (e: ts.Expression) => {
    const code = e.getText();
    if (/'s'/.test(code)) return ['', 's'];
    if (/step\.what|^type$|buildMode/.test(code)) return ['road', 'settlement', 'city'];
    if (/isMe \?/.test(code)) return ['You are', 'Bo is'];
    if (/label/.test(code)) return ['the Longest Road'];
    return ['Bo'];
  };
  return node.templateSpans.reduce(
    (texts, span) => texts.flatMap((t) => gap(span.expression).map((g) => t + g + span.literal.text)),
    [node.head.text]
  );
}

function texts(file: string, wanted: (node: ts.Node) => ts.Node | undefined): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const walk = (node: ts.Node) => {
    const text = wanted(node);
    if (text) found.push(...example(text));
    ts.forEachChild(node, walk);
  };
  walk(source);
  return found.filter((t) => /[a-z]{2}/i.test(t));
}

const call = (node: ts.Node, name: string) =>
  ts.isCallExpression(node) && node.expression.getText() === name ? node.arguments : undefined;
const property = (node: ts.Node, name: string) =>
  ts.isPropertyAssignment(node) && node.name.getText() === name ? node.initializer : undefined;
const missing = (list: string[]) => [...new Set(list)].filter((t) => translate(t.trim()) === null);

describe.each(LANGUAGES.filter((l) => l.id !== 'en'))('$name', ({ id }) => {
  beforeAll(() => loadLanguage(id));

  it('has everything on the screen', () => {
    const shown = files('src').flatMap((f) => texts(f, (n) => call(n, 'tr')?.[0]));
    expect(shown.length).toBeGreaterThan(300);
    expect(missing(shown)).toEqual([]);
  });

  it('has the events and errors from the host and the room', () => {
    const sent = [...['host', 'hostManager', 'standings', 'peerManager', 'partyClient'].map((f) => `src/network/${f}.ts`), 'party/index.ts', 'party/utils.ts'].flatMap(
      (f) => texts(f, (n) => call(n, 'createLogEntry')?.[2] ?? property(n, 'error') ?? property(n, 'message'))
    );
    expect(sent.length).toBeGreaterThan(80);
    expect(missing(sent)).toEqual([]);
  });

  it('fills the gaps in the same order as the English text, which is how they are found', async () => {
    const { default: texts } = await import(`../../src/languages/${id}.ts`);
    const gaps = (text: string) => (text.match(/\{w?\}/g) ?? []).join();
    const wrong = Object.entries<string>(texts).filter(([from, to]) => to.includes('{') && gaps(from) !== gaps(to));
    expect(wrong).toEqual([]);
  });

  it('says what was built in the words that are shown as pictures', () => {
    const events = { 'a settlement': 'built a settlement.', 'a city': 'upgraded a settlement to a city.', 'a road': 'built a road.', 'the robber': 'moved the robber.', 'a development card': 'bought a development card.' };
    for (const [what, event] of Object.entries(events)) expect(translate(`Bo ${event}`)).toContain(translate(what));
  });
});

describe('a sentence', () => {
  it('has its cards translated but never the names', async () => {
    await loadLanguage('da');
    expect(translate('ore stole 1 wool from Bo.')).toBe('ore stjal 1 får fra Bo.');
    expect(translate('Bo offers 2 brick, 1 grain for 1 lumber to all players.')).toBe(
      'Bo tilbyder 2 mursten, 1 neg for 1 træ til alle.'
    );
    await loadLanguage('de');
    expect(translate('Bo stole 1 wool from ore.')).toBe('Bo stahl 1 Wolle von ore.');
  });
});
