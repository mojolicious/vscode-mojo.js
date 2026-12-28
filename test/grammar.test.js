const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const oniguruma = require('vscode-oniguruma');
const {INITIAL, Registry, parseRawGrammar} = require('vscode-textmate');

const root = path.join(__dirname, '..');
const {contributes} = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

const files = {
  'text.html.derivative': require.resolve('tm-grammars/grammars/html-derivative.json'),
  'text.html.basic': require.resolve('tm-grammars/grammars/html.json'),
  'source.css': require.resolve('tm-grammars/grammars/css.json'),
  'source.js': require.resolve('tm-grammars/grammars/javascript.json'),
  'source.sql': require.resolve('tm-grammars/grammars/sql.json'),
  'source.ts': require.resolve('tm-grammars/grammars/typescript.json')
};
for (const grammar of contributes.grammars) files[grammar.scopeName] = path.join(root, grammar.path);

const registry = new Registry({
  onigLib: oniguruma.loadWASM(readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'))).then(() => ({
    createOnigScanner: patterns => new oniguruma.OnigScanner(patterns),
    createOnigString: string => new oniguruma.OnigString(string)
  })),
  loadGrammar: async scope => (files[scope] ? parseRawGrammar(readFileSync(files[scope], 'utf8'), files[scope]) : null),
  getInjections: scope =>
    contributes.grammars.filter(grammar => grammar.injectTo?.includes(scope)).map(grammar => grammar.scopeName)
});

// Returns a function to look up the scopes for the first occurrence of a string
async function tokenize(source, scope = 'text.html.tmpl') {
  const grammar = await registry.loadGrammar(scope);
  const tokens = [];
  let stack = INITIAL;
  let offset = 0;
  for (const line of source.split('\n')) {
    const result = grammar.tokenizeLine(line, stack);
    for (const token of result.tokens) tokens.push({end: offset + token.endIndex, scopes: token.scopes.join(' ')});
    stack = result.ruleStack;
    offset += line.length + 1;
  }
  return string => {
    const index = source.indexOf(string);
    assert.notEqual(index, -1, `"${string}" is not in the source`);
    return tokens.find(token => index < token.end).scopes;
  };
}

const TAG_BEGIN = /punctuation\.section\.embedded\.begin\.tmpl/;
const TAG_END = /punctuation\.section\.embedded\.end\.tmpl/;
const ESCAPE = /constant\.character\.escape\.tmpl/;
const CODE = /meta\.embedded\.(block|line)\.tmpl source\.js/;
const HTML_TAG = /meta\.tag\S*$|meta\.tag\S* punctuation/;

test('JavaScript lines', async () => {
  const at = await tokenize("% const a1 = 1;\n   %= b1\n\t%== c1\n%= 'open d1\n<p>100% e1</p>");
  assert.match(at('% const'), TAG_BEGIN);
  assert.doesNotMatch(at('% const'), CODE);
  assert.match(at('a1'), CODE);
  assert.match(at('%= b1'), TAG_BEGIN);
  assert.match(at('b1'), CODE);
  assert.match(at('%== c1'), TAG_BEGIN);
  assert.match(at('c1'), CODE);
  assert.match(at('<p>'), HTML_TAG);
  assert.doesNotMatch(at('% e1'), TAG_BEGIN);
});

test('Tags', async () => {
  const at = await tokenize('<b><%= a1 =%></b><%== b1 %><% // comment %><i>\n<% const s = `open %><u>');
  assert.match(at('<%= '), TAG_BEGIN);
  assert.match(at('a1'), CODE);
  assert.match(at('=%>'), TAG_END);
  assert.match(at('</b>'), HTML_TAG);
  assert.match(at('b1'), CODE);
  assert.match(at('comment'), /comment.*\.js/);
  assert.match(at('%><i>'), TAG_END);
  assert.match(at('<i>'), HTML_TAG);
  assert.match(at('<u>'), HTML_TAG);
  assert.doesNotMatch(at('<u>'), CODE);
});

test('Multi-line tags', async () => {
  const at = await tokenize('<%\n  a1\n  % b1;\n  /* open\n  % c1; %><p>\n<%= d1\n%>\n% e1');
  for (const name of ['a1', 'b1', 'c1', 'd1', 'e1']) assert.match(at(name), CODE, name);
  assert.doesNotMatch(at('% b1'), TAG_BEGIN);
  assert.doesNotMatch(at('% c1'), TAG_BEGIN);
  assert.match(at('%><p>'), TAG_END);
  assert.match(at('<p>'), HTML_TAG);
  assert.match(at('% e1'), TAG_BEGIN);
});

