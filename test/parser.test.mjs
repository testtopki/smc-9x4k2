// Parser tests for smartest-helper.user.js
// Run: node test/parser.test.mjs
//
// The userscript is a single IIFE with no exports, so the pure functions are
// lifted out of the source text and evaluated on their own. Nothing here
// touches a browser.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'smartest-helper.user.js'), 'utf8');

function sliceFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`missing function ${name}`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced function ${name}`);
}

function sliceConst(src, name) {
  const start = src.indexOf(`const ${name} = `);
  if (start === -1) throw new Error(`missing const ${name}`);
  const lineEnd = src.indexOf('\n', start);
  const open = src.indexOf('{', start);
  // Single-line constant: the first brace belongs to a later block.
  if (open === -1 || open > lineEnd) return src.slice(start, lineEnd).replace(/\r$/, '');
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, src.indexOf(';', i) + 1);
    }
  }
  throw new Error(`unbalanced const ${name}`);
}

const code = [
  sliceConst(source, 'CYR_TO_LAT'),
  sliceConst(source, 'MC_LETTERS'),
  sliceFunction(source, 'norm'),
  sliceFunction(source, 'toLatinUpper'),
  sliceFunction(source, 'lettersFromAnswerLine'),
  sliceFunction(source, 'parseAIResponse'),
  sliceFunction(source, 'resolveMCTargetTexts'),
  'return { parseAIResponse, resolveMCTargetTexts, lettersFromAnswerLine };',
].join('\n\n');

const { parseAIResponse, resolveMCTargetTexts, lettersFromAnswerLine } = new Function(code)();

let passed = 0;
const failures = [];

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    return;
  }
  failures.push(`${label}\n  expected ${e}\n  actual   ${a}`);
}

const mc = (texts) => ({
  index: 1,
  type: 'multiple-choice',
  singleCorrect: true,
  answers: texts.map((text, i) => ({ letter: String.fromCharCode(65 + i), text })),
});

const geo = mc(['Амазонка', 'Нил', 'Мисисипи', 'Яндзъ']);

// --- parseAIResponse -------------------------------------------------------

eq('single letter', parseAIResponse('Q1: B'), { 1: 'B' });
eq('two letters', parseAIResponse('Q1: A, C'), { 1: 'A, C' });
eq('cyrillic letter', parseAIResponse('Q2: В'), { 2: 'В' });
eq('bracket placeholder', parseAIResponse('Q5: [A, C]'), { 5: 'A, C' });
eq('option prefixed with letter', parseAIResponse('Q4: B) Нил'), { 4: 'B' });
eq('inline prose after letter', parseAIResponse('Q10: B — защото е най-дълга'), { 10: 'B' });
eq('trailing prose line', parseAIResponse('Q10: B\nУспех!'), { 10: 'B' });
eq('trailing prose with bullet', parseAIResponse('Q7: C\n- бележка: провери'), { 7: 'C' });
eq('option text answer', parseAIResponse('Q3: Амазонка'), { 3: 'Амазонка' });
eq('cyrillic word is not a letter', parseAIResponse('Q3: Нил'), { 3: 'Нил' });
eq('open answer multi-line', parseAIResponse('Q6: Първи ред\nВтори ред'), { 6: 'Първи ред\nВтори ред' });
eq('question word prefix', parseAIResponse('Въпрос 7: C'), { 7: 'C' });
eq('code fence stripped', parseAIResponse('```\nQ1: B\n```'), { 1: 'B' });
eq('empty input', parseAIResponse(''), {});
eq('no answers', parseAIResponse('Успех!'), {});
eq('blank value dropped', parseAIResponse('Q1: \nQ2: C'), { 2: 'C' });

// --- lettersFromAnswerLine -------------------------------------------------

eq('letters: single', lettersFromAnswerLine('B'), ['B']);
eq('letters: list', lettersFromAnswerLine('A, C'), ['A', 'C']);
eq('letters: and', lettersFromAnswerLine('A и C'), ['A', 'C']);
eq('letters: slash', lettersFromAnswerLine('A/C'), ['A', 'C']);
eq('letters: word rejected', lettersFromAnswerLine('Амазонка'), null);
eq('letters: number rejected', lettersFromAnswerLine('42'), null);

// --- resolveMCTargetTexts --------------------------------------------------

eq('resolve latin letter', resolveMCTargetTexts(geo, 'B'), ['Нил']);
eq('resolve cyrillic letter', resolveMCTargetTexts(geo, 'В'), ['Нил']);
eq('resolve two letters', resolveMCTargetTexts(geo, 'A, C'), ['Амазонка', 'Мисисипи']);
eq('resolve inline prose', resolveMCTargetTexts(geo, 'B — защото'), ['Нил']);
eq('resolve newline prose', resolveMCTargetTexts(geo, 'B\nУспех!'), ['Нил']);
eq('resolve option text', resolveMCTargetTexts(geo, 'Мисисипи'), ['Мисисипи']);
eq('resolve unknown letter', resolveMCTargetTexts(geo, 'Z'), []);
eq('resolve empty', resolveMCTargetTexts(geo, ''), []);

// ---------------------------------------------------------------------------

if (failures.length > 0) {
  console.error(`FAIL ${failures.length}, passed ${passed}\n`);
  for (const f of failures) console.error(f + '\n');
  process.exitCode = 1;
} else {
  console.log(`ok - ${passed} assertions`);
}