test('Comments', async () => {
  const at = await tokenize('  %# one <b>\n<%# two\n% three %><i>');
  assert.match(at('one'), /comment\.line\.tmpl/);
  assert.match(at('<b>'), /comment\.line\.tmpl/);
  assert.match(at('two'), /comment\.block\.tmpl/);
  assert.match(at('% three'), /comment\.block\.tmpl/);
  assert.match(at('<i>'), HTML_TAG);
});

test('Replacements', async () => {
  const at = await tokenize('  %% a1 <%= b1 %>\n<%%= c1 %>\n<{{d1(foo)}}><{{/d1}}>');
  assert.match(at('%% a1'), ESCAPE);
  assert.doesNotMatch(at('a1'), CODE);
  assert.match(at('b1'), CODE);
  assert.match(at('<%%'), ESCAPE);
  assert.doesNotMatch(at('c1'), CODE);
  assert.match(at('<{{d1'), ESCAPE);
  assert.match(at('<{{/d1'), ESCAPE);
});

test('Blocks', async () => {
  const at = await tokenize('<{foo(a1, b1)}>\n<b>\n<{/foo}><i>');
  assert.match(at('<{foo'), TAG_BEGIN);
  assert.match(at('foo'), /entity\.name\.function\.tmpl/);
  assert.match(at('b1'), CODE);
  assert.match(at('}>'), TAG_END);
  assert.match(at('<b>'), HTML_TAG);
  assert.match(at('<{/foo'), TAG_BEGIN);
  assert.match(at('<i>'), HTML_TAG);
});

test('Template syntax inside of HTML, JavaScript and CSS', async () => {
  const at = await tokenize(`<a href="<%= a1("x") %>" <%= b1 %> class="x">
<!-- <%= c1 %> -->
<script>
  % if (d1) {
  const foo = "<%= e1 %>" + bar;
  % }
</script>
<style>
  p { color: <%= f1 %>; width: 10px }
</style>
<div style="width: <%= g1 %>px" onclick="foo('<%= h1 %>')">last</div>`);
  for (const name of ['a1', 'b1', 'c1', 'd1', 'e1', 'f1', 'g1', 'h1']) assert.match(at(name), CODE, name);
  assert.match(at('class'), /entity\.other\.attribute-name/);
  assert.match(at('const'), /source\.js/);
  assert.doesNotMatch(at('bar'), /string|tmpl.*tmpl/);
  assert.match(at('width: 10px'), /source\.css/);
  assert.doesNotMatch(at('last'), /string|source|meta\.tag/);
});

for (const scope of ['source.js', 'source.ts']) {
  test(`Template literals (${scope})`, async () => {
    const at = await tokenize(
      `const t = tmpl\`<b class="\${a1}">
  <%= b1 %> \\\`
  %= c1
  %# comment
  <{foo(d1)}>
  <script>"<%= e1 %>"</script>
  %% f1
</b>\`;
const one = 1;
const u = tmpl\`%= g1\`;
const two = 100
% three;
const v = tmpl\`
%# last\`;
const w = tmpl\`%% g2\`;
const four = '<%= 5 %>';`,
      scope
    );
    assert.match(at('a1'), /meta\.template\.expression/);
    for (const name of ['b1', 'c1', 'd1', 'e1', 'g1']) assert.match(at(name), CODE, name);
    assert.match(at('\\`'), /constant\.character\.escape/);
    assert.match(at('comment'), /comment\.line\.tmpl/);
    assert.match(at('%% f1'), ESCAPE);
    assert.match(at('%% g2'), ESCAPE);
    assert.match(at('last'), /comment\.line\.tmpl/);
    for (const name of ['one', 'two', '% three', 'four', '<%= 5']) assert.doesNotMatch(at(name), /tmpl/, name);
  });
}

test('SQL literals', async () => {
  const at = await tokenize('const q = sql`SELECT * FROM a WHERE b = ${c1}`;\nconst one = 1;', 'source.js');
  assert.match(at('SELECT'), /keyword\S*\.sql/);
  assert.match(at('c1'), /meta\.template\.expression/);
  assert.doesNotMatch(at('one'), /string|sql/);
});
