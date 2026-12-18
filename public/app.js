// Folio front-end (formerly LaTeX Studio)
import * as pdfjs from './vendor/pdfjs/build/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/build/pdf.worker.min.mjs';

const TOKEN = document.querySelector('meta[name=token]').content;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
async function api(name, body) {
  const r = await fetch('/api/' + name, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
// toast(message, ms, { label, fn }) – the optional action shows as a button, e.g. "Show in folder"
function toast(msg, ms = 2600, action) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  if (action) {
    const b = document.createElement('button'); b.className = 'toast-act'; b.textContent = action.label;
    b.onclick = () => { t.classList.add('hidden'); action.fn(); };
    t.appendChild(b);
  }
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
function ask(text, def = '', { input = true } = {}) {
  return new Promise((resolve) => {
    $('modalText').textContent = text; const inp = $('modalInput');
    inp.classList.toggle('hidden', !input); inp.value = def; $('modal').classList.remove('hidden');
    if (input) { inp.focus(); inp.select(); } else $('modalOk').focus();
    const done = (v) => { $('modal').classList.add('hidden'); $('modalOk').onclick = $('modalCancel').onclick = inp.onkeydown = null; resolve(v); };
    $('modalOk').onclick = () => done(input ? inp.value : true);
    $('modalCancel').onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(inp.value); if (e.key === 'Escape') done(null); };
  });
}
// popup menus: items = [[label, fn, {k, checked, sub}] | '-' | {label}]
function popMenu(anchor, items, { above = false, alignRight = false } = {}) {
  closeMenus();
  const m = document.createElement('div'); m.className = 'menu dyn';
  for (const it of items) {
    if (it === '-') { m.insertAdjacentHTML('beforeend', '<div class="menu-sep"></div>'); continue; }
    if (it.label) { const d = document.createElement('div'); d.className = 'menu-label'; d.textContent = it.label; m.appendChild(d); continue; }
    const [label, fn, o = {}] = it;
    const b = document.createElement('button'); b.className = 'menu-item';
    b.innerHTML = `${o.checked !== undefined ? `<span style="width:12px">${o.checked ? '✓' : ''}</span>` : ''}<span>${esc(label)}</span>${o.sub ? `<span class="menu-sub">${esc(o.sub)}</span>` : ''}${o.k ? `<span class="k">${o.k}</span>` : ''}`;
    b.onclick = () => { closeMenus(); fn(); };
    m.appendChild(b);
  }
  document.body.appendChild(m);
  placeMenu(m, anchor, above, alignRight);
}
function placeMenu(m, anchor, above, alignRight) {
  const r = anchor.getBoundingClientRect(); m.classList.remove('hidden');
  const w = m.offsetWidth, h = m.offsetHeight;
  let x = alignRight ? r.right - w : r.left; x = Math.max(8, Math.min(x, innerWidth - w - 8));
  let y = above ? r.top - h - 6 : r.bottom + 6; if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  m.style.left = x + 'px'; m.style.top = y + 'px';
}
function closeMenus() { document.querySelectorAll('.menu.dyn').forEach((m) => m.remove()); $('compileMenu').classList.add('hidden'); document.querySelectorAll('.mb-menus .open, .fmtbar .open').forEach((b) => b.classList.remove('open')); }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu') && !e.target.closest('[data-menu-anchor]')) closeMenus(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

// ------------------------------------------------------------------ state
const S = {
  root: null, main: null, tree: [], tabs: [], active: null,
  engine: 'pdflatex', autoCompile: true, claudeAutoCompile: true, model: '', mode: 'edit',
  chats: [], chat: null, lastCompile: null, pdfRel: null, compiling: false, run: null,
  attach: [], // files attached for Claude: { name, rel, text, image, uploading }
};
const rel = (p) => p.replace(/\\/g, '/');
const toRel = (abs) => {
  if (!S.root || !abs) return abs;
  const a = rel(abs), r = rel(S.root).replace(/\/$/, '') + '/';
  return a.toLowerCase().startsWith(r.toLowerCase()) ? a.slice(r.length) : a;
};
const samePath = (a, b) => a && b && rel(a).toLowerCase() === rel(b).toLowerCase();

// ------------------------------------------------------------------ theme
let theme = store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
function applyTheme(t) {
  theme = t; document.documentElement.dataset.theme = t; store.set('theme', t);
  if (window.monaco) monaco.editor.setTheme(t === 'dark' ? 'latex-dark' : 'latex-light');
}
applyTheme(theme);
$('btnTheme').onclick = () => applyTheme(theme === 'dark' ? 'light' : 'dark');

// settings and the list of installed tools load while the editor itself is loading (start-up speed)
const statePromise = api('state');
// ------------------------------------------------------------------ monaco
await new Promise((resolve) => {
  window.MonacoEnvironment = { getWorkerUrl: () => './vendor/monaco/vs/base/worker/workerMain.js' };
  require.config({ paths: { vs: './vendor/monaco/vs' } });
  require(['vs/editor/editor.main'], resolve);
});
setupLatexLanguage();
monaco.editor.defineTheme('latex-light', { base: 'vs', inherit: true, rules: [
  { token: 'keyword', foreground: '0033b3' }, { token: 'keyword.env', foreground: '871094', fontStyle: 'bold' },
  { token: 'type', foreground: '067d17' }, { token: 'string.math', foreground: 'a0522d' }, { token: 'comment', foreground: '8c8c8c', fontStyle: 'italic' },
  { token: 'keyword.section', foreground: '0033b3', fontStyle: 'bold' }],
  colors: { 'editor.background': '#ffffff', 'editorLineNumber.foreground': '#8592a6', 'editorLineNumber.activeForeground': '#1f4e79',
    'editor.lineHighlightBackground': '#f1f5fa', 'editor.lineHighlightBorder': '#e3e9f1', 'editor.selectionBackground': '#c7d8ec' } });
monaco.editor.defineTheme('latex-dark', { base: 'vs-dark', inherit: true, rules: [
  { token: 'keyword', foreground: 'e6e6e6' }, { token: 'keyword.env', foreground: 'e6e6e6' },
  { token: 'type', foreground: 'f5c542' }, { token: 'string.math', foreground: 'f78c6c' }, { token: 'comment', foreground: '8b8b8b' },
  { token: 'keyword.section', foreground: 'ffffff', fontStyle: 'bold' }, { token: 'delimiter.curly', foreground: 'f5c542' }],
  colors: { 'editor.background': '#101012', 'editorLineNumber.foreground': '#5c5c62', 'editorLineNumber.activeForeground': '#d0d0d4', 'editor.lineHighlightBorder': '#2a2a2e' } });
const editor = monaco.editor.create($('editor'), {
  model: null, automaticLayout: true, wordWrap: store.get('wordWrap', 'on'), fontSize: store.get('fontSize', 15), minimap: { enabled: false },
  fontFamily: 'Cascadia Code, Consolas, monospace', theme: theme === 'dark' ? 'latex-dark' : 'latex-light', lineHeight: 1.55,
  scrollBeyondLastLine: false, unicodeHighlight: { ambiguousCharacters: false }, renderLineHighlight: 'line',
  quickSuggestions: { other: true, comments: false, strings: true }, padding: { top: 6 }, smoothScrolling: true,
  glyphMargin: false, folding: true, lineNumbersMinChars: 3, overviewRulerBorder: false, scrollbar: { verticalScrollbarSize: 10 },
});
const K = monaco.KeyMod.CtrlCmd, KC = monaco.KeyCode;
editor.addCommand(K | KC.KeyS, () => saveActive(true));
editor.addCommand(K | KC.Enter, () => compile());
editor.addCommand(K | monaco.KeyMod.Shift | KC.Enter, () => compileAll());
editor.addCommand(K | KC.KeyJ, () => syncToPdf());
editor.addCommand(K | KC.KeyL, () => focusClaude());
editor.addCommand(K | KC.KeyO, () => openFileDialog());
const isMd = () => editor.getModel() && editor.getModel().getLanguageId() === 'markdown';
editor.addCommand(K | KC.KeyB, () => (isMd() ? wrapSelection('**', '**') : wrapSelection('\\textbf{', '}')));
editor.addCommand(K | KC.KeyI, () => (isMd() ? wrapSelection('*', '*') : wrapSelection('\\textit{', '}')));
editor.addCommand(K | KC.Slash, () => editor.trigger('k', 'editor.action.commentLine'));
editor.onDidChangeCursorSelection(() => { updateCtxLine(); highlightOutline(); updateCrumbs(); });
editor.onDidChangeModelContent(() => { renderTabs(); clearTimeout(editor._ot); editor._ot = setTimeout(() => { renderOutline(); updateCrumbs(); }, 500); });

function wrapSelection(a, b) {
  const sel = editor.getSelection(); if (!sel) return;
  const txt = editor.getModel().getValueInRange(sel);
  editor.executeEdits('wrap', [{ range: sel, text: a + txt + b }]);
  if (!txt) { const p = editor.getPosition(); editor.setPosition({ lineNumber: p.lineNumber, column: p.column - b.length }); }
  editor.focus();
}

function setupLatexLanguage() {
  monaco.languages.register({ id: 'latex', extensions: ['.tex', '.sty', '.cls', '.ltx'] });
  monaco.languages.register({ id: 'bibtex', extensions: ['.bib'] });
  monaco.languages.setLanguageConfiguration('latex', {
    comments: { lineComment: '%' },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$', notIn: ['comment'] }],
    surroundingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '$', close: '$' }],
    wordPattern: /(-?\d*\.\d\w*)|([^\`\~\!\@\#\$\%\^\&\*\(\)\-\=\+\[\{\]\}\\\|\;\:\'\"\,\.\<\>\/\?\s]+)/g,
  });
  monaco.languages.setMonarchTokensProvider('latex', {
    tokenizer: {
      root: [
        [/%.*$/, 'comment'],
        [/(\\(?:begin|end))(\s*\{)([a-zA-Z*]+)(\})/, ['keyword.env', 'delimiter.curly', 'type', 'delimiter.curly']],
        [/\\(?:part|chapter|section|subsection|subsubsection|paragraph|title|author|maketitle|documentclass|usepackage)\*?/, 'keyword.section'],
        [/\\[a-zA-Z@]+\*?/, 'keyword'],
        [/\\./, 'keyword'],
        [/\$\$/, { token: 'string.math', next: '@mathDD' }],
        [/\$/, { token: 'string.math', next: '@mathD' }],
        [/\\\[/, { token: 'string.math', next: '@mathB' }],
        [/\\\(/, { token: 'string.math', next: '@mathP' }],
        [/[{}]/, 'delimiter.curly'], [/[\[\]]/, 'delimiter.square'], [/[&~]/, 'operator'],
      ],
      mathD: [[/%.*$/, 'comment'], [/\\./, 'string.math'], [/\$/, { token: 'string.math', next: '@pop' }], [/[^\\$%]+/, 'string.math']],
      mathDD: [[/%.*$/, 'comment'], [/\\./, 'string.math'], [/\$\$/, { token: 'string.math', next: '@pop' }], [/[^\\$%]+|\$/, 'string.math']],
      mathB: [[/%.*$/, 'comment'], [/\\\]/, { token: 'string.math', next: '@pop' }], [/\\./, 'string.math'], [/[^\\%]+/, 'string.math']],
      mathP: [[/%.*$/, 'comment'], [/\\\)/, { token: 'string.math', next: '@pop' }], [/\\./, 'string.math'], [/[^\\%]+/, 'string.math']],
    },
  });
  monaco.languages.setMonarchTokensProvider('bibtex', {
    tokenizer: { root: [[/%.*$/, 'comment'], [/@\w+/, 'keyword'], [/\b\w+(?=\s*=)/, 'type'], [/"[^"]*"/, 'string'], [/[{}]/, 'delimiter.curly']] },
  });

  const CMDS = ['section{}', 'subsection{}', 'subsubsection{}', 'chapter{}', 'paragraph{}', 'textbf{}', 'textit{}', 'emph{}', 'underline{}', 'texttt{}', 'textsc{}',
    'label{}', 'ref{}', 'eqref{}', 'cite{}', 'citep{}', 'citet{}', 'autoref{}', 'cref{}', 'pageref{}', 'footnote{}', 'url{}', 'href{}{}', 'includegraphics[width=\\linewidth]{}',
    'caption{}', 'centering', 'item ', 'usepackage{}', 'documentclass{}', 'newcommand{}{}', 'renewcommand{}{}', 'title{}', 'author{}', 'date{}', 'maketitle', 'tableofcontents',
    'frac{}{}', 'dfrac{}{}', 'sqrt{}', 'sum_{}^{}', 'int_{}^{}', 'prod_{}^{}', 'lim_{}', 'infty', 'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'theta', 'lambda', 'mu', 'pi', 'sigma', 'phi', 'omega',
    'Gamma', 'Delta', 'Theta', 'Lambda', 'Sigma', 'Phi', 'Omega', 'partial', 'nabla', 'cdot', 'times', 'leq', 'geq', 'neq', 'approx', 'in', 'subseteq', 'rightarrow', 'Rightarrow', 'mapsto',
    'mathbb{}', 'mathcal{}', 'mathrm{}', 'mathbf{}', 'operatorname{}', 'left(', 'right)', 'quad', 'qquad', 'hspace{}', 'vspace{}', 'newline', 'newpage', 'clearpage', 'noindent',
    'bibliography{}', 'bibliographystyle{}', 'printbibliography', 'addbibresource{}', 'input{}', 'include{}', 'hline', 'toprule', 'midrule', 'bottomrule', 'multicolumn{}{}{}', 'textwidth', 'linewidth'];
  const ENVS = ['document', 'equation', 'equation*', 'align', 'align*', 'gather', 'multline', 'figure', 'table', 'tabular', 'itemize', 'enumerate', 'description', 'center',
    'abstract', 'theorem', 'lemma', 'proof', 'definition', 'corollary', 'remark', 'example', 'minipage', 'verbatim', 'quote', 'cases', 'matrix', 'pmatrix', 'bmatrix', 'frame', 'thebibliography', 'subfigure', 'tikzpicture'];
  const snip = (s) => { let n = 0; return s.replace(/\{\}/g, () => `{$${++n}}`); };

  monaco.languages.registerCompletionItemProvider('latex', {
    triggerCharacters: ['\\', '{', ','],
    async provideCompletionItems(model, pos) {
      const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
      const CK = monaco.languages.CompletionItemKind;
      const rangeFrom = (startCol) => new monaco.Range(pos.lineNumber, startCol, pos.lineNumber, pos.column);
      let m = line.match(/\\(?:[a-zA-Z]*ref|[cC]ref|eqref)\{([^}]*)$/);
      if (m) {
        const { labels } = await projectIndex(); const word = m[1].split(',').pop();
        return { suggestions: labels.map((l) => ({ label: l, kind: CK.Reference, insertText: l, range: rangeFrom(pos.column - word.length) })) };
      }
      m = line.match(/\\(?:[a-zA-Z]*cite[a-zA-Z]*)\*?(?:\[[^\]]*\])*\{([^}]*)$/);
      if (m) {
        const { bib } = await projectIndex(); const word = m[1].split(',').pop().trimStart();
        const range = rangeFrom(pos.column - word.length);
        return { suggestions: [...bib.map((b) => ({ label: b.key, detail: b.title, kind: CK.Reference, insertText: b.key, range, sortText: '0' + b.key })),
          ...(await libraryCompletions(word, bib, range))] };
      }
      m = line.match(/\\begin\{([a-zA-Z*]*)$/);
      if (m) {
        const full = model.getLineContent(pos.lineNumber); const indent = full.match(/^\s*/)[0];
        const endCol = full[pos.column - 1] === '}' ? pos.column + 1 : pos.column;
        return { suggestions: ENVS.map((e) => ({ label: e, kind: CK.Module, insertText: `${e}}\n${indent}\t$0\n${indent}\\end{${e}}`, insertTextRules: 4, range: new monaco.Range(pos.lineNumber, pos.column - m[1].length, pos.lineNumber, endCol) })) };
      }
      m = line.match(/\\([a-zA-Z]*)$/);
      if (m) {
        const r = rangeFrom(pos.column - m[1].length - 1);
        const items = CMDS.map((c) => ({ label: '\\' + c.replace(/\{\}|\[.*?\]/g, (x) => x === '{}' ? '{…}' : '[…]').trim(), kind: CK.Function, insertText: '\\' + snip(c), insertTextRules: 4, range: r, filterText: '\\' + c }));
        items.push({ label: '\\begin{…}', kind: CK.Snippet, insertText: '\\begin{${1:env}}\n\t$0\n\\end{${1:env}}', insertTextRules: 4, range: r, filterText: '\\begin' });
        const bodies = { figure: '\\centering\n\t\\includegraphics[width=0.8\\linewidth]{$1}\n\t\\caption{$2}\n\t\\label{fig:$3}', table: '\\centering\n\t\\begin{tabular}{${1:lcr}}\n\t\t\\hline\n\t\t$2\n\t\t\\hline\n\t\\end{tabular}\n\t\\caption{$3}\n\t\\label{tab:$4}', itemize: '\\item $0', enumerate: '\\item $0', equation: '$0', align: '$0' };
        for (const [e, body] of Object.entries(bodies)) {
          const opt = (e === 'figure' || e === 'table') ? '[htbp]' : '';
          items.push({ label: `\\begin{${e}} …`, kind: CK.Snippet, insertText: `\\begin{${e}}${opt}\n\t${body}\n\\end{${e}}`, insertTextRules: 4, range: r, filterText: '\\' + e, sortText: '~' });
        }
        return { suggestions: items };
      }
      return { suggestions: [] };
    },
  });
}

// references from the library file / Zotero that are not in the project yet; choosing one copies its entry into the
// project's .bib (command folio.addBib), so the document still compiles on any computer
async function libraryCompletions(word, projectBib, range) {
  if (!state.settings.bibLibrary && word.length < 2) return [];
  let r;
  try { r = await api('bib-search', { q: word }); } catch { return []; }
  const have = new Set(projectBib.map((b) => b.key));
  return r.entries.filter((e) => !have.has(e.key)).map((e) => ({
    label: e.key, kind: monaco.languages.CompletionItemKind.Reference, insertText: e.key, range, sortText: '2' + e.key,
    detail: `${e.source === 'zotero' ? 'Zotero' : 'library'} · ${(e.author || '').split(/\s+and\s+/)[0].split(',')[0]} ${e.year || ''} · ${e.title || ''}`,
    command: { id: 'folio.addBib', title: 'Add to project .bib', arguments: [e.key] },
  }));
}
monaco.editor.registerCommand('folio.addBib', async (_a, key) => {
  try { const r = await api('bib-add', { root: S.root, main: S.main, key }); if (r.added) { toast(`Added ${key} to ${r.target}`, 3000); indexCache.at = 0; refreshTree(); } }
  catch (e) { toast(e.message, 5000); }
});
// Markdown / Quarto / R Markdown: "@" suggests citation keys from .bib files and Quarto cross-reference labels
monaco.languages.registerCompletionItemProvider('markdown', {
  triggerCharacters: ['@'],
  async provideCompletionItems(model, pos) {
    const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
    const m = line.match(/@([\w:.\-]*)$/);
    if (!m) return { suggestions: [] };
    const CK = monaco.languages.CompletionItemKind;
    const range = new monaco.Range(pos.lineNumber, pos.column - m[1].length, pos.lineNumber, pos.column);
    const text = model.getValue(), refs = new Set();
    for (const x of text.matchAll(/#\|\s*label:\s*["']?((?:fig|tbl|lst|eq|sec|thm|lem|cor|def|exm|exr)-[\w-]+)/g)) refs.add(x[1]);
    for (const x of text.matchAll(/\{#((?:fig|tbl|lst|eq|sec|thm|lem|cor|def|exm|exr)-[\w-]+)/g)) refs.add(x[1]);
    const { bib } = await projectIndex();
    return { suggestions: [
      ...[...refs].map((r) => ({ label: '@' + r, filterText: r, kind: CK.Reference, insertText: r, range, detail: 'cross-reference', sortText: '0' + r })),
      ...bib.map((b) => ({ label: '@' + b.key, filterText: b.key, kind: CK.Reference, insertText: b.key, range, detail: b.title, sortText: '1' + b.key })),
      ...(await libraryCompletions(m[1], bib, range)).map((x) => ({ ...x, label: '@' + x.label })),
    ] };
  },
});

let indexCache = { at: 0, data: { labels: [], bib: [] } };
async function projectIndex() {
  if (Date.now() - indexCache.at < 8000) return indexCache.data;
  const files = flatFiles(S.tree).filter((f) => /\.(tex|bib)$/i.test(f)).slice(0, 150);
  const labels = new Set(), bib = [];
  await Promise.all(files.map(async (f) => {
    const tab = S.tabs.find((t) => samePath(t.path, f));
    let txt;
    try { txt = tab ? tab.model.getValue() : (await api('read', { root: S.root, path: f })).content; } catch { return; }
    if (/\.tex$/i.test(f)) for (const m of txt.matchAll(/\\label\{([^}]+)\}/g)) labels.add(m[1]);
    else for (const m of txt.matchAll(/@\w+\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g)) {
      const t = m[2].match(/title\s*=\s*[{"]+([^}"]+)/i); bib.push({ key: m[1], title: t ? t[1] : '' });
    }
  }));
  indexCache = { at: Date.now(), data: { labels: [...labels].sort(), bib } };
  return indexCache.data;
}
const flatFiles = (nodes, out = []) => { for (const n of nodes) n.dir ? flatFiles(n.children, out) : out.push(n.path); return out; };

// ------------------------------------------------------------------ startup
const state = await statePromise;
const ABOUT = state.about || { name: 'Folio', version: '', developer: 'Dr. Tariq Masood', affiliation: 'Aligarh Muslim University, Aligarh', year: 2026 };
async function showAbout() {
  const cancel = $('modalCancel'); cancel.classList.add('hidden');
  await ask(`${ABOUT.name} ${ABOUT.version}
A writing studio for LaTeX, Markdown, Quarto and R Markdown, with an AI assistant.

Developed by ${ABOUT.developer}
${ABOUT.affiliation}

© ${ABOUT.year} ${ABOUT.developer}. Free software under the MIT License.
It includes open-source components (Monaco Editor, PDF.js, KaTeX, Typo.js, Node.js); see THIRD-PARTY-NOTICES.txt in the Folio folder.`, '', { input: false });
  cancel.classList.remove('hidden');
}
$('aboutLine').textContent = `${ABOUT.name} ${ABOUT.version} · developed by ${ABOUT.developer}, ${ABOUT.affiliation}`;
$('aboutLink').onclick = (e) => { e.preventDefault(); showAbout(); };
$('guideLink').onclick = (e) => { e.preventDefault(); openGuide(); };

// ---- the PDF user guide, shown inside Folio (rendered with pdf.js; links, search, zoom and page jump work)
const GD = { doc: null, pages: [], zoom: 1, cur: 1, texts: null, found: -1, q: '', obs: null };
async function openGuide(page) {
  const el = $('guide'); el.classList.remove('hidden');
  if (!GD.doc) {
    $('guideStatus').textContent = 'Loading…';
    try {
      const r = await fetch('/api/guide', { headers: { 'X-Token': TOKEN } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The user guide was not found.');
      GD.doc = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()), isEvalSupported: false }).promise;
    } catch (e) { $('guideStatus').textContent = ''; closeGuide(); return toast(e.message, 6000); }
    $('guideStatus').textContent = '';
    $('guideCount').textContent = GD.doc.numPages; $('guidePage').max = GD.doc.numPages;
    await buildGuide();
  }
  if (page) goGuide(page);
}
function closeGuide() { $('guide').classList.add('hidden'); }
async function buildGuide() {
  const body = $('guideBody'), keep = GD.cur || 1;
  body.innerHTML = ''; GD.pages = [];
  const avail = Math.max(360, Math.min(1000, body.clientWidth - 48));
  for (let i = 1; i <= GD.doc.numPages; i++) {
    const page = await GD.doc.getPage(i);
    const v0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (avail * GD.zoom) / v0.width });
    const el = document.createElement('div'); el.className = 'gpage'; el.dataset.n = i;
    el.style.width = vp.width + 'px'; el.style.height = vp.height + 'px';
    body.appendChild(el); GD.pages.push({ n: i, page, vp, el, done: false });
  }
  if (GD.obs) GD.obs.disconnect();
  GD.obs = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) renderGuidePage(GD.pages[+e.target.dataset.n - 1]); }), { root: body, rootMargin: '900px 0px' });
  GD.pages.forEach((p) => GD.obs.observe(p.el));
  goGuide(keep);
}
async function renderGuidePage(p) {
  if (p.done) return; p.done = true;
  const dpr = Math.min(2, window.devicePixelRatio || 1), vpx = p.page.getViewport({ scale: p.vp.scale * dpr });
  const cv = document.createElement('canvas'); cv.width = Math.round(vpx.width); cv.height = Math.round(vpx.height);
  cv.style.width = p.vp.width + 'px'; cv.style.height = p.vp.height + 'px';
  p.el.appendChild(cv);
  await p.page.render({ canvasContext: cv.getContext('2d'), viewport: vpx }).promise;
  // clickable links: table of contents, cross-references, web addresses
  for (const a of await p.page.getAnnotations({ intent: 'display' })) {
    if (a.subtype !== 'Link' || !a.rect || (!a.dest && !a.url)) continue;
    const [x1, y1, x2, y2] = p.vp.convertToViewportRectangle(a.rect);
    const l = document.createElement('a'); l.className = 'glink'; l.href = '#';
    Object.assign(l.style, { left: Math.min(x1, x2) + 'px', top: Math.min(y1, y2) + 'px', width: Math.abs(x2 - x1) + 'px', height: Math.abs(y2 - y1) + 'px' });
    l.onclick = async (e) => {
      e.preventDefault();
      if (a.url) return api('open-url', { url: a.url });
      let d = a.dest; if (typeof d === 'string') d = await GD.doc.getDestination(d);
      if (!d) return;
      goGuide((typeof d[0] === 'object' ? await GD.doc.getPageIndex(d[0]) : d[0]) + 1);
    };
    p.el.appendChild(l);
  }
}
function goGuide(n) {
  const body = $('guideBody'), p = GD.pages[Math.max(1, Math.min(GD.pages.length, n | 0)) - 1];
  if (!p) return;
  body.scrollTop += p.el.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
  GD.cur = p.n; $('guidePage').value = p.n;
}
let guideScrollT = 0;
$('guideBody').addEventListener('scroll', () => {
  if (guideScrollT) return;
  guideScrollT = requestAnimationFrame(() => {
    guideScrollT = 0;
    const top = $('guideBody').getBoundingClientRect().top + $('guideBody').clientHeight / 3;
    let cur = 1; for (const p of GD.pages) { if (p.el.getBoundingClientRect().top <= top) cur = p.n; else break; }
    GD.cur = cur; if (document.activeElement !== $('guidePage')) $('guidePage').value = cur;
  });
});
$('guidePage').onkeydown = (e) => { if (e.key === 'Enter') goGuide(+e.target.value); };
$('guideContents').onclick = () => goGuide(2);
$('guideClose').onclick = closeGuide;
$('guideExt').onclick = () => api('guide-external', {}).catch((e) => toast(e.message, 5000));
const zoomGuide = (d) => { GD.zoom = Math.max(0.6, Math.min(2.2, GD.zoom + d)); if (GD.doc) buildGuide(); };
$('guideIn').onclick = () => zoomGuide(0.15); $('guideOut').onclick = () => zoomGuide(-0.15);
async function guideTexts() {
  if (GD.texts) return GD.texts;
  const t = [];
  for (let i = 1; i <= GD.doc.numPages; i++) t.push((await (await GD.doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ').toLowerCase());
  return (GD.texts = t);
}
$('guideFind').onkeydown = async (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') return closeGuide();
  if (e.key !== 'Enter' || !GD.doc) return;
  const q = e.target.value.trim().toLowerCase(); if (!q) return;
  const T = await guideTexts(), n = T.length, start = q === GD.q ? GD.found + 1 : GD.cur - 1;
  GD.q = q;
  for (let k = 0; k < n; k++) { const i = (start + k) % n; if (T[i].includes(q)) { GD.found = i; goGuide(i + 1); $('guideStatus').textContent = 'Page ' + (i + 1); return; } }
  $('guideStatus').textContent = 'Not found';
};
window.addEventListener('keydown', (e) => {
  const open = !$('guide').classList.contains('hidden');
  if (e.key === 'F1') { e.preventDefault(); e.stopPropagation(); open ? closeGuide() : openGuide(); }
  else if (e.key === 'Escape' && open && $('modal').classList.contains('hidden')) { e.stopPropagation(); closeGuide(); }
}, true);
let guideResizeT = 0;
window.addEventListener('resize', () => { clearTimeout(guideResizeT); guideResizeT = setTimeout(() => { if (GD.doc && !$('guide').classList.contains('hidden')) buildGuide(); }, 300); });
S.engine = state.settings.engine || 'pdflatex'; S.autoCompile = state.settings.autoCompile; S.claudeAutoCompile = state.settings.claudeAutoCompile; S.liveCompile = !!state.settings.liveCompile; S.model = state.settings.model || ''; S.provider = state.settings.provider === 'codex' ? 'codex' : 'claude'; S.codexModel = state.settings.codexModel || ''; S.codexEffort = state.settings.codexEffort || ''; S.claudeEffort = state.settings.claudeEffort || '';
S.format = state.settings.format || 'pdf';
const CLAUDE_MODELS = [
  { v: '', name: 'Default', desc: 'The model set in your Claude Code' },
  { v: 'fable', name: 'Fable', desc: '' }, { v: 'opus', name: 'Opus', desc: '' },
  { v: 'sonnet', name: 'Sonnet', desc: '' }, { v: 'haiku', name: 'Haiku', desc: '' },
];
const CLAUDE_EFFORTS = [
  { v: '', name: 'Default', desc: '' }, { v: 'low', name: 'Low', desc: 'Fastest' }, { v: 'medium', name: 'Medium', desc: '' },
  { v: 'high', name: 'High', desc: '' }, { v: 'xhigh', name: 'Extra high', desc: '' }, { v: 'max', name: 'Max', desc: 'Slowest, for hard problems (not every model supports it)' },
];
const capE = (x) => (x === 'xhigh' ? 'Extra high' : x.charAt(0).toUpperCase() + x.slice(1));
const aiName = () => (S.provider === 'codex' ? 'Codex' : 'Claude');
// the models and effort levels the active assistant offers (Claude: fixed list; Codex: read from your Codex account)
function aiOptions() {
  if (S.provider === 'codex') {
    const cx = S.codex, list = cx ? cx.models : [];
    const dm = cx && list.find((m) => m.slug === cx.defaultModel);
    const models = [{ v: '', name: 'Default' + (cx && cx.defaultModel ? ' (' + (dm ? dm.name : cx.defaultModel) + ')' : ''), desc: 'The model in your Codex settings' },
      ...list.map((m) => ({ v: m.slug, name: m.name, desc: m.description || '' }))];
    if (S.codexModel && !list.some((m) => m.slug === S.codexModel)) models.push({ v: S.codexModel, name: S.codexModel, desc: '' });
    const cur = list.find((m) => m.slug === (S.codexModel || (cx && cx.defaultModel)));
    const levels = cur ? cur.efforts : [];
    if (S.codexEffort && levels.length && !levels.some((l) => l.effort === S.codexEffort)) S.codexEffort = '';
    const defE = (cx && cx.defaultEffort) || (cur && cur.defaultEffort) || '';
    const efforts = [{ v: '', name: 'Default' + (defE ? ' (' + capE(defE) + ')' : ''), desc: '' }, ...levels.map((l) => ({ v: l.effort, name: capE(l.effort), desc: l.description || '' }))];
    return { models, model: S.codexModel, efforts, effort: S.codexEffort };
  }
  const models = CLAUDE_MODELS.slice();
  if (S.model && !models.some((m) => m.v === S.model)) models.push({ v: S.model, name: S.model, desc: '' });
  return { models, model: S.model, efforts: CLAUDE_EFFORTS, effort: S.claudeEffort };
}
function syncAI() {
  $('aiSel').value = S.provider; document.body.classList.add('has-effort'); document.body.classList.toggle('ai-codex', S.provider === 'codex');
  const o = aiOptions();
  const mn = (o.models.find((m) => m.v === o.model) || { name: o.model || 'Default' }).name.replace(/ \(.*\)$/, '');
  const en = o.effort ? (o.efforts.find((e) => e.v === o.effort) || { name: capE(o.effort) }).name : '';
  $('modelChip').textContent = (o.model || o.effort) ? mn + (en ? ' · ' + en : '') : 'Model';
  $('modelChip').title = `${aiName()} model: ${mn}${en ? ', effort: ' + en : ''}. Type /model in the message box, or click here, to change the model and effort.`;
  $('modeSel').title = `Edit: ${aiName()} may change your files. Ask: answers only.`;
  $('prompt').placeholder = (S.provider === 'codex' ? 'Ask Codex anything' : 'Ask anything') + ', or type /';
  $('btnAttach').title = `Attach files or images for ${aiName()} (you can also drag them here or paste a screenshot)`;
  $('btnAskFix').textContent = '✦ Fix with ' + aiName();
  if (!S.chat) $('chatTitle').textContent = aiName();
  $('btnDockSide').title = document.body.classList.contains('claude-side') ? `Move ${aiName()} below the editor` : `Move ${aiName()} to its own column (beside the editor)`;
  { const l = $('claudeAutoCompile'); if (l && l.parentNode && l.nextSibling) l.nextSibling.textContent = ` Compile after ${aiName()} edits`; }
  { const n = document.querySelector('#chatList .empty-note'); if (n) n.textContent = n.textContent.replace(/Ask (Claude|Codex)/, 'Ask ' + aiName()); }
  if (S.root !== undefined) updateSysHint();
  const emp = document.querySelector('#chat .chat-empty'); if (emp) emp.innerHTML = emp.innerHTML.replace(/Ask (Claude|Codex) to write/, 'Ask ' + aiName() + ' to write');
  if (S.provider === 'codex' && !S.codex && state.codex) loadCodexModels();
}
async function loadCodexModels() {
  if (S.codexLoading) return; S.codexLoading = true;
  try { S.codex = await api('codex-models'); } catch (e) { toast(e.message, 5000); }
  S.codexLoading = false; syncAI();
}
function updateSysHint() {
  const e = state.engines; const missing = [];
  if (!e.pdflatex && !e.xelatex) missing.push('TeX');
  if (S.provider === 'codex' ? !state.codex : !state.claude) missing.push(S.provider === 'codex' ? 'Codex CLI' : 'Claude Code');
  $('sysHint').textContent = missing.length ? '⚠ Not found: ' + missing.join(', ') : '';
}
syncAI();
const FMT_LABEL = { pdf: 'PDF', docx: 'DOCX', both: 'PDF+DOCX', html: 'HTML' };
function updateFmtTag() {
  const tgt = S.root && typeof compileTarget === 'function' ? compileTarget() : null;
  const eff = S.format === 'html' && tgt && !isDocFile(tgt) ? 'pdf' : S.format;   // LaTeX has no HTML output: it makes a PDF
  $('fmtTag').textContent = FMT_LABEL[eff];
  $('fmtTag').classList.toggle('docx', eff !== 'pdf');
  $('btnCompile').title = `Compile to ${{ pdf: 'PDF', docx: 'Word (.docx)', both: 'PDF and Word (.docx)', html: 'HTML (Markdown/Quarto/R Markdown; LaTeX makes a PDF)' }[S.format]} (Ctrl+Enter). Change it with the ⌄ menu.`;
}
updateFmtTag();
// ---- /model and /effort: pick the model and the reasoning effort of the active assistant (like the slash commands in a terminal)
async function pickModel(anchor) {
  if (S.provider === 'codex' && !S.codex && state.codex) await loadCodexModels();
  const o = aiOptions();
  const items = [{ label: `${aiName()} model` }, ...o.models.map((m) => [m.name, () => setModel(m.v, true), { checked: m.v === o.model, sub: m.desc && m.desc.length < 60 ? m.desc : '' }]),
    '-', ['Other…', async () => {
      const v = ((await ask(`${aiName()} model name (for example the one shown by \`${S.provider === 'codex' ? 'codex' : 'claude'}\` in a terminal):`, o.model)) || '').trim();
      if (v) setModel(v, true);
    }]];
  popMenu(anchor || $('modelChip'), items, { above: true });
}
async function pickEffort(anchor) {
  if (S.provider === 'codex' && !S.codex && state.codex) await loadCodexModels();
  const o = aiOptions();
  if (o.efforts.length < 2) return toast('This model has no effort levels to choose from.', 3500);
  popMenu(anchor || $('modelChip'), [{ label: `${aiName()} effort: how long it thinks before answering` }, ...o.efforts.map((e) => [e.name, () => setEffort(e.v), { checked: e.v === o.effort, sub: e.desc && e.desc.length < 60 ? e.desc : '' }])], { above: true });
}
function setModel(v, thenEffort) {
  if (S.provider === 'codex') { S.codexModel = v; api('settings', { codexModel: v }); } else { S.model = v; api('settings', { model: v }); }
  syncAI();
  if (thenEffort) setTimeout(() => pickEffort(), 0);   // like /model in Claude Code: model first, then effort
}
function setEffort(v) {
  if (S.provider === 'codex') { S.codexEffort = v; api('settings', { codexEffort: v }); } else { S.claudeEffort = v; api('settings', { claudeEffort: v }); }
  syncAI();
}
$('modelChip').dataset.menuAnchor = '1';
$('modelChip').onclick = () => { if (!document.querySelector('.menu.dyn')) pickModel(); else closeMenus(); };
const SLASH = [['/model', 'Choose the model and effort'], ['/effort', 'Choose how long it thinks'], ['/usage', 'Tokens used, context and plan limits']];
// returns true when the text was a slash command (and was handled)
function runSlash(text) {
  const m = text.match(/^\/(\w+)\s*(.*)$/);
  if (!m) return false;
  const cmd = m[1].toLowerCase(), arg = m[2].trim();
  if (cmd === 'model') { arg ? setModel(arg === 'default' ? '' : arg) : setTimeout(() => pickModel($('prompt')), 0); if (arg) toast(`${aiName()} model: ${arg}`, 2500); return true; }
  if (cmd === 'effort') {
    if (arg) {
      const v = arg.toLowerCase().replace(/\s+/g, ''); const hit = aiOptions().efforts.find((e) => e.v === (v === 'default' ? '' : v) || e.name.toLowerCase().replace(/\s+/g, '') === v);
      if (hit) { setEffort(hit.v); toast(`${aiName()} effort: ${hit.name}`, 2500); } else toast('Effort levels: ' + aiOptions().efforts.map((e) => e.name).join(', '), 4500);
    } else setTimeout(() => pickEffort($('prompt')), 0);
    return true;
  }
  if (['usage', 'cost', 'context', 'tokens'].includes(cmd)) { setTimeout(showUsage, 0); return true; }
  toast('Unknown command. Available: ' + SLASH.map((c) => c[0]).join(', '), 3500);
  return true;
}
$('aiSel').onchange = (e) => {
  S.provider = e.target.value; api('settings', { provider: S.provider }); syncAI();
  if (S.provider === 'codex' && !state.codex) toast('The Codex CLI was not found. Install it with: npm install -g @openai/codex, then run codex once to sign in.', 9000);
  else if (S.provider === 'claude' && !state.claude) toast('Claude Code was not found. See the guide for how to install it.', 7000);
};
$('modeSel').onchange = (e) => { S.mode = e.target.value; };
// Keeps the local server alive while this window is open. After sleep / hibernate the connection may have dropped: reconnect
// (also when the network comes back or the window is shown again) and say so in a small banner while it is down.
const conn = { es: null, down: false, since: 0, timer: 0 };
function connBanner(text) {
  let b = $('connBanner');
  if (!text) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'connBanner'; b.className = 'conn-banner'; document.body.appendChild(b); }
  b.textContent = text;
}
function openAlive() {
  if (conn.es) conn.es.close();
  const es = conn.es = new EventSource('/api/alive?token=' + TOKEN);
  es.onopen = () => { if (conn.down) { conn.down = false; clearTimeout(conn.timer); connBanner(''); toast('Connected again.', 2000); } };
  es.onerror = () => { if (!conn.down) { conn.down = true; conn.since = Date.now(); } checkConn(); };
}
async function checkConn() {
  clearTimeout(conn.timer);
  let ok = false;
  try { ok = (await fetch('/api/ping', { headers: { 'X-Token': TOKEN }, cache: 'no-store' })).ok; } catch {}
  if (ok) {
    if (!conn.es || conn.es.readyState === 2) openAlive();
    if (conn.down) { conn.down = false; connBanner(''); }
    return;
  }
  conn.down = true; conn.since = conn.since || Date.now();
  connBanner(Date.now() - conn.since > 30000
    ? 'Folio’s background service is not responding. If this does not clear in a moment, close this window and open Folio again.'
    : 'Reconnecting to Folio…');
  conn.timer = setTimeout(checkConn, 2000);
}
openAlive();
window.addEventListener('online', checkConn);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkConn(); });
window.addEventListener('focus', () => { if (conn.down || !conn.es || conn.es.readyState === 2) checkConn(); });
{
  const e = state.engines; const missing = [];
  if (!e.pdflatex && !e.xelatex) missing.push('TeX');
  updateSysHint();
}

// ---- start page: list of all projects (like Overleaf's "Your Projects")
const D = { projects: [], dir: '', filter: 'all', sort: store.get('dashSort', { key: 'modified', dir: -1 }), view: store.get('dashView', 'list') };
function renderWelcome() {
  renderSys();
  loadProjects();
}
function renderSys() {
  const e = state.engines;
  const item = (name, ok) => `<span class="${ok ? 'ok' : 'no'}">${ok ? '✓' : '✕'} ${name}</span>`;
  const tools = [['pdfLaTeX', e.pdflatex], ['XeLaTeX', e.xelatex], ['LuaLaTeX', e.lualatex], ['BibTeX', e.bibtex], ['Biber', e.biber], ['SyncTeX', e.synctex], ['Pandoc (Word)', e.pandoc], ['Quarto', e.quarto], ['R', e.r], ['RStudio', e.rstudio], ['Claude Code', state.claude], ['Codex', state.codex]];
  // one summary line (click for the full list), so the sidebar stays calm; missing tools are always named
  const missing = tools.filter((t) => !t[1]).map((t) => t[0]);
  const open = store.get('sysOpen', false);
  $('sysinfo').innerHTML = `<button class="sys-sum ${missing.length ? 'no' : 'ok'}" title="Programs Folio uses on this PC (click to ${open ? 'hide' : 'show'} the list)">`
    + (missing.length ? `✕ Not found: ${esc(missing.join(', '))}` : `✓ All ${tools.length} programs found`) + ` <span class="caret">${open ? '▴' : '▾'}</span></button>`
    + (open ? `<div class="sys-list">${tools.map((t) => item(t[0], t[1])).join('')}</div>` : '');
  $('sysinfo').querySelector('.sys-sum').onclick = () => { store.set('sysOpen', !open); renderSys(); };
}
async function loadProjects() {
  if (!D.projects.length) $('projList').innerHTML = '<div class="proj-empty"><span class="spin"></span></div>';
  try { const r = await api('projects', {}); D.projects = r.projects; D.dir = r.projectsDir; }
  catch (e) { toast('Could not list projects: ' + e.message); }
  $('dashDir').textContent = D.dir;
  renderProjects();
  loadDrive();
}
// Google Drive for desktop: projects saved in "My Drive" sync to every computer signed in to the same account
const G = {};
async function loadDrive() {
  try { Object.assign(G, await api('gdrive', {})); } catch { return; }
  const st = $('gdStatus'), btn = $('gdAction');
  btn.classList.remove('hidden'); btn.disabled = false;
  if (G.myDrive && G.inDrive) {
    st.innerHTML = `<span class="ok">✓ Syncing.</span> New projects are saved in <b>${esc(G.myDrive)}</b>`;
    btn.classList.add('hidden');
  } else if (G.myDrive) {
    st.innerHTML = `<span class="ok">✓ Connected</span> (${esc(G.myDrive)}). New projects are saved on this PC only.`;
    btn.textContent = 'Save new projects in Google Drive';
    btn.onclick = async () => {
      try { const r = await api('gdrive-use', {}); toast('New projects will be saved in ' + r.path, 4000); loadProjects(); } catch (e) { toast(e.message, 5000); }
    };
  } else if (G.installed) {
    st.textContent = G.running ? 'Google Drive is starting or not signed in. Open it from the taskbar and sign in.' : 'Google Drive for desktop is installed but not running.';
    btn.textContent = G.running ? 'Check again' : 'Start Google Drive';
    btn.onclick = async () => {
      btn.disabled = true; btn.textContent = 'Starting…';
      try { const r = await api('gdrive-start', {}); if (!r.myDrive) toast('Sign in to Google Drive (taskbar icon), then click "Check again".', 6000); } catch (e) { toast(e.message, 5000); }
      loadDrive();
    };
  } else {
    st.textContent = 'Install Google Drive for desktop to keep your projects in sync on all your computers.';
    btn.textContent = 'Get Google Drive';
    btn.onclick = () => api('open-url', { url: 'https://www.google.com/drive/download/' });
  }
}
function showDashboard() {
  $('welcome').classList.remove('hidden');
  $('dashBack').classList.toggle('hidden', !S.root);
  $('dashSearch').value = '';
  loadProjects();
}
function hideDashboard() { if (S.root) $('welcome').classList.add('hidden'); }
function ago(ms) {
  if (!ms) return '';
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  const steps = [[60, 'min'], [3600, 'h'], [86400, 'd'], [86400 * 30.4, 'mo'], [86400 * 365, 'y']];
  let out = '';
  for (const [n, u] of steps) if (s >= n) out = Math.floor(s / n) + (u === 'min' ? ' min' : u) + ' ago';
  return out;
}
function renderProjects() {
  const q = $('dashSearch').value.trim().toLowerCase();
  let list = D.projects.filter((p) => !q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q));
  if (D.filter === 'recent') list = list.filter((p) => p.opened).sort((a, b) => b.opened - a.opened).slice(0, 15);
  else {
    const { key, dir } = D.sort;
    list.sort((a, b) => dir * (key === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.modified - b.modified));
  }
  $('dashTitle').textContent = D.filter === 'recent' ? 'Recently opened' : 'All projects';
  document.querySelectorAll('.dash-nav button').forEach((b) => b.classList.toggle('active', b.dataset.filter === D.filter));
  $('projCols').querySelectorAll('button').forEach((b) => {
    const on = D.filter === 'all' && b.dataset.sort === D.sort.key;
    b.classList.toggle('on', on); b.querySelector('span').textContent = on ? (D.sort.dir > 0 ? '↑' : '↓') : '';
  });
  $('projCols').classList.toggle('hidden', D.view === 'grid');
  $('viewList').classList.toggle('on', D.view === 'list'); $('viewGrid').classList.toggle('on', D.view === 'grid');
  const box = $('projList'); box.className = 'proj-list ' + D.view; box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = q ? '<div class="proj-empty">No projects match your search.</div>'
      : '<div class="proj-empty"><b>No projects yet</b><br>Click <b>New</b> to start a blank project, or <b>Import</b> to open an existing .tex file or folder.</div>';
    return;
  }
  for (const p of list) {
    const row = document.createElement('div'); row.className = 'proj'; row.title = p.path; row.tabIndex = 0;
    row.innerHTML = `<div class="thumb"><span>TeX</span></div>
      <div class="pmeta"><div class="pname">${esc(p.name)}${p.cloud ? ' <span class="cloud" title="Saved in Google Drive">☁ Drive</span>' : ''}</div><div class="ppath">${esc(p.path)}</div></div>
      <div class="pdate" title="${p.modified ? new Date(p.modified).toLocaleString() : ''}">${ago(D.filter === 'recent' ? p.opened : p.modified)}</div>
      <button class="icon-btn pmore" title="More" data-menu-anchor="1"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg></button>`;
    row.onclick = (e) => { if (!e.target.closest('.pmore')) openPath(p.main ? p.path + '\\' + p.main.replace(/\//g, '\\') : p.path); };
    row.onkeydown = (e) => { if (e.key === 'Enter') row.click(); };
    row.querySelector('.pmore').onclick = (e) => {
      e.stopPropagation();
      popMenu(e.currentTarget, [
        ['Open', () => row.click()],
        ['Show in folder', () => api('reveal', { root: p.path, path: '.' })],
        ['Copy folder path', () => navigator.clipboard.writeText(p.path).then(() => toast('Path copied'))],
        ...(!p.cloud && G.myDrive ? [['Copy to Google Drive', async () => {
          toast('Copying to Google Drive…', 20000);
          try { const r = await api('copy-project', { path: p.path, to: 'gdrive' }); toast('Copied to ' + r.path + '. The original stays where it was.', 6000); loadProjects(); }
          catch (e) { toast(e.message, 5000); }
        }]] : []),
        '-',
        ['Rename…', () => renameProject(p)],
        ['Export as .zip to Downloads', () => zipProjectOf(p)],
        ['Export as .zip to…', async () => { const d = await browse('folder', 'Save the project .zip to…', 'Save here'); if (d) zipProjectOf(p, d); }],
        '-',
        ['Delete project…', () => deleteProject(p)],
        ['Remove from this list', async () => { await api('forget-project', { path: p.path }); D.projects = D.projects.filter((x) => x !== p); renderProjects(); toast('Removed from the list. The files are not deleted.'); }],
      ], { alignRight: true });
    };
    box.appendChild(row);
    if (p.pdf) queueThumb(p, row.querySelector('.thumb'));
  }
}
// rename / export / delete a project from the start page
async function renameProject(p) {
  const nm = (await ask('Rename project (this renames its folder):', p.name) || '').trim();
  if (!nm || nm === p.name) return;
  const isOpen = S.root && samePath(S.root, p.path);
  try { if (isOpen) await saveAll(); const r = await api('rename-project', { path: p.path, name: nm });
    // keep the saved chats and thumbnail with the renamed project
    for (const k of ['chats:', 'thumb:']) { const v = store.get(k + p.path.toLowerCase(), null); if (v != null) { store.set(k + r.path.toLowerCase(), v); try { localStorage.removeItem(k + p.path.toLowerCase()); } catch {} } }
    if (isOpen) { S.root = null; await openPath(r.path); showDashboard(); } else loadProjects();
    toast('Renamed to ' + nm, 3000);
  } catch (e) { toast(e.message, 7000); }
}
async function zipProjectOf(p, to) {
  toast('Creating the zip file…', 20000);
  try {
    const r = await api('export-zip', { root: p.path, to });
    toast(`Saved ${r.path.split(/[\\/]/).pop()} (${r.files} files) to ${to ? 'the chosen folder' : 'Downloads'}`, 8000, { label: 'Show in folder', fn: () => api('reveal-file', { path: r.path }) });
  } catch (e) { toast(e.message, 6000); }
}
async function deleteProject(p) {
  if (!await ask(`Delete the project “${p.name}”?\n\nThe whole folder and everything in it (${p.path}) is moved to the Recycle Bin, so you can bring it back from there.`, '', { input: false })) return;
  const isOpen = S.root && samePath(S.root, p.path);
  try {
    await api('delete-project', { path: p.path });
    if (isOpen) { closeAllTabs(); S.root = null; S.main = null; S.tree = []; $('dashBack').classList.add('hidden'); document.title = 'Folio'; }
    D.projects = D.projects.filter((x) => x !== p); renderProjects();
    toast(`Moved “${p.name}” to the Recycle Bin`, 5000);
  } catch (e) { toast(e.message, 7000); }
}
// first-page thumbnails, rendered with pdf.js and cached in localStorage until the PDF changes
const thumbQ = []; let thumbBusy = false;
// 440 px wide: sharp on 125-200 % Windows scaling (220 px thumbnails looked blurry); older cached ones are re-made once
const THUMB_W = 440;
function queueThumb(p, el) {
  const key = 'thumb:' + p.path.toLowerCase(); const c = store.get(key, null);
  if (c && c.m === p.pdfMtime && c.w === THUMB_W) { el.innerHTML = `<img src="${c.d}" alt="">`; return; }
  thumbQ.push({ p, el, key }); runThumbs();
}
async function runThumbs() {
  if (thumbBusy) return; thumbBusy = true;
  while (thumbQ.length) {
    const { p, el, key } = thumbQ.shift();
    if (!el.isConnected) continue;
    try {
      const r = await fetch(`/api/pdf?root=${encodeURIComponent(p.path)}&path=${encodeURIComponent(p.pdf)}`, { headers: { 'X-Token': TOKEN } });
      if (!r.ok) continue;
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await r.arrayBuffer()), isEvalSupported: false }).promise;
      const page = await doc.getPage(1);
      const vp0 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: THUMB_W / vp0.width });
      const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      const d = cv.toDataURL('image/jpeg', 0.8);
      doc.destroy();
      store.set(key, { m: p.pdfMtime, d, w: THUMB_W });
      el.innerHTML = `<img src="${d}" alt="">`;
    } catch {}
  }
  thumbBusy = false;
}
$('dashSearch').oninput = renderProjects;
document.querySelectorAll('.dash-nav button').forEach((b) => b.onclick = () => { D.filter = b.dataset.filter; renderProjects(); });
$('projCols').querySelectorAll('button').forEach((b) => b.onclick = () => {
  const k = b.dataset.sort;
  D.sort = D.sort.key === k ? { key: k, dir: -D.sort.dir } : { key: k, dir: k === 'name' ? 1 : -1 };
  store.set('dashSort', D.sort); D.filter = 'all'; renderProjects();
});
$('viewList').onclick = () => { D.view = 'list'; store.set('dashView', 'list'); renderProjects(); };
$('viewGrid').onclick = () => { D.view = 'grid'; store.set('dashView', 'grid'); renderProjects(); };
$('dashBack').onclick = hideDashboard;
$('btnHome').onclick = showDashboard;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('welcome').classList.contains('hidden') && !document.querySelector('.menu.dyn')
    && $('modal').classList.contains('hidden') && $('browser').classList.contains('hidden')) hideDashboard();
});
$('dashDir').onclick = async (e) => {
  e.preventDefault();
  const p = await browse('folder', 'Choose where new projects are saved', 'Use this folder');
  if (!p) return;
  try { D.dir = (await api('projects-dir', { path: p })).path; loadProjects(); toast('New projects will be saved in ' + D.dir, 4000); } catch (er) { toast(er.message); }
};
const NEW_ITEMS = () => [
  ['Blank project', () => createProject('blank')],
  ['Article (with example sections)', () => createProject('article')],
  ['Research paper (abstract, JEL, bibliography)', () => createProject('paper')],
  ['Presentation (Beamer slides)', () => createProject('beamer')],
  { label: 'Journal & academic' },
  ['Elsevier journal article (elsarticle)', () => createProject('elsevier')],
  ['Economics working paper (AER style, JEL)', () => createProject('econwp')],
  ['Thesis / dissertation (chapters)', () => createProject('thesis')],
  ['Response to referees', () => createProject('referee')],
  ['Cover letter to the editor', () => createProject('letter')],
  { label: 'Markdown, Quarto, R' },
  ['Quarto document (R code, figures, citations)', () => createProject('quarto')],
  ['R Markdown document (.Rmd)', () => createProject('rmarkdown')],
  ['Markdown document (.md)', () => createProject('markdown')],
  '-',
  ['New project in a folder I choose…', newProject],
];
async function createProject(template) {
  const name = await ask(`Project name\n(it will be saved in ${D.dir || 'Documents\\Folio Projects'})`, 'Untitled project');
  if (!name || !name.trim()) return;
  try { const r = await api('create-project', { name: name.trim(), template }); await openPath(r.path); }
  catch (e) { toast(e.message, 5000); }
}
renderWelcome();

async function openPath(p) {
  if (!p) return;
  await confirmDiscard();
  try {
    const r = await api('open', { path: p });
    closeAllTabs();
    S.root = r.root; S.main = r.main; S.tree = r.tree; S.lastCompile = null; S.pdfRel = null;
    S.format = r.format || state.settings.format || 'pdf'; state.settings.format = S.format; updateFmtTag();
    indexCache.at = 0;
    state.settings.recent = [r.root, ...state.settings.recent.filter((x) => !samePath(x, r.root))];
    const name = r.root.split(/[\\/]/).pop();
    document.title = name + ' — Folio';
    $('welcome').classList.add('hidden');
    $('projName').textContent = name; $('projectBtn').title = r.root; $('mbTitle').textContent = name;
    renderTree(); renderProblems(); setCompileState('idle'); clearPdf(); showHtml(null); loadChats(r.sessionId); updateRBtn();
    WC.cache.clear(); scheduleWords(300); if (sbTab === 'history') renderHistory(); $('searchResults').innerHTML = '';
    await initPdfTabs();
    if (r.file) await openTab(r.file);
    showDocx(null);
    if (S.main) {
      const pdf = S.main.replace(/\.(tex|qmd|rmd|md|markdown)$/i, '.pdf'), docx = S.main.replace(/\.(tex|qmd|rmd|md|markdown)$/i, '.docx');
      const st = await api('stat', { root: S.root, paths: [pdf, docx] });
      if (st.mtimes[pdf]) loadPdf(pdf);
      if (st.mtimes[docx] && S.format !== 'pdf') showDocx(docx, st.mtimes[docx]);
    }
    S.extra = r.extraDirs || []; updateRefsChip();
    if (r.suggestDirs && r.suggestDirs.length) offerExtraDirs(r.suggestDirs);
  } catch (e) { toast(e.message, 5000); }
}
// ---- reference folders: other folders (Literature, Data, Results…) the assistant may read while you write in this one
const baseName = (p) => p.split(/[\\/]/).filter(Boolean).pop();
function updateRefsChip() {
  const n = (S.extra || []).length, b = $('btnRefs');
  if (!b) return;
  b.textContent = '📁 Reference folders' + (n ? ` · ${n}` : ''); b.classList.toggle('on', n > 0);
  if (window.fitQuick) window.fitQuick();
}
async function saveExtra(dirs) {
  try { const r = await api('set-extra-dirs', { root: S.root, dirs }); S.extra = r.extraDirs; updateRefsChip(); return true; } catch (e) { toast(e.message, 5000); return false; }
}
async function offerExtraDirs(dirs) {
  const names = dirs.map(baseName).join(', ');
  const yes = await ask(`The assistant can also read the other folders next to this one:

${names}

Include them? You keep writing in this folder; those folders are only read (papers, data, results, figures). OK = include them, Cancel = not now.

You can change this any time: the “📁 Reference folders” button under the editor.`, '', { input: false });
  if (S.root && await saveExtra(yes ? dirs : [])) toast(yes ? `The assistant can now read ${dirs.length} more folder${dirs.length > 1 ? 's' : ''}` : 'Not included. You can add folders any time with the “Reference folders” button under the editor.', 4500);
}
function refFoldersMenu(anchor = $('btnRefs'), above = true) {
  if (!S.root) return toast('Open a project first');
  const cur = S.extra || [];
  const items = [{ label: 'Folders the assistant can also read' }];
  if (!cur.length) items.push({ label: 'None yet. Only this project folder is used.' });
  for (const d of cur) items.push(['Remove  ×  ' + baseName(d), () => saveExtra(cur.filter((x) => x !== d)).then((ok) => ok && toast('Removed ' + baseName(d), 2500)), { sub: d }]);
  items.push('-', ['Add a folder…', async () => {
    const d = await browse('folder', 'Add a folder the assistant may read (papers, data, results…)', 'Add this folder');
    if (d && await saveExtra([...cur, d])) toast('Added ' + baseName(d) + '. It is read-only for the assistant.', 4000);
  }]);
  const parent = S.root.replace(/[\\/][^\\/]+[\\/]?$/, '');
  items.push(['Add the folder above this one…', async () => {
    if (await ask(`Add ${parent} (the folder that contains this project, with all its sub-folders) as a reference folder?`, '', { input: false }) && await saveExtra([...cur, parent])) toast('Added ' + baseName(parent), 3500);
  }]);
  popMenu(anchor, items, { above });
}
$('btnRefs').dataset.menuAnchor = '1';
$('btnRefs').onclick = () => refFoldersMenu();

// ---- in-app file browser (mode: 'file' | 'folder' | 'new')
function browse(mode, title, okLabel, exts) {
  return new Promise(async (resolve) => {
    const B = { mode, dir: null, sel: null, data: null };
    const joinP = (d, n) => d + (/[\\/]$/.test(d) ? '' : '\\') + n;
    const titles = { file: 'Open a .tex file', folder: 'Open a project folder', new: 'New project: choose or create a folder' };
    $('brTitle').textContent = title || titles[mode];
    $('brOk').textContent = okLabel || (mode === 'file' ? 'Open' : mode === 'folder' ? 'Open this folder' : 'Create project here');
    $('brFilter').value = '';
    $('browser').classList.remove('hidden');
    const done = (v) => {
      $('browser').classList.add('hidden'); document.removeEventListener('keydown', onKey, true);
      if (B.dir) store.set('browseDir', B.dir);
      resolve(v);
    };
    const hint = () => {
      const name = B.dir ? B.dir.split(/[\\/]/).filter(Boolean).pop() : '';
      $('brHint').textContent = mode === 'file' ? (B.sel ? B.sel : 'Select a .tex file (double-click opens it)')
        : mode === 'folder' ? `Opens “${name}”` : `main.tex will be created in “${name}” (if it has none)`;
      $('brOk').disabled = mode === 'file' ? !B.sel : !B.dir;
    };
    const render = () => {
      const list = $('brList'); list.innerHTML = '';
      const q = $('brFilter').value.trim().toLowerCase();
      const dirs = B.data.dirs.filter((d) => !q || d.name.toLowerCase().includes(q));
      const files = B.data.files.filter((f) => !q || f.name.toLowerCase().includes(q));
      for (const d of dirs) {
        const el = document.createElement('div'); el.className = 'br-item';
        el.innerHTML = `<span class="bi">📁</span><span class="bn">${esc(d.name)}</span>`;
        el.onclick = () => load(joinP(B.dir, d.name));
        list.appendChild(el);
      }
      for (const f of files) {
        const el = document.createElement('div'); el.className = 'br-item' + (B.sel === f.name ? ' sel' : '');
        el.innerHTML = `<span class="bi">📄</span><span class="bn">${esc(f.name)}</span><span class="bd">${f.mtime ? new Date(f.mtime).toLocaleDateString() : ''}</span>`;
        if (mode === 'file') {
          el.onclick = () => { B.sel = f.name; render(); hint(); };
          el.ondblclick = () => done(joinP(B.dir, f.name));
        } else el.style.opacity = '.6';
        list.appendChild(el);
      }
      if (!dirs.length && !files.length) list.innerHTML = `<div class="br-empty">${q ? 'Nothing matches.' : mode === 'file' ? (exts ? `No folders or .${exts} files here.` : 'No folders or documents here.') : 'This folder is empty.'}</div>`;
    };
    async function load(dir) {
      try {
        const d = await api('browse', { path: dir, exts });
        B.dir = d.path; B.data = d; B.sel = null; $('brFilter').value = '';
        // breadcrumbs
        const parts = d.path.split(/[\\/]/).filter(Boolean);
        const cr = $('brCrumbs'); cr.innerHTML = '';
        let acc = '';
        parts.forEach((p, i) => {
          acc = i === 0 ? p + '\\' : joinP(acc, p);
          const target = acc;
          if (i) cr.insertAdjacentHTML('beforeend', '<span class="sep">›</span>');
          const b = document.createElement('button'); b.textContent = p; b.onclick = () => load(target); cr.appendChild(b);
        });
        $('brUp').disabled = !d.parent;
        $('brSide').querySelectorAll('button').forEach((b) => b.classList.toggle('cur', samePath(b.dataset.path, d.path)));
        render(); hint();
        $('brList').scrollTop = 0;
      } catch (e) { toast('Cannot open that folder: ' + e.message); }
    }
    // side bar: places, recent projects, drives
    const pl = await api('places', {});
    const side = $('brSide'); side.innerHTML = '';
    const section = (title, items) => {
      if (!items.length) return;
      side.insertAdjacentHTML('beforeend', `<div class="sec">${title}</div>`);
      for (const it of items) { const b = document.createElement('button'); b.textContent = it.name; b.title = it.path; b.dataset.path = it.path; b.onclick = () => load(it.path); side.appendChild(b); }
    };
    section('Places', pl.places); section('Recent projects', pl.recent.slice(0, 6)); section('Drives', pl.drives);
    $('brUp').onclick = () => B.data && B.data.parent && load(B.data.parent);
    $('brFilter').oninput = render;
    $('brClose').onclick = $('brCancel').onclick = () => done(null);
    $('brOk').onclick = () => { if (mode === 'file') { if (B.sel) done(joinP(B.dir, B.sel)); } else if (B.dir) done(B.dir); };
    $('brNewFolder').onclick = async () => {
      const name = await ask('New folder name:', mode === 'new' ? 'My Document' : 'New folder');
      if (!name) return;
      try { const r = await api('mkdir', { path: B.dir, name }); await load(r.path); } catch (e) { toast(e.message); }
    };
    const onKey = (e) => {
      if (!$('modal').classList.contains('hidden')) return; // the "new folder" prompt is open
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      else if (e.key === 'Enter') { e.preventDefault(); $('brOk').click(); }
      else if (e.key === 'Backspace' && document.activeElement !== $('brFilter')) { e.preventDefault(); $('brUp').click(); }
    };
    document.addEventListener('keydown', onKey, true);
    const start = S.root || store.get('browseDir', null) || (pl.places[0] && pl.places[0].path);
    await load(start);
    if (!B.data && pl.places[0]) await load(pl.places[0].path);
  });
}
async function openFileDialog() { const p = await browse('file'); if (p) openPath(p); }
async function openFolderDialog() { const p = await browse('folder'); if (p) openPath(p); }
async function newProject() {
  const dir = await browse('new');
  if (!dir) return;
  try { const n = await api('new-project', { path: dir }); openPath(n.path); } catch (e) { toast(e.message); }
}
$('btnOpenFile').onclick = openFileDialog;
$('wNew').onclick = () => popMenu($('wNew'), NEW_ITEMS(), { alignRight: true });
$('wNewSide').onclick = () => popMenu($('wNewSide'), NEW_ITEMS());
$('wImport').onclick = () => popMenu($('wImport'), [['Open a .tex file…', openFileDialog, { k: 'Ctrl+O' }], ['Open a project folder…', openFolderDialog]], { alignRight: true });
$('projectBtn').dataset.menuAnchor = '1';
$('projectBtn').onclick = () => {
  const items = [['All projects', showDashboard], '-', ['New blank project…', () => createProject('blank')], ['Open .tex file…', openFileDialog, { k: 'Ctrl+O' }], ['Open folder…', openFolderDialog]];
  const rec = state.settings.recent.filter((r) => !samePath(r, S.root)).slice(0, 8);
  if (rec.length) { items.push('-', { label: 'Recent' }); for (const r of rec) items.push([r.split(/[\\/]/).pop(), () => openPath(r), { sub: r }]); }
  if (S.root) items.push('-', ['Show project folder', () => api('reveal', { root: S.root, path: S.main || '.' })], ['Reference folders…', () => setTimeout(() => refFoldersMenu($('projectBtn'), false), 0), { sub: 'Literature, data…' }]);
  items.push('-', ['User Guide', () => openGuide(), { k: 'F1' }], ['About Folio', () => setTimeout(showAbout, 0)]);
  popMenu($('projectBtn'), items);
};

// ------------------------------------------------------------------ sidebar
let sbTab = 'files';
document.querySelectorAll('.sb-tab').forEach((b) => b.onclick = () => setSbTab(b.dataset.sbtab));
function setSbTab(t) {
  sbTab = t;
  document.querySelectorAll('.sb-tab').forEach((b) => b.classList.toggle('active', b.dataset.sbtab === t));
  $('tree').classList.toggle('hidden', t !== 'files'); $('chatList').classList.toggle('hidden', t !== 'chats');
  $('historyList').classList.toggle('hidden', t !== 'history'); $('searchPane').classList.toggle('hidden', t !== 'search');
  $('btnSbSearch').classList.toggle('on', t === 'search');
  $('btnRefreshTree').classList.toggle('hidden', t !== 'files' && t !== 'history');
  $('btnSbAdd').classList.toggle('hidden', t !== 'files' && t !== 'chats');
  $('btnSbAdd').title = t === 'files' ? 'New file' : 'New chat';
  $('btnRefreshTree').title = t === 'history' ? 'Refresh history' : 'Refresh files';
  if (t === 'chats') renderChatList();
  if (t === 'history') renderHistory();
}
$('btnSbAdd').onclick = () => sbTab === 'files' ? newFile() : newChat();
$('btnRefreshTree').onclick = () => (sbTab === 'history' ? renderHistory() : refreshTree());
function setSidebar(show) {
  $('sidebar').classList.toggle('hidden', !show); $('sidebar').nextElementSibling.classList.toggle('hidden', !show);
  $('btnShowSidebar').classList.toggle('hidden', show); $('btnCollapseSidebar').classList.toggle('on', show); store.set('sidebarHidden', !show);
}
$('btnCollapseSidebar').onclick = () => setSidebar($('sidebar').classList.contains('hidden'));
$('btnShowSidebar').onclick = () => setSidebar(true);
if (store.get('sidebarHidden', false)) setSidebar(false);

const collapsed = new Set(store.get('collapsed', []));
function renderTree() {
  const el = $('tree'); el.innerHTML = '';
  if (!S.tree.length) { el.innerHTML = `<div class="empty-note">${S.root ? 'No files.' : 'Open a project to see its files.'}</div>`; return; }
  const walk = (nodes, depth) => {
    for (const n of nodes) {
      const d = document.createElement('div');
      d.className = 'node' + (!n.dir && S.active && samePath(S.active.path, n.path) ? ' active' : '');
      d.style.paddingLeft = 10 + depth * 14 + 'px';
      d.innerHTML = `${n.dir ? `<span class="ic">${collapsed.has(n.path) ? '▸' : '▾'}</span>` : ''}<span class="nm">${esc(n.name)}</span>${!n.dir && samePath(n.path, S.main) ? '<span class="tag" title="Default main file (used when the open file is only a part, such as a chapter)">main</span>' : ''}`;
      d.title = n.path;
      d.onclick = () => {
        if (n.dir) { collapsed.has(n.path) ? collapsed.delete(n.path) : collapsed.add(n.path); store.set('collapsed', [...collapsed]); renderTree(); }
        else openFileFromTree(n.path);
      };
      d.oncontextmenu = (e) => { e.preventDefault(); treeMenu(d, n); };
      el.appendChild(d);
      if (n.dir && !collapsed.has(n.path)) walk(n.children, depth + 1);
    }
  };
  walk(S.tree, 0);
}
function openFileFromTree(p) {
  if (/\.pdf$/i.test(p)) { showLogs(false); return loadPdf(p); }
  if (/\.(png|jpe?g|gif|bmp|eps|svg|docx?|xlsx?|zip)$/i.test(p)) return api('open-external', { root: S.root, path: p });
  openTab(p);
}
function treeMenu(anchor, n) {
  const items = [];
  if (!n.dir) items.push(['Open', () => openFileFromTree(n.path)]);
  if (!n.dir && isMainCandidate(n.path)) items.push(['Set as main file', async () => { S.main = n.path; await api('set-main', { root: S.root, main: n.path }); renderTree(); }]);
  items.push('-');
  items.push(['Rename…', () => renameNode(n), { k: 'F2' }]);
  if (!n.dir) items.push(['Duplicate', () => duplicateNode(n)]);
  if (!n.dir) items.push(['Export a copy to Downloads', () => exportFile(n.path)], ['Export a copy to…', () => exportAs(n.path)]);
  items.push(['Delete', () => deleteNode(n)]);
  items.push('-');
  items.push(['New file here…', () => newFile(n.dir ? n.path : n.path.split('/').slice(0, -1).join('/'))]);
  items.push(['Show in Explorer', () => api('reveal', { root: S.root, path: n.path })]);
  if (!n.dir) items.push([`Ask ${aiName()} about this file`, () => { focusClaude(); $('prompt').value = `About ${n.path}: `; }]);
  popMenu(anchor, items);
}
const underPath = (p, base) => samePath(p, base) || p.toLowerCase().startsWith(base.toLowerCase() + '/');
async function renameNode(n) {
  if (!S.root) return;
  const nm = await ask(`Rename ${n.dir ? 'folder' : 'file'}:`, n.name);
  if (!nm || nm === n.name) return;
  if (/[\\/]/.test(nm)) return toast('Type just the new name, without slashes.', 4000);
  await saveAll();
  const dir = n.path.split('/').slice(0, -1).join('/');
  const to = dir ? dir + '/' + nm : nm;
  try { await api('rename-file', { root: S.root, from: n.path, to }); } catch (e) { return toast(e.message, 5000); }
  const mapPath = (p) => to + p.slice(n.path.length);
  const affected = S.tabs.filter((t) => underPath(t.path, n.path));
  const reopen = affected.map((t) => mapPath(t.path)), wasActive = S.active && affected.includes(S.active) ? mapPath(S.active.path) : null;
  for (const t of affected) await closeTab(t);
  if (S.main && underPath(S.main, n.path)) { S.main = mapPath(S.main); await api('set-main', { root: S.root, main: S.main }); }
  await refreshTree();
  for (const p of reopen) if (p !== wasActive) await openTab(p);
  if (wasActive) await openTab(wasActive);
  toast(`Renamed to ${nm}`, 2500);
}
async function duplicateNode(n) {
  try { const r = await api('duplicate-file', { root: S.root, path: n.path }); await refreshTree(); toast('Created ' + r.path.split('/').pop(), 2500); } catch (e) { toast(e.message, 5000); }
}
async function deleteNode(n) {
  if (!S.root) return;
  const what = n.dir ? `the folder “${n.name}” and everything in it` : `“${n.name}”`;
  if (!await ask(`Delete ${what}?\n\nIt is moved to the Recycle Bin, so you can bring it back from there.`, '', { input: false })) return;
  try { await saveAll(); await api('delete-file', { root: S.root, path: n.path }); } catch (e) { return toast(e.message, 5000); }
  for (const t of S.tabs.filter((x) => underPath(x.path, n.path))) { t.savedAlt = t.model.getAlternativeVersionId(); await closeTab(t); }
  if (S.main && underPath(S.main, n.path)) { S.main = null; api('set-main', { root: S.root, main: null }); }
  await refreshTree();
  toast(`Moved ${n.name} to the Recycle Bin`, 4000);
}
// Export the whole project (left panel)
function projectMenu(anchor) {
  if (!S.root) return toast('Open a project first');
  const o = outputs(), items = [{ label: 'Export this project' },
    ['Download as .zip', () => zipProjectTo(), { sub: 'to Downloads' }],
    ['Save .zip to…', async () => { const d = await browse('folder', 'Save the project .zip to…', 'Save here'); if (d) zipProjectTo(d); }]];
  if (o.pdf || o.docx || o.html) items.push('-', { label: 'Latest outputs' });
  if (o.pdf) items.push(['PDF to Downloads', () => exportFile(o.pdf)]);
  if (o.docx) items.push(['Word to Downloads', () => exportFile(o.docx)]);
  if (o.html) items.push(['HTML to Downloads', () => exportFile(o.html)]);
  items.push('-', ['Show project folder', () => api('reveal', { root: S.root, path: S.main || '.' })]);
  popMenu(anchor, items);
}
$('btnExportProject').onclick = () => projectMenu($('btnExportProject'));
$('tree').addEventListener('contextmenu', (e) => { if (e.target === $('tree') && S.root) { e.preventDefault(); popMenu($('tree'), [['New file…', () => newFile()], ['Export project as .zip', () => zipProjectTo()], ['Export project…', () => projectMenu($('tree'))], '-', ['Reference folders… (Literature, data…)', () => setTimeout(() => refFoldersMenu($('tree'), false), 0)]]); } });
document.addEventListener('keydown', (e) => {   // F2 rename / Delete in the Files list
  if (sbTab !== 'files' || !S.root || e.target.closest('input, textarea, .monaco-editor') || !$('modal').classList.contains('hidden')) return;
  const n = S.active && flatNodes(S.tree).find((x) => !x.dir && samePath(x.path, S.active.path));
  if (!n) return;
  if (e.key === 'F2') { e.preventDefault(); renameNode(n); }
});
function flatNodes(nodes) { return nodes.flatMap((n) => n.dir ? [n, ...flatNodes(n.children)] : [n]); }
async function newFile(dir = '') {
  if (!S.root) return toast('Open a project first');
  const name = await ask('New file name (e.g. chapter1.tex, refs.bib, analysis.qmd, report.Rmd, notes.md, script.R):', dir ? dir + '/' : '');
  if (!name) return;
  // a new Quarto / R Markdown / Markdown file starts from a small template
  try { await api('new-file', { root: S.root, path: name, template: isDocFile(name) }); await refreshTree(); openTab(name); }
  catch (e) { toast(e.message); }
}
async function refreshTree() { if (!S.root) return; treeAt = Date.now(); S.tree = (await api('tree', { root: S.root })).tree; indexCache.at = 0; renderTree(); updateRBtn(); }
// files added outside Folio (Explorer, Stata, R) show up when you come back to the window
let treeAt = 0;
window.addEventListener('focus', () => { if (S.root && Date.now() - treeAt > 5000) refreshTree().catch(() => {}); });
$('btnNewFile').onclick = () => newFile();

// outline (sections of the active .tex file)
let outlineItems = [];
$('outlineHead').onclick = () => { $('outline').classList.toggle('closed'); store.set('outlineClosed', $('outline').classList.contains('closed')); };
if (store.get('outlineClosed', false)) $('outline').classList.add('closed');
function renderOutline() {
  const body = $('outlineBody'); body.innerHTML = '';
  outlineItems = [];
  const t = S.active;
  const lang = t && t.model.getLanguageId();
  if (!t || (lang !== 'latex' && lang !== 'markdown')) { body.innerHTML = '<div class="empty-note">No sections.</div>'; return; }
  const lv = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 };
  const lines = t.model.getLinesContent();
  if (lang === 'markdown') {
    // # headings, skipping YAML front matter and code chunks
    let fence = null, yaml = lines[0] && /^---\s*$/.test(lines[0]);
    for (let i = yaml ? 1 : 0; i < lines.length; i++) {
      const L = lines[i];
      if (yaml) { if (/^(---|\.\.\.)\s*$/.test(L)) yaml = false; continue; }
      const f = L.match(/^\s*(`{3,}|~{3,})/);
      if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
      if (fence) continue;
      const m = L.match(/^(#{1,6})\s+(.*?)\s*(\{[^}]*\})?\s*#*\s*$/);
      if (m) outlineItems.push({ line: i + 1, level: m[1].length, title: (m[3] && /unnumbered|\.unlisted|-\}/.test(m[3]) ? '*' : '') + (m[2] || '(untitled)') });
    }
  }
  for (let i = 0; lang === 'latex' && i < lines.length; i++) {
    const m = lines[i].match(/^[^%]*?\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\])?\s*\{(.*)/);
    if (!m) continue;
    let title = m[3]; let depth = 1, j = 0;
    for (; j < title.length; j++) { if (title[j] === '{') depth++; else if (title[j] === '}' && --depth === 0) break; }
    title = title.slice(0, j).replace(/\\[a-zA-Z]+\*?\s*/g, '').replace(/[{}]/g, '').trim() || '(untitled)';
    outlineItems.push({ line: i + 1, level: lv[m[1]], title: (m[2] ? '*' : '') + title });
  }
  if (!outlineItems.length) { body.innerHTML = '<div class="empty-note">No sections.</div>'; return; }
  const minL = Math.min(...outlineItems.map((o) => o.level));
  for (const o of outlineItems) {
    const d = document.createElement('div'); d.className = 'ol-item'; d.textContent = o.title; d.title = o.title;
    d.style.paddingLeft = 10 + (o.level - minL) * 14 + 'px';
    d.onclick = () => { editor.revealLineNearTop(o.line); editor.setPosition({ lineNumber: o.line, column: 1 }); editor.focus(); };
    o.el = d; body.appendChild(d);
  }
  highlightOutline();
}
function highlightOutline() {
  const ln = editor.getPosition()?.lineNumber || 0; let cur = null;
  for (const o of outlineItems) { if (o.line <= ln) cur = o; o.el && o.el.classList.remove('cur'); }
  if (cur && cur.el) cur.el.classList.add('cur');
}

// ------------------------------------------------------------------ tabs / files
function langFor(p) {
  if (/\.(tex|sty|cls|ltx|dtx)$/i.test(p)) return 'latex';
  if (/\.bib$/i.test(p)) return 'bibtex';
  if (/\.(md|markdown|qmd|rmd)$/i.test(p)) return 'markdown';
  if (/\.r$/i.test(p)) return 'r';
  if (/\.ya?ml$/i.test(p)) return 'yaml';
  if (/\.py$/i.test(p)) return 'python';
  if (/\.json$/i.test(p)) return 'json';
  if (/\.(css|scss)$/i.test(p)) return 'css';
  if (/\.html?$/i.test(p)) return 'html';
  if (/\.lua$/i.test(p)) return 'lua';
  return 'plaintext';
}
// Markdown / Quarto / R Markdown documents (compiled with Quarto or R instead of LaTeX)
const isDocFile = (p) => /\.(qmd|rmd|md|markdown)$/i.test(p || '');
const isMainCandidate = (p) => /\.tex$/i.test(p || '') || isDocFile(p);
// What the Compile button builds: the file shown in the editor, if it is a complete document (has \documentclass, or is a
// Markdown/Quarto/R Markdown file). If it is only a part (a chapter pulled in with \input, a .bib, a .sty), use its
// "% !TEX root = …" line, else the project's main file.
function compileTarget() {
  const t = S.active;
  if (t && isDocFile(t.path)) return t.path;
  if (t && /\.tex$/i.test(t.path)) {
    const txt = t.model.getValue();
    if (/^[^%\n]*\\documentclass/m.test(txt)) return t.path;
    const m = txt.match(/^\s*%\s*!TEX\s+root\s*=\s*(.+?)\s*$/im);
    if (m) {
      const rel = (t.path.split('/').slice(0, -1).join('/') + '/' + m[1].replace(/\\/g, '/')).replace(/^\//, '');
      const norm = rel.split('/').reduce((a, s) => { if (s === '..') a.pop(); else if (s !== '.' && s) a.push(s); return a; }, []).join('/');
      const hit = flatFiles(S.tree).find((f) => samePath(f, norm));
      if (hit) return hit;
    }
  }
  return S.main || null;
}
// when you switch to another document, show that document's own PDF (if it has been compiled before)
let pdfSwitchSeq = 0;
async function showPdfOfActive() {
  if (!S.root || S.compiling) return;
  const tgt = compileTarget(); if (!tgt || isDocFile(tgt)) return;
  const pdf = tgt.replace(/\.tex$/i, '.pdf');
  if (samePath(pdf, pdfV.rel || '')) return;
  const seq = ++pdfSwitchSeq;
  try {
    const st = await api('stat', { root: S.root, paths: [pdf] });
    if (seq !== pdfSwitchSeq || S.compiling) return;
    if (st.mtimes[pdf]) { showHtml(null); await loadPdf(pdf); }
  } catch {}
}
const isDirty = (t) => t.model.getAlternativeVersionId() !== t.savedAlt;
async function openTab(p, line) {
  let t = S.tabs.find((x) => samePath(x.path, p));
  if (!t) {
    let r;
    try { r = await api('read', { root: S.root, path: p }); } catch (e) { return toast(e.message); }
    const model = monaco.editor.createModel(r.content.replace(/\r\n/g, '\n'), langFor(p), monaco.Uri.file(S.root + '/' + p));
    t = { path: p, model, savedAlt: model.getAlternativeVersionId(), mtime: r.mtime, view: null, crlf: /\r\n/.test(r.content) };
    S.tabs.push(t);
  }
  activate(t);
  if (line) { editor.revealLineInCenter(line); editor.setPosition({ lineNumber: line, column: 1 }); editor.focus(); flashLines(t, line, line); }
  return t;
}
function activate(t) {
  if (S.active && S.active !== t) S.active.view = editor.saveViewState();
  S.active = t; editor.setModel(t.model);
  if (t.view) editor.restoreViewState(t.view);
  editor.focus(); renderTabs(); renderTree(); applyMarkers(); updateCtxLine(); renderOutline(); updateEdbar(); updateFmtTag();
  if (typeof pdfV !== 'undefined') showPdfOfActive();
}
const FILE_SVG = '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>';
function renderTabs() {
  const el = $('tabs'); el.innerHTML = '';
  for (const t of S.tabs) {
    const d = document.createElement('div');
    d.className = 'tab' + (t === S.active ? ' active' : '') + (isDirty(t) ? ' dirty' : '');
    d.title = t.path;
    d.innerHTML = `${FILE_SVG}<span>${esc(t.path.split('/').pop())}</span><button class="x" title="Close">×</button>`;
    d.onclick = () => activate(t);
    d.onauxclick = (e) => { if (e.button === 1) closeTab(t); };
    d.querySelector('.x').onclick = (e) => { e.stopPropagation(); closeTab(t); };
    el.appendChild(d);
  }
}
async function closeTab(t) {
  if (isDirty(t) && await ask(`Save changes to ${t.path} before closing?`, '', { input: false })) await saveTab(t);
  const i = S.tabs.indexOf(t); S.tabs.splice(i, 1); t.model.dispose();
  if (S.active === t) { S.active = null; const n = S.tabs[Math.min(i, S.tabs.length - 1)]; n ? activate(n) : (editor.setModel(null), renderTabs(), renderOutline(), updateEdbar()); }
  else renderTabs();
}
function closeAllTabs() { for (const t of S.tabs) t.model.dispose(); S.tabs = []; S.active = null; editor.setModel(null); renderTabs(); updateEdbar(); }
async function confirmDiscard() {
  const dirty = S.tabs.filter(isDirty);
  if (dirty.length && await ask(`Save ${dirty.length} unsaved file(s) first?`, '', { input: false })) await saveAll();
}
async function saveTab(t) {
  let content = t.model.getValue();
  if (t.crlf) content = content.replace(/\n/g, '\r\n');
  const r = await api('write', { root: S.root, path: t.path, content });
  t.savedAlt = t.model.getAlternativeVersionId(); t.mtime = r.mtime; indexCache.at = 0;
  renderTabs();
}
async function saveAll() { for (const t of S.tabs) if (isDirty(t)) await saveTab(t); }
async function saveActive(thenCompile) {
  if (!S.active) return;
  const wasDirty = S.tabs.some(isDirty);
  await saveAll();
  if (thenCompile && S.autoCompile && (wasDirty || !S.lastCompile)) compile();
  else toast('Saved', 1200);
}
window.addEventListener('beforeunload', (e) => { if (S.tabs.some(isDirty)) { e.preventDefault(); e.returnValue = ''; } });

// Reload a file changed on disk (by Claude or another program); applied as an edit so Ctrl+Z undoes it.
async function reloadFromDisk(t, { highlight = false } = {}) {
  let r;
  try { r = await api('read', { root: S.root, path: t.path }); } catch { return; }
  const next = r.content.replace(/\r\n/g, '\n');
  const prev = t.model.getValue();
  t.mtime = r.mtime;
  if (next === prev) return;
  t.model.pushStackElement();
  t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: next }], () => null);
  t.model.pushStackElement();
  t.savedAlt = t.model.getAlternativeVersionId();
  renderTabs();
  if (highlight) {
    const a = prev.split('\n'), b = next.split('\n');
    let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length - 1, eb = b.length - 1; while (ea >= s && eb >= s && a[ea] === b[eb]) { ea--; eb--; }
    if (s <= eb) { flashLines(t, s + 1, eb + 1, 6000); if (t === S.active) editor.revealLineInCenterIfOutsideViewport(s + 1); }
  }
}
function flashLines(t, from, to, ms = 1500) {
  const ids = t.model.deltaDecorations([], [{ range: new monaco.Range(from, 1, to, 1), options: { isWholeLine: true, className: 'claude-change', linesDecorationsClassName: 'claude-change-gutter' } }]);
  setTimeout(() => { if (!t.model.isDisposed()) t.model.deltaDecorations(ids, []); }, ms);
}
setInterval(async () => {
  if (!S.root || !S.tabs.length || document.hidden) return;
  let r; try { r = await api('stat', { root: S.root, paths: S.tabs.map((t) => t.path) }); } catch { return; }
  for (const t of S.tabs) {
    const m = r.mtimes[t.path];
    if (m && Math.abs(m - t.mtime) > 1) {
      if (!isDirty(t)) reloadFromDisk(t, { highlight: true });
      else if (S.active === t) showBanner(`${t.path} was changed on disk.`, [['Reload (discard my edits)', () => reloadFromDisk(t, { highlight: true })], ['Keep mine', () => { t.mtime = m; }]]);
    }
  }
}, 2500);
function showBanner(text, actions) {
  const b = $('banner'); b.innerHTML = `<span>${esc(text)}</span>`; b.classList.remove('hidden');
  for (const [label, fn] of actions) { const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = label; btn.onclick = () => { b.classList.add('hidden'); fn(); }; b.appendChild(btn); }
}

// (the Tools menu is now part of the menu bar: see MENU BAR below)

// ------------------------------------------------------------------ compile
function setCompileState(kind, label) {
  const sb = $('compileSplit'); sb.classList.remove('ok', 'err');
  if (kind === 'busy') { $('compileIcon').innerHTML = '<span class="spin"></span>'; $('compileLabel').textContent = 'Compiling…'; }
  else if (kind === 'ok') { sb.classList.add('ok'); $('compileIcon').textContent = '✓'; $('compileLabel').textContent = label || 'Compiled'; }
  else if (kind === 'err') { sb.classList.add('err'); $('compileIcon').textContent = '✕'; $('compileLabel').textContent = label || 'Errors'; }
  else { $('compileIcon').textContent = '▶'; $('compileLabel').textContent = 'Compile'; }
}
async function compile(live = false, opt = {}) {
  live = live === true;   // (button clicks pass an event object)
  if (!S.root) return live ? undefined : toast('Open a document first');
  if (S.compiling) { if (live) S.liveAgain = true; return; }
  const main = opt.main || compileTarget();
  if (!main) return live ? undefined : toast('Nothing to compile here. Open a .tex, .qmd, .Rmd or .md file, or right-click one → Set as main file.');
  // Automatic compiles only make the PDF (or HTML): Word export is slow and is left to the Compile button.
  if (live && S.format === 'docx') return;
  if (!opt.batch) await saveAll();
  const fmt = live && S.format === 'both' ? 'pdf' : (!isDocFile(main) && S.format === 'html' ? 'pdf' : S.format);
  S.compiling = true; setCompileState('busy');
  if (opt.label) $('compileLabel').textContent = opt.label + ' Compiling…';
  const mainPdf = main.replace(/\.(tex|qmd|rmd|md|markdown)$/i, '.pdf');
  markPdfTab(mainPdf, 'busy');
  const t0 = Date.now();
  const tick = setInterval(() => {
    const s = Math.round((Date.now() - t0) / 1000);
    $('compileLabel').textContent = `${opt.label ? opt.label + ' ' : ''}${isDocFile(main) ? 'Rendering' : 'Compiling'}… ${s}s`;
    if (s === 25) toast(isDocFile(main) ? 'Still rendering: R code is running. The first PDF can take longer while MiKTeX installs packages.' : 'Still compiling. The first run after installing packages or fonts can take a few minutes; later runs are fast.', 7000);
  }, 1000);
  try {
    const r = await api('compile', { root: S.root, main, engine: S.engine, format: fmt, live });
    clearInterval(tick);
    const errCount = r.items.filter((x) => x.type === 'error').length;
    r.main = main;
    if (r.pdf) addPdfTab(r.pdf, { main, result: r, status: errCount ? 'err' : 'ok' });
    else markPdfTab(mainPdf, errCount ? 'err' : '');
    if (opt.batch) return r;   // "Compile all documents" shows the results when every document is done
    if (r.htmlUrl) showHtml(r.htmlUrl); else if (r.pdf) showHtml(null);
    S.lastCompile = r;
    if (sbTab === 'history') renderHistory();
    renderProblems(); applyMarkers(); updateCtxLine();
    const errs = r.items.filter((x) => x.type === 'error').length;
    if (errs) setCompileState('err', 'Compile'); else setCompileState('ok');
    $('btnCompile').title = `${r.engine} · ${r.steps.join(' → ')} · ${r.seconds}s  (Ctrl+Enter to compile)`;
    if ([r.pdf, r.docx, r.html].some((o) => o && !flatFiles(S.tree).some((f) => samePath(f, o)))) refreshTree();   // a new output file
    if (r.docx) { showDocx(r.docx, r.docxMtime, true); if (S.format === 'docx' && !errs) toast(`Word document saved: ${r.docx}`); }
    if (r.pdf && fmt !== 'docx' && fmt !== 'html') await loadPdf(r.pdf);
  } catch (e) {
    clearInterval(tick); markPdfTab(mainPdf, 'err');
    if (opt.batch) return { main, failed: e.message, items: [] };
    setCompileState('err', 'Failed'); toast('Compile failed: ' + e.message, 5000);
  } finally {
    S.compiling = false; clearInterval(tick);
    if (S.liveAgain) { S.liveAgain = false; if (S.liveCompile) scheduleLive(1500); }  // more typing happened during the compile
  }
}
// Automatic compile: a few seconds after typing stops (never while a compile runs; the PDF keeps its scroll position)
let liveTimer = null;
function scheduleLive(ms = 3000) {
  clearTimeout(liveTimer);
  if (!S.liveCompile) return;
  liveTimer = setTimeout(() => {
    if (!S.liveCompile || !S.root) return;
    if (S.compiling) { S.liveAgain = true; return; }
    if (!S.tabs.some(isDirty)) return;                       // nothing new since the last compile/save
    if (!(S.active && /\.(tex|bib|sty|cls|qmd|rmd|md)$/i.test(S.active.path))) return;
    compile(true);
  }, ms);
}
editor.onDidChangeModelContent(() => { if (S.liveCompile) scheduleLive(); });
$('btnCompile').onclick = () => compile();
// "Compile all documents": every .tex file with \documentclass in the project, one after the other; each PDF gets a tab
async function compileAll() {
  closeMenus();
  if (!S.root) return toast('Open a project first');
  if (S.compiling) return toast('A compile is already running.');
  let docs;
  try { docs = (await api('documents', { root: S.root })).docs; } catch (e) { return toast(e.message, 5000); }
  if (!docs.length) return toast('There is no complete LaTeX document here (a .tex file with \\documentclass).', 5000);
  await saveAll();
  const results = [];
  for (let i = 0; i < docs.length; i++) {
    const r = await compile(false, { main: docs[i].main, batch: true, label: docs.length > 1 ? `${i + 1}/${docs.length}` : '' });
    results.push(r || { main: docs[i].main, failed: 'not compiled', items: [] });
  }
  const bad = results.filter((r) => r.failed || r.items.some((x) => x.type === 'error'));
  setCompileState(bad.length ? 'err' : 'ok', bad.length ? `${bad.length} of ${results.length} with errors` : `Compiled ${results.length}`);
  // show the document you are working on (or the first one with errors)
  const cur = compileTarget();
  const show = results.find((r) => samePath(r.main, cur) && r.pdf) || bad.find((r) => r.pdf) || results.find((r) => r.pdf);
  if (show) {
    S.lastCompile = show; showHtml(null); renderProblems(false); applyMarkers(); updateCtxLine();
    await loadPdf(show.pdf);
  }
  renderPdfTabs();
  const name = (r) => r.main.split('/').pop();
  toast(bad.length ? `Compiled ${results.length} documents. Errors in: ${bad.map(name).join(', ')} (open its PDF tab, then Logs).` : `Compiled ${results.length} document${results.length > 1 ? 's' : ''}: ${results.map(name).join(', ')}`, 7000);
}
$('mCompileAll').onclick = () => compileAll();
$('btnCompileMenu').dataset.menuAnchor = '1';
$('btnCompileMenu').onclick = () => {
  const m = $('compileMenu');
  if (!m.classList.contains('hidden')) return closeMenus();
  closeMenus();
  m.querySelectorAll('input[name=engine]').forEach((r) => r.checked = r.value === S.engine);
  m.querySelectorAll('input[name=format]').forEach((r) => r.checked = r.value === S.format);
  m.querySelectorAll('input[name=wcite]').forEach((r) => r.checked = r.value === (S.wordCitations || state.settings.wordCitations || 'auto'));
  updateCompileMenu();
  $('autoCompile').checked = S.autoCompile; $('liveCompile').checked = S.liveCompile; $('claudeAutoCompile').checked = S.claudeAutoCompile;
  placeMenu(m, $('compileSplit'), false, false);
};
$('compileMenu').querySelectorAll('input[name=engine]').forEach((r) => r.onchange = () => { S.engine = r.value; api('settings', { engine: S.engine }); });
$('compileMenu').querySelectorAll('input[name=wcite]').forEach((r) => r.onchange = () => { S.wordCitations = r.value; api('settings', { wordCitations: r.value }); });
// Output is remembered per project (the last choice is also the default for projects that never chose one)
function setFormat(f) {
  S.format = f; api('project-format', { root: S.root || '', format: f }); updateFmtTag(); updateCompileMenu();
  if (f !== 'pdf' && !state.engines.pandoc) toast('Pandoc is needed for Word output and was not found. Install it from pandoc.org (RStudio/Quarto also include it).', 7000);
}
$('compileMenu').querySelectorAll('input[name=format]').forEach((r) => r.onchange = () => setFormat(r.value));

// "Open in RStudio": shown when RStudio is installed and the project has R-related files
function updateRBtn() {
  const has = flatFiles(S.tree).some((f) => /\.(rmd|qmd|r|rproj)$/i.test(f));
  $('btnRStudio').classList.toggle('hidden', !(state.engines.rstudio && S.root && has));
}
$('btnRStudio').onclick = async () => {
  try { const r = await api('open-rstudio', { root: S.root }); toast('Opening in RStudio: ' + r.opened.split(/[\\/]/).pop(), 4000); } catch (e) { toast(e.message, 5000); }
};
// HTML output (Markdown / Quarto / R Markdown) shown in a sandboxed frame instead of the PDF
function showHtml(url) {
  const f = $('htmlView');
  if (url) { f.src = url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(); f.classList.remove('hidden'); $('pdfView').classList.add('hidden'); $('pdfBar').classList.add('hidden'); }
  else { f.classList.add('hidden'); f.removeAttribute('src'); $('pdfView').classList.remove('hidden'); $('pdfBar').classList.remove('hidden'); }
}
// the Compile menu adapts to the main file: HTML only for documents, and Quarto/R pick their own PDF engine
function updateCompileMenu() {
  const main = compileTarget() || (S.active && S.active.path) || '';
  const doc = isDocFile(main);
  $('fmtHtmlItem').classList.toggle('hidden', !doc);
  $('wordCiteBox').classList.toggle('hidden', doc || S.format === 'pdf');   // only affects LaTeX → Word
  const note = $('docEngineNote');
  note.classList.toggle('hidden', !doc);
  if (doc) note.textContent = /\.rmd$/i.test(main) ? 'Rendered with R Markdown (your R), like Knit in RStudio.' : /\.qmd$/i.test(main) ? 'Rendered with Quarto; R code runs in your R.' : 'Rendered with Quarto (or Pandoc).';
  document.querySelectorAll('#compileMenu input[name=engine]').forEach((r) => { r.closest('label').classList.toggle('hidden', doc); });
  $('engineLabel').classList.toggle('hidden', doc);
}
// Word (.docx) result bar above the PDF
let docxRel = null;
function showDocx(rel, mtime, fresh = false) {
  docxRel = rel;
  const bar = $('docxBar');
  if (!rel) return bar.classList.add('hidden');
  $('docxName').textContent = rel.split('/').pop();
  $('docxTime').textContent = 'Word document · ' + (mtime ? new Date(mtime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
  bar.classList.remove('hidden', 'fresh');
  if (fresh) { void bar.offsetWidth; bar.classList.add('fresh'); }
}
// the Word bar belongs to the document whose PDF is shown: switching PDF tabs shows that document's .docx (or no bar)
async function docxForPdf(pdf) {
  const d = pdf.replace(/\.pdf$/i, '.docx');
  if (S.format === 'pdf' || (docxRel && samePath(docxRel, d))) return;
  const root = S.root;
  try {
    const st = await api('stat', { root, paths: [d] });
    if (root !== S.root || !samePath(pdfV.rel || '', pdf)) return;
    showDocx(st.mtimes[d] ? d : null, st.mtimes[d]);
  } catch {}
}
$('btnOpenDocx').onclick = () => docxRel && api('open-external', { root: S.root, path: docxRel });
$('btnRevealDocx').onclick = () => docxRel && api('reveal', { root: S.root, path: docxRel });
$('btnHideDocx').onclick = () => $('docxBar').classList.add('hidden');
$('autoCompile').onchange = (e) => { S.autoCompile = e.target.checked; api('settings', { autoCompile: S.autoCompile }); };
$('liveCompile').onchange = (e) => { S.liveCompile = e.target.checked; api('settings', { liveCompile: S.liveCompile }); if (S.liveCompile) { scheduleLive(800); toast('Folio will compile a few seconds after you stop typing', 3500); } else clearTimeout(liveTimer); };
$('claudeAutoCompile').onchange = (e) => { S.claudeAutoCompile = e.target.checked; api('settings', { claudeAutoCompile: S.claudeAutoCompile }); };
$('mShowLogs').onclick = () => { closeMenus(); showLogs(true); };
$('mClean').onclick = async () => {
  closeMenus(); const cm = compileTarget(); if (!S.root || !cm) return;
  const r = await api('clean', { root: S.root, main: cm }); toast(`Deleted ${r.removed} auxiliary file(s)`);
};

function renderProblems(autoOpen = true) {
  const items = (S.lastCompile && S.lastCompile.items) || [];
  const errs = items.filter((x) => x.type === 'error').length, warns = items.filter((x) => x.type === 'warning').length;
  const c = $('issueCount'); c.textContent = items.length; c.classList.toggle('err', errs > 0);
  const lb = $('btnLogs');
  lb.classList.toggle('hidden', !S.lastCompile);
  lb.classList.toggle('err', errs > 0); lb.classList.toggle('warn', !errs && warns > 0);
  $('logsLabel').textContent = errs ? `${errs} error${errs > 1 ? 's' : ''}${warns ? ` · ${warns} warning${warns > 1 ? 's' : ''}` : ''}` : warns ? `${warns} warning${warns > 1 ? 's' : ''}` : 'Logs';
  $('btnAskFix').classList.toggle('hidden', !errs);
  renderIssueList(items);
  $('rawLog').textContent = S.lastCompile ? S.lastCompile.log : '';
  if (!autoOpen) showLogs(false);
  else if (errs) showLogs(true); else if (S.lastCompile) showLogs(false);
}
function applyMarkers() {
  for (const t of S.tabs) {
    const items = ((S.lastCompile && S.lastCompile.items) || []).filter((x) => x.line && samePath(x.file, t.path));
    monaco.editor.setModelMarkers(t.model, 'latex', items.map((x) => ({
      severity: x.type === 'error' ? 8 : x.type === 'warning' ? 4 : 1, message: x.message,
      startLineNumber: x.line, endLineNumber: x.line, startColumn: 1, endColumn: t.model.getLineMaxColumn(Math.min(x.line, t.model.getLineCount())),
    })));
  }
}
function showLogs(show) { $('logs').classList.toggle('hidden', !show); $('pdfBar').classList.toggle('hidden', show || !$('htmlView').classList.contains('hidden')); }
function showPtab(name) {
  document.querySelectorAll('.ptab').forEach((b) => b.classList.toggle('active', b.dataset.ptab === name));
  $('issues').classList.toggle('hidden', name !== 'issues'); $('rawLog').classList.toggle('hidden', name !== 'log');
}
document.querySelectorAll('.ptab').forEach((b) => b.onclick = () => showPtab(b.dataset.ptab));
$('btnLogs').onclick = () => showLogs($('logs').classList.contains('hidden'));
$('btnCloseLogs').onclick = () => showLogs(false);
$('btnAskFix').onclick = () => quick('fix');

// ------------------------------------------------------------------ PDF viewer
const pdfV = { doc: null, pages: [], zoom: store.get('pdfZoom', 'fit'), scale: 1, rendering: new Set(), rel: null, current: 1, tabs: [], seq: 0 };
// ---- PDF tabs: every PDF compiled (or opened) in this project gets a tab above the viewer; each remembers its scroll position
const pdfTab = (rel) => pdfV.tabs.find((t) => samePath(t.rel, rel));
function addPdfTab(rel, info = {}) {
  let t = pdfTab(rel);
  if (!t) { t = { rel, main: info.main || rel.replace(/\.pdf$/i, '.tex'), status: '', result: null, scroll: null }; pdfV.tabs.push(t); }
  if (info.main) t.main = info.main;
  if (info.result) t.result = info.result;
  if (info.status !== undefined) t.status = info.status;
  renderPdfTabs();
  return t;
}
function markPdfTab(rel, status) { const t = pdfTab(rel); if (t) { t.status = status; renderPdfTabs(); } }
function renderPdfTabs() {
  const bar = $('pdfTabs');
  bar.classList.toggle('hidden', pdfV.tabs.length < 2);
  bar.innerHTML = '';
  for (const t of pdfV.tabs) {
    const b = document.createElement('div'); b.className = 'pdf-tab' + (samePath(t.rel, pdfV.rel) ? ' active' : ''); b.title = t.rel + (t.status === 'err' ? ' · has errors' : '');
    b.setAttribute('role', 'tab');
    b.innerHTML = `<span class="st ${t.status || ''}"></span><span>${esc(t.rel.split('/').pop())}</span><span class="x" role="button" title="Close this PDF tab">×</span>`;
    b.onclick = (e) => { if (e.target.classList.contains('x')) closePdfTab(t); else showPdfTab(t); };
    bar.appendChild(b);
  }
  const a = bar.querySelector('.active'); if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function showPdfTab(t) {
  if (t.status === 'busy') return toast('This document is being compiled…', 2000);
  showHtml(null);
  if (t.result) { S.lastCompile = t.result; renderProblems(false); applyMarkers(); }
  await loadPdf(t.rel);
  // keep the editor on the same document (only if its source is already open), so Compile builds what you see
  const ed = S.tabs.find((x) => samePath(x.path, t.main));
  if (ed && ed !== S.active) activate(ed);
  updateCtxLine();
}
function closePdfTab(t) {
  const i = pdfV.tabs.indexOf(t); if (i < 0) return;
  pdfV.tabs.splice(i, 1);
  if (samePath(t.rel, pdfV.rel)) {
    const next = pdfV.tabs[i] || pdfV.tabs[i - 1];
    if (next) showPdfTab(next); else clearPdf(false);
  }
  renderPdfTabs();
}
// on opening a project: a tab for every document that already has a PDF
async function initPdfTabs() {
  try {
    const { docs } = await api('documents', { root: S.root });
    for (const d of docs) if (d.pdf) addPdfTab(d.pdf, { main: d.main });
  } catch {}
}
function clearPdf(resetTabs = true) {
  if (pdfV.doc) pdfV.doc.destroy(); pdfV.doc = null; pdfV.pages = []; pdfV.rel = null; S.pdfRel = null; pdfV.seq++;
  if (resetTabs) pdfV.tabs = [];
  $('pdfView').innerHTML = '<div class="pdf-empty">Compile to see the PDF here.<br><small>Double-click the PDF to jump to the source. You can select and copy its text.</small></div>';
  setPageInfo(0, 0);
  renderPdfTabs();
}
clearPdf();
async function loadPdf(p) {
  const seq = ++pdfV.seq;   // a newer request (e.g. a quick click on another tab) wins
  let data;
  try {
    const r = await fetch(`/api/pdf?root=${encodeURIComponent(S.root)}&path=${encodeURIComponent(p)}&t=${Date.now()}`, { headers: { 'X-Token': TOKEN } });
    if (!r.ok) throw new Error('PDF not found');
    data = new Uint8Array(await r.arrayBuffer());
  } catch (e) { return toast(e.message); }
  if (seq !== pdfV.seq) return;
  // LaTeX empties the PDF at the start of each pass: a zoom or resize during a compile must keep the PDF on screen
  if (data.length < 8 || String.fromCharCode(...data.subarray(0, 5)) !== '%PDF-') return;
  const view = $('pdfView');
  const prevTab = pdfV.rel && !samePath(pdfV.rel, p) ? pdfTab(pdfV.rel) : null;
  if (prevTab) prevTab.scroll = { top: view.scrollTop, left: view.scrollLeft };
  const tab = addPdfTab(p);
  const keep = samePath(pdfV.rel || '', p) ? { top: view.scrollTop, left: view.scrollLeft, scale: pdfV.scale } : tab.scroll;
  let doc;
  try { doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise; }
  catch { return; }   // a PDF still being written; the compile's own reload shows the finished one
  if (seq !== pdfV.seq) { doc.destroy(); return; }
  const old = pdfV.doc;
  pdfV.doc = doc; pdfV.rel = p; S.pdfRel = p;
  renderPdfTabs(); pdfWinLoad(p); docxForPdf(p);
  const first = await doc.getPage(1);
  const base = first.getViewport({ scale: 1 });
  pdfV.scale = fitScale(view, base);
  $('zoomLabel').textContent = zoomText();
  view.querySelector('.pdf-empty')?.remove();
  while (pdfV.pages.length > doc.numPages) pdfV.pages.pop().div.remove();
  for (let i = 1; i <= doc.numPages; i++) {
    const page = i === 1 ? first : await doc.getPage(i);
    const vp = page.getViewport({ scale: pdfV.scale });
    let pg = pdfV.pages[i - 1];
    if (!pg) {
      const div = document.createElement('div'); div.className = 'pdf-page';
      div.ondblclick = (e) => inverseSearch(e, i);
      view.appendChild(div); pg = pdfV.pages[i - 1] = { div };
    }
    pg.page = page; pg.dirty = true;
    pg.div.style.width = Math.floor(vp.width) + 'px'; pg.div.style.height = Math.floor(vp.height) + 'px';
    pg.div.style.setProperty('--scale-factor', pdfV.scale);
  }
  if (keep) { const k = keep.scale ? pdfV.scale / keep.scale : 1; view.scrollTop = keep.top * k; view.scrollLeft = keep.left * k; } else if (prevTab) { view.scrollTop = 0; view.scrollLeft = 0; }
  renderVisiblePages();
  if (old && old !== doc) setTimeout(() => old.destroy(), 2000);
}
function renderVisiblePages() {
  const view = $('pdfView'); const top = view.scrollTop - 400, bottom = view.scrollTop + view.clientHeight + 400;
  let current = 1;
  for (let i = 0; i < pdfV.pages.length; i++) {
    const pg = pdfV.pages[i]; const y = pg.div.offsetTop, h = pg.div.offsetHeight;
    if (y <= view.scrollTop + view.clientHeight / 3) current = i + 1;
    if (pg.dirty && y + h >= top && y <= bottom) renderPage(pg);
  }
  pdfV.current = current;
  if (pdfV.pages.length) setPageInfo(current, pdfV.pages.length);
}
async function renderPage(pg) {
  if (pdfV.rendering.has(pg)) return;
  pdfV.rendering.add(pg); pg.dirty = false;
  const dpr = window.devicePixelRatio || 1;
  const vp = pg.page.getViewport({ scale: pdfV.scale * dpr });
  const canvas = document.createElement('canvas'); canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  try {
    const page = pg.page;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    const oldC = pg.div.querySelector('canvas'); oldC ? oldC.replaceWith(canvas) : pg.div.prepend(canvas);
    // invisible text over the picture, so text can be selected and copied (Ctrl+C) like in a PDF viewer
    try {
      const tl = document.createElement('div'); tl.className = 'textLayer';
      await new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: page.getViewport({ scale: pdfV.scale }) }).render();
      if (pg.page === page) { const oldT = pg.div.querySelector('.textLayer'); oldT ? oldT.replaceWith(tl) : canvas.after(tl); }
    } catch {}
  } catch { pg.dirty = true; }
  pdfV.rendering.delete(pg);
}
let scrollRaf = 0;
$('pdfView').addEventListener('scroll', () => { cancelAnimationFrame(scrollRaf); scrollRaf = requestAnimationFrame(renderVisiblePages); });
new ResizeObserver(() => { if ((pdfV.zoom === 'fit' || pdfV.zoom === 'page') && pdfV.rel && $('pdfView').clientWidth) { clearTimeout(pdfV._rt); pdfV._rt = setTimeout(() => loadPdf(pdfV.rel), 250); } }).observe($('pdfView'));
function setZoom(z) { pdfV.zoom = z; if (PRES.prevZoom == null) store.set('pdfZoom', z); if (pdfV.rel) loadPdf(pdfV.rel); else $('zoomLabel').textContent = zoomText(); }
$('zoomIn').onclick = () => setZoom(Math.min(4, +(pdfV.scale * 1.15).toFixed(2)));
$('zoomOut').onclick = () => setZoom(Math.max(0.3, +(pdfV.scale / 1.15).toFixed(2)));
$('zoomLabel').onclick = () => zoomMenu();
const goPage = (n) => { const pg = pdfV.pages[n - 1]; if (pg) $('pdfView').scrollTo({ top: pg.div.offsetTop - 4, behavior: 'smooth' }); };
$('pgPrev').onclick = () => goPage(Math.max(1, pdfV.current - 1));
$('pgNext').onclick = () => goPage(Math.min(pdfV.pages.length, pdfV.current + 1));
$('pdfView').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); setZoom(Math.min(4, Math.max(0.3, +(pdfV.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(2)))); } }, { passive: false });
// ---- Download / export menu (the ⤓ button above the PDF)
function outputs() {
  // what the last compile produced (or what exists from an earlier session)
  const lc = S.lastCompile || {};
  // the PDF in the visible tab first
  return { pdf: S.pdfRel || lc.pdf || null, docx: lc.docx || docxRel || null, html: lc.html || null };
}
async function exportFile(rel, to) {
  try {
    const r = await api('export', { root: S.root, path: rel, to });
    const where = r.path.split(/[\\/]/).slice(-2).join('\\');
    toast('Saved ' + where, 7000, { label: 'Show in folder', fn: () => api('reveal-file', { path: r.path }) });
  } catch (e) { toast(e.message, 5000); }
}
async function exportAs(rel) {
  const dir = await browse('folder', `Save a copy of ${rel.split('/').pop()} to…`, 'Save here');
  if (dir) exportFile(rel, dir);
}
async function printPdf(rel) {
  // load the PDF into a hidden frame and open the browser's print dialog for it
  try {
    const r = await fetch(`/api/pdf?root=${encodeURIComponent(S.root)}&path=${encodeURIComponent(rel)}&t=${Date.now()}`, { headers: { 'X-Token': TOKEN } });
    if (!r.ok) throw new Error('PDF not found. Compile first.');
    const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'application/pdf' }));
    let f = $('printFrame');
    if (!f) { f = document.createElement('iframe'); f.id = 'printFrame'; f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'; document.body.appendChild(f); }
    f.onload = () => setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch { api('open-external', { root: S.root, path: rel }); } }, 300);
    f.src = url;
  } catch (e) { toast(e.message, 5000); }
}
async function zipProjectTo(to) {
  toast('Creating the zip file…', 20000);
  try {
    const r = await api('export-zip', { root: S.root, to });
    toast(`Saved ${r.path.split(/[\\/]/).pop()} (${r.files} files) to ${to ? 'the chosen folder' : 'Downloads'}`, 8000, { label: 'Show in folder', fn: () => api('reveal-file', { path: r.path }) });
  } catch (e) { toast(e.message, 6000); }
}
$('btnOpenPdf').onclick = () => {
  if (!S.root) return toast('Open a project first');
  const o = outputs(), items = [];
  const name = (rel) => rel.split('/').pop();
  if (o.pdf) items.push({ label: 'PDF · ' + name(o.pdf) },
    ['Save PDF in my working folder', () => savePdf()],
    ['Choose where PDFs are saved…', () => savePdfMenu($('btnSavePdf'))],
    ['Download to Downloads folder', () => exportFile(o.pdf), { k: '⤓' }],
    ['Save a copy as…', () => exportAs(o.pdf)],
    ['Print…', () => printPdf(o.pdf), { k: 'Ctrl+P' }],
    ['Open in PDF viewer', () => api('open-external', { root: S.root, path: o.pdf })]);
  if (o.docx) items.push(...(items.length ? ['-'] : []), { label: 'Word · ' + name(o.docx) },
    ['Download to Downloads folder', () => exportFile(o.docx)],
    ['Save a copy as…', () => exportAs(o.docx)],
    ['Open in Word', () => api('open-external', { root: S.root, path: o.docx })]);
  if (o.html) items.push(...(items.length ? ['-'] : []), { label: 'Web page · ' + name(o.html) },
    ['Download to Downloads folder', () => exportFile(o.html)],
    ['Open in web browser', () => api('open-external', { root: S.root, path: o.html })]);
  if (!items.length) items.push({ label: 'Compile first to get a PDF, Word or HTML file' });
  items.push('-', { label: 'Whole project' },
    ['Download project as .zip', () => zipProjectTo(), { sub: 'sources + outputs' }],
    ['Save project .zip as…', async () => { const d = await browse('folder', 'Save the project .zip to…', 'Save here'); if (d) zipProjectTo(d); }],
    ['Show project folder', () => api('reveal', { root: S.root, path: S.main || '.' })]);
  popMenu($('btnOpenPdf'), items, { alignRight: true });
};
// ---- Save PDF: into your working folder (the document's own folder), or a folder you chose once for this project
async function savePdf({ choose = false, reset = false, all = false } = {}) {
  if (!S.root) return toast('Open a project first');
  const list = all ? pdfV.tabs.map((t) => t.rel) : [pdfV.rel || outputs().pdf].filter(Boolean);
  if (!list.length) return toast('There is no PDF yet. Compile first (Ctrl+Enter).', 4000);
  let to;
  if (reset) to = null;
  if (choose) { const d = await browse('folder', 'Save the PDFs of this project in…', 'Save here'); if (!d) return; to = d; }
  try {
    let last;
    for (let i = 0; i < list.length; i++) last = await api('save-pdf', { root: S.root, path: list[i], ...(to !== undefined && i === 0 ? { to } : {}) });
    const what = list.length > 1 ? `${list.length} PDFs saved in ${last.dir}` : `PDF saved: ${last.path}`;
    toast(what, 7000, { label: 'Show in folder', fn: () => api('reveal-file', { path: last.path }) });
  } catch (e) { toast(e.message, 6000); }
}
async function savePdfMenu(anchor) {
  let dir = null; try { dir = (await api('pdf-save-dir', { root: S.root })).dir; } catch {}
  const items = [{ label: dir ? 'PDFs are saved in ' + dir : 'PDFs are saved next to their .tex file' },
    ['Save PDF', () => savePdf()]];
  if (pdfV.tabs.length > 1) items.push(['Save all open PDFs', () => savePdf({ all: true }), { sub: pdfV.tabs.length + ' tabs' }]);
  items.push('-', ['Always save in another folder…', () => savePdf({ choose: true })]);
  if (dir) items.push(['Save next to the .tex file again', () => savePdf({ reset: true })]);
  popMenu(anchor, items, { alignRight: true });
}
$('btnSavePdf').onclick = () => savePdf();
$('btnSavePdf').oncontextmenu = (e) => { e.preventDefault(); if (S.root) savePdfMenu($('btnSavePdf')); };
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'p' && S.root) { const o = outputs(); if (o.pdf) { e.preventDefault(); printPdf(o.pdf); } }
});
$('btnMaxPdf').onclick = () => setLayout(document.body.classList.contains('pdf-max') ? 'both' : 'pdf');
$('btnSyncPdf').onclick = () => syncToPdf();
function togglePdf() {
  const el = $('pdfCol'); el.classList.toggle('hidden');
  el.previousElementSibling.classList.toggle('hidden', el.classList.contains('hidden'));
  store.set('pdfHidden', el.classList.contains('hidden'));
}
if (store.get('pdfHidden', false)) togglePdf();

async function inverseSearch(e, pageNum) {
  if (!S.pdfRel) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - rect.left) / pdfV.scale, y = (e.clientY - rect.top) / pdfV.scale;
  try {
    const { result } = await api('synctex-inverse', { root: S.root, pdf: S.pdfRel, page: pageNum, x, y });
    if (result) openTab(result.file, result.line); else toast('No source position found');
  } catch (err) { toast(err.message); }
}
async function syncToPdf() {
  if (!S.pdfRel || !S.active) return toast('Compile first');
  if (pdfWinOpen()) return syncPdfWin();
  if ($('pdfCol').classList.contains('hidden')) togglePdf();
  showLogs(false);
  const pos = editor.getPosition();
  try {
    const { result } = await api('synctex-forward', { root: S.root, pdf: S.pdfRel, file: S.active.path, line: pos.lineNumber, col: pos.column });
    if (!result) return toast('Position not found in PDF (try compiling again)');
    const pg = pdfV.pages[result.page - 1]; if (!pg) return;
    const top = (result.y - result.h) * pdfV.scale;
    $('pdfView').scrollTo({ top: pg.div.offsetTop + top - $('pdfView').clientHeight / 3, behavior: 'smooth' });
    const f = document.createElement('div'); f.className = 'pdf-flash';
    f.style.top = top - 2 + 'px'; f.style.height = Math.max(14, result.h * pdfV.scale + 6) + 'px';
    pg.div.appendChild(f); setTimeout(() => f.remove(), 1700);
  } catch (err) { toast(err.message); }
}

// ------------------------------------------------------------------ Claude: chats
const chatEl = $('chat');
const chatsKey = () => 'chats:' + (S.root || '').toLowerCase();
function loadChats(legacySession) {
  S.chats = store.get(chatsKey(), null);
  if (!S.chats) { // migrate the single conversation from earlier versions
    const old = store.get('chat:' + (S.root || '').toLowerCase(), []);
    S.chats = (old.length || legacySession) ? [{ id: crypto.randomUUID(), title: titleFrom(old.find((m) => m.role === 'user')?.text || 'Earlier chat'), sessionId: legacySession || null, transcript: old, updated: Date.now() }] : [];
  }
  S.chats.sort((a, b) => b.updated - a.updated);
  S.run = null;
  // reopen what was open last time: that chat, or a new empty chat if you had started one (older versions: the latest chat)
  const open = store.get(openChatKey(), undefined);
  selectChat(open === null ? null : (S.chats.find((c) => c.id === open) || S.chats[0] || null));
}
const openChatKey = () => 'chatOpen:' + (S.root || '').toLowerCase();
function saveChats() { store.set(chatsKey(), S.chats.map((c) => ({ ...c, transcript: c.transcript.slice(-80) }))); }
const titleFrom = (t) => { t = (t || '').replace(/\s+/g, ' ').trim(); return t.length > 48 ? t.slice(0, 46) + '…' : t || 'New chat'; };
function newChat() {
  if (S.run) return toast(aiName() + ' is still working…');
  selectChat(null); focusClaude();
}
function selectChat(c) {
  if (S.run) return toast(aiName() + ' is still working…');
  S.chat = c;
  if (S.root) store.set(openChatKey(), c ? c.id : null);
  $('chatTitle').textContent = c ? c.title : aiName();
  updateUsageChip();
  chatEl.innerHTML = '';
  if (!c || !c.transcript.length) chatEmpty();
  else for (const m of c.transcript) {
    if (m.role === 'user') addUser(m.text, m.attached);
    else { const b = newAssistant(); for (const p of m.parts || []) p.type === 'text' ? addText(b, p.text) : addToolChip(b, p.label, p.status); if (m.meta) addMeta(b, m.meta, m.metaTitle); }
  }
  chatEl.scrollTop = chatEl.scrollHeight;
  $('quick').classList.toggle('hidden', !!(c && c.transcript.length));
  renderChatList();
}
function renderChatList() {
  const el = $('chatList'); el.innerHTML = '';
  const bar = document.createElement('div'); bar.className = 'chat-actions';
  bar.innerHTML = '<button class="pill" data-a="new">✎ New chat</button>' + (S.chats.length ? '<button class="pill danger" data-a="all">Delete all chats</button>' : '');
  bar.querySelector('[data-a=new]').onclick = () => { newChat(); setDock(true); };
  const all = bar.querySelector('[data-a=all]'); if (all) all.onclick = () => deleteAllChats();
  el.appendChild(bar);
  if (!S.chats.length) { el.insertAdjacentHTML('beforeend', '<div class="empty-note">No chats yet. Ask ' + aiName() + ' something below the editor.</div>'); return; }
  for (const c of S.chats) {
    const d = document.createElement('div'); d.className = 'chat-item' + (c === S.chat ? ' active' : '');
    d.innerHTML = `<div class="ct">${esc(c.title)}</div><div class="cd"><span>${new Date(c.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span><button class="del" title="Delete chat">✕</button></div>`;
    d.onclick = () => { selectChat(c); setDock(true); };
    d.querySelector('.del').onclick = async (e) => {
      e.stopPropagation();
      if (!(await ask(`Delete the chat “${c.title}”?`, '', { input: false }))) return;
      S.chats = S.chats.filter((x) => x !== c); saveChats();
      if (S.chat === c) selectChat(S.chats[0] || null); else renderChatList();
    };
    el.appendChild(d);
  }
}
function chatEmpty() {
  chatEl.innerHTML = `<div class="chat-empty" title="In Edit mode ${aiName()} changes files directly (Ctrl+Z undoes). Ask mode only answers.">Ask ${aiName()} to write, fix or explain your document (LaTeX, Markdown, Quarto or R code). It sees the open file, your selection and compile errors (<b>Ctrl+L</b>).</div>`;
}
$('btnNewChat').onclick = newChat;
// Clear chat: delete the open conversation and start a new one (Folio's copy only; your files are not touched)
async function clearChat() {
  if (S.run) return toast(aiName() + ' is still working…');
  const c = S.chat;
  if (!c || !c.transcript.length) { selectChat(null); return toast('This chat is already empty.', 2000); }
  if (!(await ask(`Clear this chat?\n\n“${c.title}” is deleted from your chats and a new, empty chat starts. Your files are not changed.`, '', { input: false }))) return;
  S.chats = S.chats.filter((x) => x !== c); saveChats();
  selectChat(null); renderChatList();
  toast('Chat cleared.', 2000);
}
async function deleteAllChats() {
  if (S.run) return toast(aiName() + ' is still working…');
  if (!S.chats.length) return;
  if (!(await ask(`Delete ${S.chats.length === 1 ? 'the only chat' : `all ${S.chats.length} chats`} of this project?\n\nThis cannot be undone. Your files are not changed.`, '', { input: false }))) return;
  S.chats = []; saveChats();
  selectChat(null); renderChatList();
  toast('All chats deleted.', 2000);
}
$('btnClearChat').onclick = () => clearChat();

// dock (conversation area under the editor)
function setDock(open) {
  $('dock').classList.toggle('collapsed', !open);
  $('dockSplitter').classList.toggle('hidden', !open || document.body.classList.contains('claude-side'));
  store.set('dockCollapsed', !open);
  if (open && window.applyDock) window.applyDock();
}
$('btnDockToggle').onclick = () => setDock($('dock').classList.contains('collapsed'));
$('dockHead').ondblclick = (e) => { if (!e.target.closest('button')) setDock($('dock').classList.contains('collapsed')); };
setDock(!store.get('dockCollapsed', false));
function focusClaude() { setDock(true); $('prompt').focus(); }

function editorContext() {
  const ctx = {};
  if (S.active) {
    ctx.file = S.active.path;
    const sel = editor.getSelection();
    ctx.line = editor.getPosition()?.lineNumber;
    if (sel && !sel.isEmpty()) { ctx.selection = S.active.model.getValueInRange(sel); ctx.selFrom = sel.startLineNumber; ctx.selTo = sel.endLineNumber; }
  }
  const errs = ((S.lastCompile && S.lastCompile.items) || []).filter((x) => x.type === 'error');
  if (errs.length) ctx.errors = errs.slice(0, 12);
  return ctx;
}
function updateCtxLine() {
  const c = editorContext(); const chips = [];
  for (const [i, a] of S.attach.entries()) chips.push(`<span class="chip att${a.uploading ? ' up' : ''}" title="${esc(a.rel || a.name)}">${a.image ? '🖼' : '📎'} ${esc(a.name)}${a.uploading ? ' …' : `<button class="chip-x" data-i="${i}" title="Remove">×</button>`}</span>`);
  if (c.file) chips.push(`<span class="chip">📄 ${esc(c.file.split('/').pop())}${c.line ? ' · L' + c.line : ''}</span>`);
  if (c.selection) chips.push(`<span class="chip">✂ lines ${c.selFrom}–${c.selTo}</span>`);
  if (c.errors) chips.push(`<span class="chip err">${c.errors.length} compile error${c.errors.length > 1 ? 's' : ''}</span>`);
  $('ctxLine').innerHTML = chips.join('');
  $('ctxLine').querySelectorAll('.chip-x').forEach((b) => b.onclick = () => { S.attach.splice(Number(b.dataset.i), 1); updateCtxLine(); });
}
// ---- attachments for Claude: saved to <project>/attachments, then named in the prompt so Claude reads them
const IMG_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;
async function attachFiles(files) {
  if (!S.root) return toast('Open a project first');
  for (const f of files) {
    const d = new Date(), p2 = (n) => String(n).padStart(2, '0'); // pasted screenshots get a local date-time name
    const name = f.name && f.name !== 'image.png' ? f.name : `screenshot-${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.png`;
    const a = { name, uploading: true, image: IMG_RE.test(name) };
    S.attach.push(a); updateCtxLine();
    try {
      const r = await fetch(`/api/upload?root=${encodeURIComponent(S.root)}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Token': TOKEN }, body: f });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Upload failed');
      Object.assign(a, { uploading: false, rel: j.rel, name: j.name, text: j.text });
    } catch (e) { S.attach.splice(S.attach.indexOf(a), 1); toast(`Could not attach ${name}: ${e.message}`, 5000); }
    updateCtxLine();
  }
  refreshTree();
  $('prompt').focus();
}
$('btnAttach').onclick = () => $('fileInput').click();
$('fileInput').onchange = (e) => { attachFiles([...e.target.files]); e.target.value = ''; };
// paste a screenshot (or copied files) into the message box
$('prompt').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); attachFiles(files); }
});
// drag files onto the Claude panel
for (const zone of [$('dock'), document.querySelector('.composer-wrap')]) {
  zone.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); document.querySelector('.composer').classList.add('drop'); } });
  zone.addEventListener('dragleave', (e) => { if (!zone.contains(e.relatedTarget)) document.querySelector('.composer').classList.remove('drop'); });
  zone.addEventListener('drop', (e) => {
    document.querySelector('.composer').classList.remove('drop');
    if (e.dataTransfer?.files?.length) { e.preventDefault(); attachFiles([...e.dataTransfer.files]); }
  });
}
function buildPrompt(text, ctx, mode) {
  const parts = ['<editor_context>'];
  { const ct = compileTarget(); if (ct) parts.push(`Document being compiled: ${ct}`); if (S.main && S.main !== ct) parts.push(`Project main file: ${S.main}`); }
  if (ctx.file) parts.push(`Open file: ${ctx.file}${ctx.line ? ` (cursor on line ${ctx.line})` : ''}`);
  if (ctx.selection) parts.push(`Selected text in ${ctx.file} (lines ${ctx.selFrom}-${ctx.selTo}):\n"""\n${ctx.selection.slice(0, 20000)}\n"""`);
  if (ctx.errors) parts.push('Latest compile errors:\n' + ctx.errors.map((e) => `- ${e.file || ''}${e.line ? ':' + e.line : ''}: ${e.message}${e.context ? '\n  ' + e.context.replace(/\n/g, '\n  ') : ''}`).join('\n'));
  if (ctx.attach && ctx.attach.length) parts.push('The user attached these files (saved in the project folder). Read them with the Read tool before answering:\n' +
    ctx.attach.map((a) => `- ${a.rel}${a.text ? ` (text version for reading: ${a.text})` : ''}${a.image ? ' (image)' : ''}`).join('\n') +
    '\nImages saved there can also be used in the document, e.g. \\includegraphics{' + (ctx.attach.find((a) => a.image) || { rel: 'attachments/figure.png' }).rel + '} or ![](' + (ctx.attach.find((a) => a.image) || { rel: 'attachments/figure.png' }).rel + ').');
  if (mode === 'ask') parts.push('Mode: ASK ONLY. Do not modify files; answer in chat.');
  parts.push('</editor_context>', '', text);
  return parts.join('\n');
}

const QUICK = {
  fix: () => ['Fix the compile errors listed in the context. Edit the files directly, then briefly say what was wrong.', 'edit'],
  explain: () => editorContext().selection ? ['Explain the selected code or text (LaTeX, Markdown or R): what it does and anything that could be improved. Do not edit files.', 'ask'] : null,
  polish: () => editorContext().selection ? ['Polish the writing of the selected text (clarity, grammar, flow) while keeping the meaning and all LaTeX/Markdown markup and R code intact. Replace it in the file.', 'edit'] : null,
  review: () => ['Review the whole document (start from the main file). List the most important issues — structure, clarity, LaTeX/Quarto/R best practices, consistency — briefly. Do not edit files yet.', 'ask'],
};
function quick(name) {
  if (!S.root) return toast('Open a document first');
  const q = QUICK[name]();
  if (!q) return toast('Select some text in the editor first');
  if (name === 'fix' && !editorContext().errors) return toast('No compile errors. Compile first.');
  sendToClaude(q[0], { forceMode: q[1] });
}
document.querySelectorAll('#quick button[data-q]').forEach((b) => b.onclick = () => quick(b.dataset.q));
// keep the quick buttons on one line: when the column is narrow, hide the last ones (Review, then Polish, ...) rather than
// wrapping onto a second row; the Reference folders button always stays
{
  const row = $('quick');
  const fitQuick = () => {
    const qs = [...row.querySelectorAll('button[data-q]')];
    qs.forEach((b) => { b.hidden = false; });
    for (let k = qs.length - 1; k > 0 && row.scrollWidth > row.clientWidth + 1; k--) qs[k].hidden = true;
  };
  new ResizeObserver(fitQuick).observe(row);
  window.fitQuick = fitQuick;
}
$('btnPlus').dataset.menuAnchor = '1';
$('btnPlus').onclick = () => popMenu($('btnPlus'), [
  ['Attach files or images…', () => $('fileInput').click(), { sub: 'or drag & drop / paste' }],
  '-',
  { label: 'Quick actions' },
  ['Fix compile errors', () => quick('fix')],
  ['Explain selection', () => quick('explain')],
  ['Polish selected writing', () => quick('polish')],
  ['Review the document', () => quick('review')],
  '-',
  [`Compile after ${aiName()} edits`, () => { S.claudeAutoCompile = !S.claudeAutoCompile; api('settings', { claudeAutoCompile: S.claudeAutoCompile }); }, { checked: S.claudeAutoCompile }],
  ['Reference folders…', () => setTimeout(refFoldersMenu, 0), { sub: (S.extra || []).length ? (S.extra.length + ' folder' + (S.extra.length > 1 ? 's' : '')) : 'Literature, data, results…' }],
  ['New chat', newChat],
], { above: true });

$('prompt').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('btnSend').click(); }
});
$('prompt').addEventListener('input', (e) => {
  e.target.style.height = 'auto'; e.target.style.height = Math.min(200, e.target.scrollHeight) + 'px';
  // typing "/" lists the commands
  const v = e.target.value;
  if (/^\/\w*$/.test(v)) {
    const hits = SLASH.filter((c) => c[0].startsWith(v.toLowerCase()));
    if (hits.length) popMenu($('prompt'), hits.map((c) => [c[0], () => { $('prompt').value = ''; $('prompt').style.height = ''; runSlash(c[0]); }, { sub: c[1] }]), { above: true });
    else closeMenus();
  } else if (document.querySelector('.menu.dyn') && /^\/?\w*$/.test(v) === false) closeMenus();
});
const SEND_SVG = '<svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const STOP_SVG = '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/></svg>';
$('btnSend').onclick = () => {
  if (S.run) return stopClaude();
  const text = $('prompt').value.trim();
  if (!text) return;
  if ((/^\/(model|effort)(\s|$)/i.test(text) || /^\/\w+$/.test(text)) && runSlash(text)) { $('prompt').value = ''; $('prompt').style.height = ''; closeMenus(); return; }
  if (!S.root) return toast('Open a document first');
  $('prompt').value = ''; $('prompt').style.height = '';
  sendToClaude(text);
};
function stopClaude() { if (S.run && S.run.id) api('claude-stop', { runId: S.run.id }); if (S.run) S.run.abort.abort(); }

function addUser(text, attached) {
  chatEl.querySelector('.chat-empty')?.remove();
  const d = document.createElement('div'); d.className = 'msg-user'; d.textContent = text;
  if (attached) { const a = document.createElement('div'); a.className = 'attached'; a.textContent = attached; d.appendChild(a); }
  chatEl.appendChild(d); chatEl.scrollTop = chatEl.scrollHeight;
}
function newAssistant() { const d = document.createElement('div'); d.className = 'msg-ai'; chatEl.appendChild(d); return d; }
function addText(box, text) { const d = document.createElement('div'); d.className = 'md'; d.innerHTML = md(text); box.appendChild(d); return d; }
function addToolChip(box, label, status = 'run') { const d = document.createElement('div'); d.className = 'tool ' + status; d.innerHTML = label; box.appendChild(d); return d; }
function addMeta(box, meta, title) { const d = document.createElement('div'); d.className = 'msg-meta'; d.textContent = meta; if (title) d.title = title; box.appendChild(d); }

// ---- token use (like the Claude Code terminal): a live counter while it works, a line under each reply, a total per chat, /usage
const fmtTok = (n) => (n < 1000 ? String(Math.round(n)) : n < 1e6 ? (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '') + 'k' : (n / 1e6).toFixed(n < 1e7 ? 2 : 1).replace(/\.?0+$/, '') + 'M');
const fmtNum = (n) => Math.round(n || 0).toLocaleString('en-GB');
const fmtUsd = (x) => '$' + (x < 0.01 ? x.toFixed(4) : x.toFixed(2));
const pctOf = (a, b) => (b ? Math.max(a ? 1 : 0, Math.round((a / b) * 100)) : 0);
// the token figures of one reply, from the result event (Claude: usage + modelUsage incl. sub-agents; Codex: usage only)
function replyUsage(ev, live) {
  const u = ev.usage; if (!u) return null;
  const r = { newIn: u.input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0,
    out: u.output_tokens || 0, think: (u.output_tokens_details || {}).thinking_tokens || 0, cost: ev.total_cost_usd || 0, ctx: live.ctx || 0, ctxMax: 0, sub: 0 };
  r.in = r.newIn + r.cacheRead + r.cacheWrite;
  if (ev.modelUsage) {
    let all = 0, out = 0, main = null;
    for (const x of Object.values(ev.modelUsage)) {
      const i = (x.inputTokens || 0) + (x.cacheReadInputTokens || 0) + (x.cacheCreationInputTokens || 0);
      all += i; out += x.outputTokens || 0;
      if (!main || i > main.i) main = { i, w: x.contextWindow || 0 };
    }
    if (all > r.in) { r.sub = all - r.in; r.in = all; r.out = Math.max(r.out, out); }   // helpers / sub-agents used tokens too
    r.ctxMax = main ? main.w : 0;
  }
  return r;
}
function replyMeta(r) {
  const short = (r.ctx && r.ctxMax ? `context ${pctOf(r.ctx, r.ctxMax)}% · ` : '') + `${fmtTok(r.out)} tokens written`;
  const lines = ['Tokens for this reply',
    `Read (re-reading the conversation, mostly from cache): ${fmtNum(r.in)}` + (r.cacheRead || r.cacheWrite ? ` (${fmtNum(r.newIn)} new, ${fmtNum(r.cacheRead)} from cache${r.cacheWrite ? `, ${fmtNum(r.cacheWrite)} saved to cache` : ''})` : '') + (r.sub ? `, incl. ${fmtNum(r.sub)} by helper tasks` : ''),
    `Written: ${fmtNum(r.out)}` + (r.think ? ` (of which thinking ${fmtNum(r.think)})` : '')];
  if (r.ctx && r.ctxMax) lines.push(`Conversation now fills ${fmtNum(r.ctx)} of ${fmtNum(r.ctxMax)} tokens of the model's context (${pctOf(r.ctx, r.ctxMax)}%)`);
  if (r.cost) lines.push(`At API prices: about ${fmtUsd(r.cost)} (a Claude Pro/Max plan is not charged per token; it counts towards the plan's limits)`);
  lines.push('Type /usage for the whole chat and your plan limits.');
  return { short, title: lines.join('\n') };
}
// Claude Code reports how much of the plan's 5-hour and weekly limits is used
const rateName = { five_hour: '5-hour limit', seven_day: 'Weekly limit', seven_day_opus: 'Weekly limit (Opus)', seven_day_sonnet: 'Weekly limit (Sonnet)' };
function noteRate(info) {
  if (!info) return;
  const rate = { at: Date.now(), windows: info.unifiedWindows || (info.rateLimitType ? { [info.rateLimitType]: { utilization: info.utilization, resetsAt: info.resetsAt, status: info.status } } : {}), status: info.status, type: info.rateLimitType };
  store.set('claudeRate', rate); S.rate = rate;
  const w = rate.windows[info.rateLimitType] || {};
  if (/warning|rejected/.test(info.status || '') && w.utilization != null) {
    const key = info.rateLimitType + ':' + (info.surpassedThreshold || '') + ':' + (w.resetsAt || '');
    if (S.rateWarned !== key) { S.rateWarned = key; toast(`You have used ${Math.round(w.utilization * 100)}% of your Claude ${(rateName[info.rateLimitType] || 'limit').toLowerCase()}${w.resetsAt ? ' (resets ' + whenReset(w.resetsAt) + ')' : ''}. Type /usage for details.`, 9000); }
  }
  updateUsageChip();
}
const whenReset = (sec) => { const d = new Date(sec * 1000); const same = d.toDateString() === new Date().toDateString(); return d.toLocaleString([], same ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' }); };
function rateLines() {
  const r = S.rate || store.get('claudeRate', null);
  if (!r || !r.windows || !Object.keys(r.windows).length) return [];
  const out = [`Your Claude plan (as of ${new Date(r.at).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}):`];
  for (const [k, w] of Object.entries(r.windows)) if (w && w.utilization != null) out.push(`• ${rateName[k] || k}: ${Math.round(w.utilization * 100)}% used` + (w.resetsAt ? `, resets ${whenReset(w.resetsAt)}` : ''));
  return out;
}
function addChatUsage(chat, r, provider) {
  const u = chat.usage || (chat.usage = { in: 0, out: 0, cost: 0, replies: 0, ctx: 0, ctxMax: 0 });
  u.in += r.in; u.out += r.out; u.cost += r.cost || 0; u.replies++; u.provider = provider;
  u.cached = (u.cached || 0) + (r.cacheRead || 0); u.split = (u.split || 0) + r.in;   // how much of the reading came from the cache
  if (r.ctx) { u.ctx = r.ctx; u.ctxMax = r.ctxMax || u.ctxMax; }
}
function updateUsageChip() {
  const b = $('usageChip'); if (!b) return;
  const u = S.chat && S.chat.usage;
  if (!u || !u.replies) { b.classList.add('hidden'); return; }
  const ctxPct = u.ctx && u.ctxMax ? pctOf(u.ctx, u.ctxMax) : 0;
  b.textContent = (ctxPct ? `${ctxPct}% context · ` : '') + `${fmtTok(u.out)} written`;
  const r = S.rate || store.get('claudeRate', null);
  const planHigh = r && r.windows && Object.values(r.windows).some((w) => w && w.utilization >= 0.8);
  b.classList.toggle('warn', ctxPct >= 80 || (u.provider !== 'codex' && !!planHigh));
  b.title = [...(ctxPct ? [`Context: the conversation fills ${fmtNum(u.ctx)} of ${fmtNum(u.ctxMax)} tokens of the model's working memory (${ctxPct}%)${ctxPct >= 80 ? '. Start a new chat soon.' : ''}`] : []),
    `Written by ${u.provider === 'codex' ? 'Codex' : 'Claude'} in this chat: ${fmtNum(u.out)} tokens in ${u.replies} repl${u.replies > 1 ? 'ies' : 'y'}`,
    ...(u.provider !== 'codex' ? rateLines() : []), 'Click for details (or type /usage).'].join('\n');
  b.classList.remove('hidden');
}
async function showUsage() {
  const u = S.chat && S.chat.usage;
  const lines = [];
  if (u && u.replies) {
    lines.push(`This chat (${u.provider === 'codex' ? 'Codex' : 'Claude'}), ${u.replies} repl${u.replies > 1 ? 'ies' : 'y'}:`,
      ...(u.ctx && u.ctxMax ? [`• Context: ${fmtNum(u.ctx)} of ${fmtNum(u.ctxMax)} tokens (${pctOf(u.ctx, u.ctxMax)}%)`,
        '  (how much of the model’s working memory the conversation fills; start a new chat when it gets high)'] : []),
      `• Tokens written: ${fmtNum(u.out)}`,
      `• Tokens read in total: ${fmtNum(u.in)}` + (u.split ? ` (${Math.round((u.cached / u.split) * 100)}% from cache)` : ''),
      '  (every step re-reads the whole conversation, so this adds up quickly; cached reading is fast and counts much less towards your plan)');
    if (u.cost) lines.push(`• At API prices: about ${fmtUsd(u.cost)} (not charged per token on a Claude Pro/Max plan)`);
  } else lines.push('No replies in this chat yet.');
  const rl = rateLines();
  if (rl.length) lines.push('', ...rl);
  else if (S.provider === 'claude') lines.push('', 'Your plan limits appear here after the first reply from Claude.');
  if (S.provider === 'codex') lines.push('', 'Codex does not report plan limits to Folio; run /status in Codex in a terminal for those.');
  const cancel = $('modalCancel'); cancel.classList.add('hidden');
  await ask(lines.join('\n'), '', { input: false });
  cancel.classList.remove('hidden');
}
$('usageChip').onclick = () => showUsage();

async function sendToClaude(text, { forceMode } = {}) {
  if (S.run) return toast(aiName() + ' is still working…');
  await saveAll();
  setDock(true);
  if (S.attach.some((a) => a.uploading)) return toast('Wait for the attachments to finish uploading');
  const ctx = editorContext();
  ctx.attach = S.attach.slice(); S.attach = []; updateCtxLine();
  const mode = forceMode || S.mode;
  const prompt = buildPrompt(text, ctx, mode);
  const attached = [...ctx.attach.map((a) => `${a.image ? '🖼' : '📎'} ${a.name}`), ctx.file && `📄 ${ctx.file}`, ctx.selection && `✂ ${ctx.selTo - ctx.selFrom + 1} lines`, ctx.errors && `${ctx.errors.length} errors`].filter(Boolean).join(' · ');
  if (!S.chat) {
    S.chat = { id: crypto.randomUUID(), title: titleFrom(text), sessionId: null, transcript: [], updated: Date.now() };
    S.chats.unshift(S.chat); $('chatTitle').textContent = S.chat.title;
    store.set(openChatKey(), S.chat.id);
  }
  const chat = S.chat;
  const provider = S.provider;   // 'claude' or 'codex': a chat's session only continues with the assistant that started it
  chat.updated = Date.now();
  $('quick').classList.add('hidden');
  addUser(text, attached);
  const tEntry = { role: 'assistant', parts: [] };
  chat.transcript.push({ role: 'user', text, attached }, tEntry);
  saveChats(); renderChatList();

  const box = newAssistant();
  const thinking = document.createElement('div'); thinking.className = 'thinking'; thinking.textContent = aiName() + ' is thinking…'; box.appendChild(thinking);
  const abort = new AbortController();
  S.run = { id: null, abort };
  $('btnSend').innerHTML = STOP_SVG; $('btnSend').classList.add('busy'); $('btnSend').title = 'Stop';
  if (mode === 'edit') editor.updateOptions({ readOnly: true, readOnlyMessage: { value: aiName() + ' is editing files. Wait for it to finish or press Stop.' } });

  const tools = new Map();
  const blockText = new Map();
  const edited = new Set();
  let baseId = null;   // History snapshot taken just before Claude started (used by the review card)
  let renderPending = null;
  const scroll = () => { if (chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 140) chatEl.scrollTop = chatEl.scrollHeight; };
  const toolLabel = (name, input = {}) => {
    const f = input.file_path || input.path || input.notebook_path;
    const what = f ? esc(toRel(f)) : input.command ? `<code>${esc(String(input.command).slice(0, 80))}</code>` : input.pattern ? esc(input.pattern) : input.query ? esc(input.query) : input.url ? esc(input.url) : '';
    const verb = { Edit: 'Edited', MultiEdit: 'Edited', Write: 'Wrote', Read: 'Read', Bash: 'Ran', Glob: 'Searched files', Grep: 'Searched', WebSearch: 'Web search', WebFetch: 'Fetched', TodoWrite: 'Planned', Task: 'Sub-task' }[name] || name;
    return `<span class="tname">${esc(verb)}</span> ${what}`;
  };
  const setSession = (id) => { if (id && (id !== chat.sessionId || chat.provider !== provider)) { chat.sessionId = id; chat.provider = provider; saveChats(); } };

  let gotResult = false;
  // live counter in the panel header, as in the terminal: time and tokens written so far
  const live = { out: 0, cur: 0, ctx: 0, t0: Date.now() };
  const showLive = () => { $('runStats').textContent = `${Math.round((Date.now() - live.t0) / 1000)}s` + (live.out + live.cur ? ` · ↓ ${fmtTok(live.out + live.cur)} tokens` : ''); };
  $('runStats').classList.remove('hidden'); showLive();
  const liveTimer = setInterval(showLive, 1000);
  try {
    const res = await fetch('/api/claude', {
      method: 'POST', signal: abort.signal, headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
      body: JSON.stringify({ root: S.root, prompt, sessionId: (chat.provider || 'claude') === provider ? chat.sessionId : null, model: provider === 'codex' ? S.codexModel : S.model, effort: provider === 'codex' ? S.codexEffort : S.claudeEffort, mode, provider }),
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || 'Request failed');
    const reader = res.body.getReader(); const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (!chunk.startsWith('data: ')) continue;
        let ev; try { ev = JSON.parse(chunk.slice(6)); } catch { continue; }
        handle(ev);
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      const d = document.createElement('div'); d.className = 'msg-error';
      d.textContent = /network|failed to fetch|load failed/i.test(e.message)
        ? 'The connection was interrupted (for example, the laptop went to sleep), so this reply stopped. Send your message again; the conversation continues where it was.'
        : e.message;
      box.appendChild(d);
      if (/network|failed to fetch/i.test(e.message)) checkConn();
    }
    else addMeta(box, 'Stopped.');
  }

  function handle(ev) {
    if (ev.type === 'app_run') { S.run.id = ev.runId; baseId = ev.baseId || null; return; }
    if (ev.type === 'app_status') { box.appendChild(thinking); thinking.textContent = ev.text; scroll(); return; }
    if (ev.type === 'system' && ev.subtype === 'init') { setSession(ev.session_id); return; }
    if (ev.type === 'rate_limit_event') { noteRate(ev.rate_limit_info); return; }
    if (ev.parent_tool_use_id) return;
    if (ev.type === 'stream_event') {
      const e = ev.event;
      if (e.type === 'content_block_start') {
        if (e.content_block.type === 'text') { thinking.remove(); const el = addText(box, ''); blockText.set(e.index, { el, text: '' }); }
        else if (e.content_block.type === 'thinking') { thinking.textContent = aiName() + ' is thinking…'; box.appendChild(thinking); }
        else if (e.content_block.type === 'tool_use') { thinking.remove(); tools.set(e.content_block.id, { el: addToolChip(box, toolLabel(e.content_block.name)), name: e.content_block.name }); }
      } else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
        const b = blockText.get(e.index); if (!b) return;
        b.text += e.delta.text;
        if (!renderPending) renderPending = requestAnimationFrame(() => { renderPending = null; for (const x of blockText.values()) x.el.innerHTML = md(x.text); scroll(); });
      } else if (e.type === 'message_start') {
        blockText.clear();
        const u = (e.message && e.message.usage) || {};
        live.out += live.cur; live.cur = u.output_tokens || 0;
        live.ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + live.cur;
        showLive();
      } else if (e.type === 'message_delta' && e.usage) {
        const u = e.usage;
        live.cur = u.output_tokens || live.cur;
        const inp = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        if (inp) live.ctx = inp + live.cur;
        showLive();
      }
      return;
    }
    if (ev.type === 'assistant') {
      for (const c of ev.message.content || []) {
        if (c.type === 'text') tEntry.parts.push({ type: 'text', text: c.text });
        if (c.type === 'tool_use') {
          let t = tools.get(c.id);
          if (!t) { thinking.remove(); t = { el: addToolChip(box, ''), name: c.name }; tools.set(c.id, t); }
          t.el.innerHTML = toolLabel(c.name, c.input);
          if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(c.name) && c.input.file_path) t.file = toRel(c.input.file_path);
        }
      }
      scroll(); return;
    }
    if (ev.type === 'user') {
      const content = ev.message && Array.isArray(ev.message.content) ? ev.message.content : [];
      for (const c of content) {
        if (c.type !== 'tool_result') continue;
        const t = tools.get(c.tool_use_id); if (!t) continue;
        t.el.className = 'tool ' + (c.is_error ? 'err' : 'done');
        if (c.is_error) t.el.title = typeof c.content === 'string' ? c.content : JSON.stringify(c.content);
        tEntry.parts.push({ type: 'tool', label: t.el.innerHTML, status: c.is_error ? 'err' : 'done' });
        if (t.file && !c.is_error) { edited.add(t.file); onClaudeEdited(t.file); }
      }
      box.appendChild(thinking); thinking.textContent = 'Working…';
      scroll(); return;
    }
    if (ev.type === 'result') {
      gotResult = true; thinking.remove(); setSession(ev.session_id);
      if (ev.is_error || ev.subtype !== 'success') { const d = document.createElement('div'); d.className = 'msg-error'; d.textContent = ev.result || ev.subtype || (aiName() + ' returned an error'); box.appendChild(d); }
      const ru = replyUsage(ev, live);
      const rm = ru ? replyMeta(ru) : null;
      const meta = `${(ev.duration_ms / 1000).toFixed(1)}s${rm ? ' · ' + rm.short : ''}${edited.size ? ` · changed ${[...edited].join(', ')}` : ''}`;
      addMeta(box, meta, rm && rm.title); tEntry.meta = meta; if (rm) tEntry.metaTitle = rm.title;
      if (ru) { addChatUsage(chat, ru, provider); if (S.chat === chat) updateUsageChip(); }
      return;
    }
    if (ev.type === 'app_error') {
      thinking.remove();
      let msg = ev.error;
      if (/session|No conversation found/i.test(msg) && chat.sessionId) msg += '\n\nThis conversation could not be resumed. Start a new chat and try again.';
      const d = document.createElement('div'); d.className = 'msg-error'; d.textContent = msg; box.appendChild(d);
    }
  }

  thinking.remove();
  clearInterval(liveTimer); $('runStats').classList.add('hidden');
  if (!gotResult && !box.querySelector('.msg-error') && !abort.signal.aborted && !box.textContent.trim()) {
    const d = document.createElement('div'); d.className = 'msg-error'; d.textContent = (S.provider === 'codex' ? 'Codex ended without a reply. Check that `codex` works in a terminal (run `codex` once to sign in).' : 'Claude ended without a reply. Check that `claude` works in a terminal (run `claude` once to sign in).'); box.appendChild(d);
  }
  S.run = null;
  editor.updateOptions({ readOnly: false });
  $('btnSend').innerHTML = SEND_SVG; $('btnSend').classList.remove('busy'); $('btnSend').title = 'Send (Enter)';
  chat.updated = Date.now(); saveChats(); renderChatList();
  if (edited.size) {
    await refreshTree();
    for (const f of edited) { const t = S.tabs.find((x) => samePath(x.path, f)); if (t) await reloadFromDisk(t, { highlight: true }); }
    if (mode === 'edit' && baseId && !abort.signal.aborted) addReviewCard(box, [...edited], baseId).catch(() => {});
    if (S.claudeAutoCompile && [...edited].some((f) => /\.(tex|bib|sty|cls)$/i.test(f))) compile();
  }
}
async function onClaudeEdited(file) {
  let t = S.tabs.find((x) => samePath(x.path, file));
  if (t) await reloadFromDisk(t, { highlight: true });
  else if (/\.(tex|bib)$/i.test(file) && S.tabs.length < 12) t = await openTab(file);
  if (t && S.active !== t) activate(t);
}

// minimal markdown renderer
function md(src) {
  const blocks = [];
  src = src.replace(/```([\w+-]*)\n?([\s\S]*?)(```|$)/g, (_, lang, code) => { blocks.push({ lang, code: code.replace(/\n$/, '') }); return `\u0000${blocks.length - 1}\u0000`; });
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = []; let list = null; let para = [];
  const flushPara = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.t}>` + list.items.map((x) => `<li>${inline(x)}</li>`).join('') + `</${list.t}>`); list = null; } };
  for (const line of src.split('\n')) {
    const cb = line.match(/^\u0000(\d+)\u0000$/);
    if (cb) { flushPara(); flushList(); const b = blocks[+cb[1]]; out.push(`<div class="codeblock"><div class="cb-head"><span>${esc(b.lang || 'code')}</span><span class="tb-spacer"></span><button data-act="copy">Copy</button><button data-act="insert">Insert at cursor</button></div><pre><code>${esc(b.code)}</code></pre></div>`); continue; }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) { flushPara(); flushList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    const li = line.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.*)/);
    if (li) { flushPara(); const t = li[1] ? 'ul' : 'ol'; if (!list || list.t !== t) { flushList(); list = { t, items: [] }; } list.items.push(li[3]); continue; }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (list && /^\s{2,}/.test(line)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
    flushList(); para.push(line);
  }
  flushPara(); flushList();
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => `<pre><code>${esc(blocks[+i].code)}</code></pre>`);
}
// code block buttons (delegated, so they work while text is still streaming)
chatEl.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const code = b.closest('.codeblock').querySelector('code').textContent;
  if (b.dataset.act === 'copy') { navigator.clipboard.writeText(code); toast('Copied', 1200); }
  else {
    if (!S.active) return toast('Open a file first');
    if (S.run) return toast('Wait for ' + aiName() + ' to finish');
    editor.executeEdits('claude-insert', [{ range: editor.getSelection(), text: code, forceMoveMarkers: true }]); editor.focus();
  }
});

// ------------------------------------------------------------------ splitters
document.querySelectorAll('.splitter').forEach((sp) => {
  const target = $(sp.dataset.target); const rev = !!sp.dataset.rev;
  const saved = store.get('w2:' + sp.dataset.target); if (saved) target.style.width = saved + 'px';
  sp.addEventListener('pointerdown', (e) => {
    e.preventDefault(); sp.setPointerCapture(e.pointerId); sp.classList.add('drag');
    const startX = e.clientX, startW = target.getBoundingClientRect().width;
    const minW = sp.dataset.target === 'claudeCol' ? 280 : 180;
    const move = (ev) => { target.style.width = Math.max(minW, Math.min(innerWidth * 0.7, startW + (rev ? startX - ev.clientX : ev.clientX - startX))) + 'px'; };
    sp.addEventListener('pointermove', move);
    sp.addEventListener('pointerup', () => { sp.classList.remove('drag'); sp.removeEventListener('pointermove', move); store.set('w2:' + sp.dataset.target, target.getBoundingClientRect().width); }, { once: true });
  });
});
{
  // Resize the Claude conversation: drag the line above it or its header bar ("✦ Claude").
  // The size is remembered as a share of the editor column (not in pixels), so it scales with the window and a small
  // window at start-up can never shrink it for good.
  const sp = $('dockSplitter'), dock = $('dock'), head = $('dockHead');
  const midH = () => $('middle').getBoundingClientRect().height;
  // keep about 6 editor lines visible: measure what the editor and the panel share now (toolbar and message box vary)
  const maxH = () => { const ed = $('editor').getBoundingClientRect().height, dh = dock.getBoundingClientRect().height; return Math.max(140, ed > 0 ? dh + ed - 150 : midH() - 230); };
  // the share covers Claude's whole area: conversation + quick buttons + message box (the message box alone is ~190 px,
  // so a share of the conversation only left the editor ~5 lines on a laptop screen). 'dockShare' replaces 'dockFrac'.
  const compH = () => { const c = document.querySelector('.composer-wrap'); return c && !document.body.classList.contains('claude-side') ? c.getBoundingClientRect().height : 0; };
  let frac = store.get('dockShare', 0.45);
  const applyDock = () => {
    if (document.body.classList.contains('claude-side') || dock.classList.contains('collapsed') || midH() < 200) return;
    const mx = maxH(); dock.style.height = Math.round(Math.max(Math.min(140, mx), Math.min(mx, frac * midH() - compH()))) + 'px';
  };
  window.applyDock = applyDock;
  applyDock();
  new ResizeObserver(applyDock).observe($('middle'));
  const startDrag = (el, e, threshold) => {
    if (e.button !== 0 || e.target.closest('button, select') || document.body.classList.contains('claude-side')) return;
    const startY = e.clientY, startH = dock.getBoundingClientRect().height;
    let dragging = false;
    const move = (ev) => {
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < threshold) return;
        dragging = true; try { el.setPointerCapture(e.pointerId); } catch {} document.body.classList.add('row-resizing');
        if (dock.classList.contains('collapsed')) setDock(true);
      }
      dock.style.height = Math.max(120, Math.min(maxH(), startH + startY - ev.clientY)) + 'px';
    };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
      document.body.classList.remove('row-resizing');
      if (dragging) { frac = Math.min(0.9, (dock.getBoundingClientRect().height + compH()) / midH()); store.set('dockShare', frac); }
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    if (!threshold) { e.preventDefault(); dragging = true; try { el.setPointerCapture(e.pointerId); } catch {} document.body.classList.add('row-resizing'); }
  };
  sp.addEventListener('pointerdown', (e) => startDrag(sp, e, 0));
  head.addEventListener('pointerdown', (e) => startDrag(head, e, 4));
}
// Claude below the editor (default) or in its own column beside it, with an adjustable width
function setClaudeSide(on) {
  const dock = $('dock'), comp = document.querySelector('.composer-wrap');
  document.body.classList.toggle('claude-side', on);
  if (on) { $('claudeCol').append(dock, comp); dock.style.height = ''; }
  else { $('middle').append(dock, comp); window.applyDock && window.applyDock(); }
  $('claudeCol').classList.toggle('hidden', !on); $('claudeSplit').classList.toggle('hidden', !on);
  $('dockSplitter').classList.toggle('hidden', on || dock.classList.contains('collapsed'));
  $('btnDockSide').title = on ? `Move ${aiName()} below the editor` : `Move ${aiName()} to its own column (beside the editor)`;
  $('btnDockSide').classList.toggle('on', on);
  store.set('claudeSide', on);
}
$('btnDockSide').onclick = () => { setClaudeSide(!document.body.classList.contains('claude-side')); fitColumns(); requestAnimationFrame(() => { fitColumns(); requestAnimationFrame(fitColumns); }); };
// keep the editor column usable (at least ~460px): shrink the PDF first, then the Claude column
function fitColumns() {
  const minEd = 460, mid = $('middle').getBoundingClientRect().width;
  if (mid >= minEd || mid === 0) return;
  let need = minEd - mid;
  const pdf = $('pdfCol'), cl = $('claudeCol');
  if (!pdf.classList.contains('hidden')) { const w = pdf.getBoundingClientRect().width, nw = Math.max(340, w - need); pdf.style.width = nw + 'px'; need -= w - nw; }
  if (need > 0 && document.body.classList.contains('claude-side')) { const w = cl.getBoundingClientRect().width; cl.style.width = Math.max(300, w - need) + 'px'; }
}
addEventListener('resize', () => fitColumns());
setClaudeSide(store.get('claudeSide', false));
setTimeout(fitColumns, 0);

// ================================================================== SPELL CHECKING
// Prose is extracted from LaTeX / Markdown (commands, maths, code, labels and citations are skipped), checked in a
// worker with Hunspell dictionaries, and shown as blue squiggles with quick fixes (Ctrl+. or right-click).
const SP = { on: state.settings.spellOn !== false, lang: state.settings.spellLang || 'en-GB', words: new Set(state.settings.spellWords || []),
  known: new Map(), pending: new Map(), seq: 0, ready: false, worker: null, timer: null };
function spellCall(msg) {
  return new Promise((res) => { const id = ++SP.seq; SP.pending.set(id, res); SP.worker.postMessage({ ...msg, id }); });
}
function startSpell() {
  if (!SP.worker) {
    SP.worker = new Worker('spell-worker.js');
    SP.worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'ready') { SP.ready = true; SP.known.clear(); scheduleSpell(0); return; }
      const cb = SP.pending.get(m.id); if (cb) { SP.pending.delete(m.id); cb(m); }
    };
  }
  SP.ready = false; SP.worker.postMessage({ type: 'load', lang: SP.lang });
}
const SPELL_SKIP_ENVS = /^(equation|align|gather|multline|flalign|alignat|eqnarray|displaymath|math|verbatim|lstlisting|minted|tikzpicture|axis|comment|filecontents|thebibliography)\*?$/;
const SPELL_SKIP_ARGS = 'ref|eqref|cref|Cref|autoref|pageref|nameref|vref|label|cite[a-zA-Z]*|nocite|usepackage|RequirePackage|documentclass|begin|end|input|include|includegraphics|includepdf|bibliography|bibliographystyle|addbibresource|url|href|newcommand|renewcommand|providecommand|newenvironment|DeclareMathOperator|setlength|setcounter|addtocounter|vspace|hspace|pagestyle|thispagestyle|graphicspath|hypersetup|definecolor|color|textcolor|usetikzlibrary|pgfplotsset|tikzset|newtheorem|numberwithin|journal|ead|JEL|fontsize|selectfont|multicolumn|multirow|cmidrule|column|arraystretch|geometry|sisetup|captionsetup';
// command + [options] + {arguments} + trailing [options] (e.g. \begin{table}[htbp])
const SKIP_ARG_RE = new RegExp(`\\\\(?:${SPELL_SKIP_ARGS})\\*?(?:\\s*\\[[^\\]]*\\])*(?:\\s*\\{[^{}]*\\})+(?:\\s*\\[[^\\]]*\\])*`, 'g');
const WORD_RE = /[A-Za-z][A-Za-z'’-]*[A-Za-z]/g;
function proseWords(model) {
  const lang = model.getLanguageId(), lines = model.getLinesContent(), out = [];
  const mask = (s, re) => s.replace(re, (m) => ' '.repeat(m.length));
  if (lang === 'latex') {
    let start = lines.findIndex((l) => /\\begin\{document\}/.test(l));
    if (start < 0) start = 0;
    let env = null, display = false;
    for (let i = start; i < lines.length; i++) {
      let s = lines[i];
      const c = s.search(/(^|[^\\])%/); if (c >= 0) s = s.slice(0, c + (s[c] === '%' ? 0 : 1)) + ' '.repeat(s.length - c - (s[c] === '%' ? 0 : 1));
      if (env) { if (new RegExp(`\\\\end\\{${env.replace('*', '\\*')}\\}`).test(s)) env = null; continue; }
      const b = s.match(/\\begin\{([a-zA-Z]+\*?)\}/);
      if (b && SPELL_SKIP_ENVS.test(b[1]) && !new RegExp(`\\\\end\\{${b[1].replace('*', '\\*')}\\}`).test(s)) { env = b[1]; continue; }
      if (display) { const e = s.search(/\\\]|\$\$/); if (e < 0) continue; s = ' '.repeat(e + 2) + s.slice(e + 2); display = false; }
      s = mask(s, /\$\$[^$]*\$\$|\$(?:\\.|[^$\\])*\$|\\\((?:.*?)\\\)|\\\[(?:.*?)\\\]/g);
      const open = s.search(/\\\[|\$\$/); if (open >= 0) { s = s.slice(0, open) + ' '.repeat(s.length - open); display = true; }
      s = mask(s, SKIP_ARG_RE);
      s = mask(s, /\\[a-zA-Z@]+\*?(?:\s*\[[^\]]*\])*/g); // command names and their [options]
      s = mask(s, /\\./g);
      for (const m of s.matchAll(WORD_RE)) out.push({ w: m[0], line: i + 1, col: m.index + 1 });
    }
  } else if (lang === 'markdown') {
    let i = 0, fence = null;
    if (/^---\s*$/.test(lines[0] || '')) { i = 1; while (i < lines.length && !/^(---|\.\.\.)\s*$/.test(lines[i])) i++; i++; }
    let display = false;
    for (; i < lines.length; i++) {
      let s = lines[i];
      const f = s.match(/^\s*(`{3,}|~{3,})/);
      if (f) { fence = fence ? (f[1][0] === fence ? null : fence) : f[1][0]; continue; }
      if (fence) continue;
      if (display) { if (/\$\$/.test(s)) display = false; continue; }
      if (/^\s*\$\$/.test(s) && !/\$\$.*\$\$/.test(s)) { display = true; continue; }
      s = mask(s, /`[^`]*`|\$\$[^$]*\$\$|\$(?:\\.|[^$\\])+\$|https?:\/\/\S+|\]\([^)]*\)|\{[^}]*\}|@[\w:.-]+|<[^>]+>|\\[a-zA-Z]+\*?/g);
      for (const m of s.matchAll(WORD_RE)) out.push({ w: m[0], line: i + 1, col: m.index + 1 });
    }
  }
  return out;
}
const scheduleSpell = (ms = 700) => { clearTimeout(SP.timer); SP.timer = setTimeout(runSpell, ms); };
async function runSpell() {
  const model = editor.getModel();
  if (!model) return;
  if (!SP.on || !SP.ready || !/^(latex|markdown)$/.test(model.getLanguageId())) { if (model) monaco.editor.setModelMarkers(model, 'spell', []); return; }
  const version = model.getVersionId();
  const words = proseWords(model).filter((x) => x.w.length > 1);
  const unknown = [...new Set(words.map((x) => x.w).filter((w) => !SP.known.has(w)))];
  for (let k = 0; k < unknown.length; k += 2000) {
    const chunk = unknown.slice(k, k + 2000);
    const r = await spellCall({ type: 'check', words: chunk });
    const bad = new Set(r.bad || []);
    for (const w of chunk) SP.known.set(w, !bad.has(w));
  }
  if (model.isDisposed() || model.getVersionId() !== version || editor.getModel() !== model) return scheduleSpell(300);
  const isOk = (w) => SP.known.get(w) !== false || SP.words.has(w) || SP.words.has(w.toLowerCase());
  const markers = [];
  for (const x of words) {
    if (isOk(x.w)) continue;
    markers.push({ severity: monaco.MarkerSeverity.Info, message: `“${x.w}”: possible spelling mistake (right-click or Ctrl+. for suggestions)`, source: 'spelling',
      startLineNumber: x.line, startColumn: x.col, endLineNumber: x.line, endColumn: x.col + x.w.length });
    if (markers.length >= 3000) break;
  }
  monaco.editor.setModelMarkers(model, 'spell', markers);
}
function addToDictionary(word) {
  SP.words.add(word); api('settings', { spellWords: [...SP.words] }); scheduleSpell(0);
  toast(`“${word}” added to your dictionary`, 2500);
}
monaco.editor.registerCommand('folio.addWord', (_a, word) => addToDictionary(word));
for (const lang of ['latex', 'markdown']) {
  monaco.languages.registerCodeActionProvider(lang, {
    async provideCodeActions(model, range, context) {
      const ms = context.markers.filter((m) => m.source === 'spelling');
      if (!ms.length || !SP.worker) return { actions: [], dispose() {} };
      const m = ms[0], word = model.getValueInRange(m);
      const { list = [] } = await spellCall({ type: 'suggest', word });
      const actions = list.map((s, i) => ({ title: `Change to “${s}”`, kind: 'quickfix', diagnostics: [m], isPreferred: i === 0,
        edit: { edits: [{ resource: model.uri, textEdit: { range: m, text: s }, versionId: model.getVersionId() }] } }));
      actions.push({ title: `Add “${word}” to dictionary`, kind: 'quickfix', diagnostics: [m], command: { id: 'folio.addWord', title: 'Add to dictionary', arguments: [word] } });
      return { actions, dispose() {} };
    },
  }, { providedCodeActionKinds: ['quickfix'] });
}
// right-click → "Spelling suggestions…" shows the suggestions in a small menu at the word
editor.addAction({
  id: 'folio.spellSuggest', label: 'Spelling suggestions…', contextMenuGroupId: '1_modification', contextMenuOrder: 0,
  precondition: null,
  run: async (ed) => {
    const model = ed.getModel(), pos = ed.getPosition();
    const mk = monaco.editor.getModelMarkers({ owner: 'spell', resource: model.uri }).find((m) => m.startLineNumber === pos.lineNumber && m.startColumn <= pos.column && m.endColumn >= pos.column);
    if (!mk) return toast(SP.on ? 'No spelling problem at the cursor' : 'Spell checking is off (Tools menu)');
    const word = model.getValueInRange(mk);
    const { list = [] } = await spellCall({ type: 'suggest', word });
    const p = ed.getScrolledVisiblePosition(pos), r = $('editor').getBoundingClientRect();
    const a = document.createElement('div'); a.style.cssText = `position:fixed;left:${r.left + p.left}px;top:${r.top + p.top + p.height}px;width:1px;height:1px`; document.body.appendChild(a);
    popMenu(a, [{ label: `Spelling: “${word}”` },
      ...(list.length ? list.map((s) => [s, () => { ed.executeEdits('spell', [{ range: mk, text: s }]); ed.focus(); }]) : [{ label: 'No suggestions' }]),
      '-', [`Add “${word}” to dictionary`, () => addToDictionary(word)]]);
    setTimeout(() => a.remove(), 100);
  },
});
editor.onDidChangeModelContent(() => scheduleSpell());
editor.onDidChangeModel(() => scheduleSpell(100));
if (SP.on) startSpell();
function setSpell(on, lang) {
  if (lang && lang !== SP.lang) { SP.lang = lang; api('settings', { spellLang: lang }); if (SP.worker) startSpell(); }
  SP.on = on; api('settings', { spellOn: on });
  if (on && !SP.worker) startSpell(); else scheduleSpell(0);
  toast(on ? `Spell checking on (${SP.lang === 'en-GB' ? 'English UK' : 'English US'})` : 'Spell checking off', 2500);
}

// ================================================================== PASTE / DROP A PICTURE INTO THE DOCUMENT
// Saved to figures/ and inserted as a figure (LaTeX) or an image (Markdown/Quarto), with the caption selected.
async function insertFigureFile(file) {
  if (!S.active || !S.root) return toast('Open a document first');
  const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
  const name = file.name && file.name !== 'image.png' ? file.name : `figure-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.png`;
  try {
    const r = await fetch(`/api/upload?root=${encodeURIComponent(S.root)}&dir=figures&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Token': TOKEN }, body: file });
    const j = await r.json(); if (!r.ok) throw new Error(j.error);
    // path relative to the folder of the main file (that is where LaTeX/Quarto look for it)
    const base = (S.main || S.active.path).split('/').slice(0, -1).join('/');
    const relp = base && j.rel.startsWith(base + '/') ? j.rel.slice(base.length + 1) : j.rel;
    const label = j.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').toLowerCase();
    const esc$ = (s) => s.replace(/[\\$}]/g, '\\$&');
    let snip;
    const lang = S.active.model.getLanguageId();
    if (lang === 'latex') snip = esc$(`\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{${relp}}\n  \\caption{`) + '${1:Caption}' + esc$(`}\n  \\label{fig:${label}}\n\\end{figure}\n`);
    else if (/\.qmd$/i.test(S.active.path)) snip = '![${1:Caption}](' + esc$(relp) + '){#fig-' + esc$(label) + ' width=80%}\n';
    else snip = '![${1:Caption}](' + esc$(relp) + ')\n';
    editor.focus();
    editor.getContribution('snippetController2').insert(snip);
    refreshTree();
    toast(`Picture saved as ${j.rel} and inserted. Type the caption.`, 4000);
  } catch (e) { toast('Could not insert the picture: ' + e.message, 5000); }
}
// Listen on window (capture) because the editor component handles paste/drop itself before they reach #editor.
const inEditorEl = (e) => e.target instanceof Node && $('editor').contains(e.target);
window.addEventListener('paste', (e) => {
  if (!inEditorEl(e)) return;
  const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
  if (!files.length || (e.clipboardData.getData('text/plain') || '').trim()) return; // normal text paste
  e.preventDefault(); e.stopImmediatePropagation();
  files.forEach((f) => insertFigureFile(f));
}, true);
window.addEventListener('dragover', (e) => { if (inEditorEl(e) && [...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) e.preventDefault(); }, true);
window.addEventListener('drop', (e) => {
  if (!inEditorEl(e)) return;
  const files = [...(e.dataTransfer?.files || [])].filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|pdf|eps|svg)$/i.test(f.name));
  if (!files.length) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const t = editor.getTargetAtClientPoint(e.clientX, e.clientY); if (t && t.position) editor.setPosition(t.position);
  files.forEach((f) => insertFigureFile(f));
}, true);

// ================================================================== WORD COUNT
const WC = { cache: new Map(), timer: null, last: null };
async function fileText(rel) {
  const t = S.tabs.find((x) => samePath(x.path, rel));
  if (t) return t.model.getValue();
  const c = WC.cache.get(rel);
  if (c && Date.now() - c.at < 15000) return c.text;
  try { const r = await api('read', { root: S.root, path: rel }); WC.cache.set(rel, { text: r.content, at: Date.now() }); return r.content; } catch { return ''; }
}
// the whole document: the main file plus files it \input / \include
async function documentText() {
  const main = compileTarget() || S.main || (S.active && S.active.path);
  if (!main) return { text: '', lang: 'plaintext' };
  const lang = langFor(main);
  if (lang !== 'latex') return { text: await fileText(main), lang };
  const seen = new Set();
  const dir = main.split('/').slice(0, -1).join('/');
  async function expand(rel, depth) {
    if (seen.has(rel.toLowerCase()) || depth > 8) return '';
    seen.add(rel.toLowerCase());
    let txt = (await fileText(rel)).replace(/(^|[^\\])%.*$/gm, '$1');
    const parts = []; let last = 0;
    for (const m of txt.matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)) {
      let f = (dir ? dir + '/' : '') + m[1].trim(); if (!/\.\w+$/.test(f)) f += '.tex';
      parts.push(txt.slice(last, m.index), await expand(f, depth + 1)); last = m.index + m[0].length;
    }
    parts.push(txt.slice(last));
    return parts.join('\n');
  }
  return { text: await expand(main, 0), lang };
}
function countStats(text, lang) {
  const st = { words: 0, chars: 0, abstract: 0, figures: 0, tables: 0, equations: 0, citations: 0, footnotes: 0, sections: 0 };
  const words = (s) => (s.match(/[A-Za-z0-9][A-Za-z0-9'’.\-]*/g) || []).filter((w) => /[A-Za-z0-9]/.test(w));
  let body = text;
  if (lang === 'latex') {
    body = body.replace(/(^|[^\\])%.*$/gm, '$1');
    const b = body.indexOf('\\begin{document}'); if (b >= 0) body = body.slice(b + 16);
    const e = body.indexOf('\\end{document}'); if (e >= 0) body = body.slice(0, e);
    st.figures = (body.match(/\\begin\{figure\*?\}/g) || []).length;
    st.tables = (body.match(/\\begin\{table\*?\}/g) || []).length;
    st.equations = (body.match(/\\begin\{(equation|align|gather|multline|eqnarray)\}/g) || []).length;
    st.footnotes = (body.match(/\\footnote\{/g) || []).length;
    st.sections = (body.match(/\\(chapter|section)\*?\{/g) || []).length;
    st.citations = new Set([...body.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((k) => k.trim()))).size;
    const strip = (s) => s
      .replace(/\\begin\{(equation|align|gather|multline|eqnarray|displaymath|tikzpicture|verbatim|lstlisting|thebibliography|tabular|tabularx)\*?\}[\s\S]*?\\end\{\1\*?\}/g, ' ')
      .replace(/\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])*\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g, ' ')
      .replace(new RegExp(`\\\\(?:${SPELL_SKIP_ARGS})\\*?(?:\\s*\\[[^\\]]*\\])*(?:\\s*\\{[^{}]*\\})+`, 'g'), ' ')
      .replace(/\\[a-zA-Z@]+\*?(?:\s*\[[^\]]*\])*/g, ' ').replace(/[{}~\\&]/g, ' ');
    const abs = body.match(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/);
    if (abs) st.abstract = words(strip(abs[1])).length;
    const t = strip(body);
    st.words = words(t).length; st.chars = t.replace(/\s+/g, '').length;
  } else {
    body = body.replace(/^---\s*\n[\s\S]*?\n(---|\.\.\.)\s*(\n|$)/, '');
    st.figures = (body.match(/#\|\s*label:\s*fig-|!\[[^\]]*\]\(/g) || []).length;
    st.tables = (body.match(/#\|\s*label:\s*tbl-|^\s*:\s+\S.*\{#tbl-/gm) || []).length;
    st.equations = (body.match(/\$\$[\s\S]*?\$\$/g) || []).length;
    st.citations = new Set([...body.matchAll(/(?:^|[\s\[;-])@([\w:.\-]+)/g)].map((m) => m[1]).filter((k) => !/^(fig|tbl|eq|sec)-/.test(k))).size;
    st.sections = (body.match(/^#{1,2}\s/gm) || []).length;
    const t = body.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ').replace(/`r [^`]*`/g, 'X').replace(/`[^`]*`/g, ' ')
      .replace(/\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\{[^}]*\}|<[^>]+>|https?:\/\/\S+|@[\w:.-]+/g, ' ')
      .replace(/[#*_>|=-]/g, ' ');
    st.words = words(t).length; st.chars = t.replace(/\s+/g, '').length;
  }
  return st;
}
async function updateWordCount() {
  if (!S.root || !S.active) return $('btnWords').classList.add('hidden');
  const { text, lang } = await documentText();
  if (!/^(latex|markdown)$/.test(lang)) return $('btnWords').classList.add('hidden');
  WC.last = countStats(text, lang); WC.lang = lang;
  const sel = editor.getSelection(), model = editor.getModel();
  const selText = sel && model && !sel.isEmpty() ? model.getValueInRange(sel) : '';
  WC.sel = selText ? countStats(lang === 'latex' ? '\\begin{document}' + selText + '\\end{document}' : selText, lang).words : 0;
  $('btnWords').textContent = (WC.sel ? `${WC.sel.toLocaleString()} of ` : '') + `${WC.last.words.toLocaleString()} words`;
  $('btnWords').classList.remove('hidden');
}
const scheduleWords = (ms = 1500) => { clearTimeout(WC.timer); WC.timer = setTimeout(updateWordCount, ms); };
editor.onDidChangeModelContent(() => scheduleWords());
editor.onDidChangeModel(() => scheduleWords(200));
editor.onDidChangeCursorSelection(() => scheduleWords(400));
$('btnWords').onclick = () => {
  const s = WC.last; if (!s) return;
  const pages = pdfV && pdfV.doc ? pdfV.doc.numPages : null;
  const row = (k, v) => v ? [[`${k}`, () => {}, { sub: String(v) }]] : [];
  popMenu($('btnWords'), [
    { label: 'Whole document' + (WC.lang === 'latex' ? ' (with \\input files)' : '') },
    ...row('Words', s.words.toLocaleString()), ...row('Selected words', WC.sel ? WC.sel.toLocaleString() : 0),
    ...row('Abstract words', s.abstract), ...row('Characters (no spaces)', s.chars.toLocaleString()),
    ...row('Pages (last PDF)', pages), ...row('Sections', s.sections), ...row('Figures', s.figures), ...row('Tables', s.tables),
    ...row('Numbered equations', s.equations), ...row('Footnotes', s.footnotes), ...row('Works cited', s.citations),
    '-', { label: 'Maths, code, tables and the bibliography are not counted' },
  ], { alignRight: true });
};

// ================================================================== HISTORY (snapshots)
async function renderHistory() {
  const el = $('historyList'); if (!S.root) return;
  el.innerHTML = '<div class="hist-top"><button class="btn hist-save" id="btnSnapNow">Save a snapshot now</button><div class="hist-note">Folio saves a snapshot when you open the project, compile, and before and after Claude or Codex edits. Click a file to compare it with today\'s version.</div></div><div class="hist-items"><div class="empty-note"><span class="spin"></span></div></div>';
  $('btnSnapNow').onclick = async () => {
    const label = await ask('Name this snapshot (optional):', 'Saved by me');
    if (label === null) return;
    await saveAll();
    const r = await api('snapshot', { root: S.root, label: label || 'Saved by me' });
    toast(r.snap ? 'Snapshot saved' : 'Nothing changed since the last snapshot', 2500); renderHistory();
  };
  let list;
  try { list = (await api('history', { root: S.root })).list; } catch (e) { el.querySelector('.hist-items').innerHTML = `<div class="empty-note">${esc(e.message)}</div>`; return; }
  const box = el.querySelector('.hist-items'); box.innerHTML = list.length ? '' : '<div class="empty-note">No snapshots yet. Compile once to create the first one.</div>';
  for (const s of list) {
    const d = document.createElement('div'); d.className = 'hist';
    const icon = /^Before (Claude|Codex)/.test(s.label) ? "✦" : /^After (Claude|Codex)/.test(s.label) ? '✦' : /^Compiled/.test(s.label) ? '▶' : /^Restor|Before restor/.test(s.label) ? '↺' : /opened/.test(s.label) ? '◆' : '●';
    const files = [...s.changed.map((f) => ['changed', f]), ...s.added.map((f) => ['added', f]), ...s.removed.map((f) => ['removed', f])];
    d.innerHTML = `<div class="hist-head"><span class="hist-ic">${icon}</span><span class="hist-label">${esc(s.label)}</span></div>
      <div class="hist-time" title="${new Date(s.time).toLocaleString()}">${ago(s.time)} · ${new Date(s.time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div>
      <div class="hist-files">${s.first ? `<span class="hist-f">${s.files} files (first snapshot)</span>` : files.map(([k, f]) => `<button class="hist-f ${k}" data-f="${esc(f)}" title="${k === 'removed' ? 'Deleted after this snapshot' : 'Compare with now'}">${k === 'added' ? '+ ' : k === 'removed' ? '− ' : ''}${esc(f.split('/').pop())}</button>`).join('')}</div>
      <div class="hist-acts"><button class="pill" data-act="files">Files…</button><button class="pill" data-act="restore">Restore all</button></div>`;
    d.querySelectorAll('.hist-f[data-f]').forEach((b) => b.onclick = () => openDiff(s, b.dataset.f));
    d.querySelector('[data-act=files]').onclick = async (e) => {
      // every file in this snapshot (not only the ones that changed)
      const anchor = e.currentTarget;
      const { files: all } = await api('history-files', { root: S.root, id: s.id });
      popMenu(anchor, all.length ? [{ label: 'Compare with now' }, ...all.map((f) => [f, () => openDiff(s, f)])] : [{ label: 'No files' }]);
    };
    d.querySelector('[data-act=restore]').onclick = async () => {
      const ok = await ask(`Restore all files to how they were at “${s.label}” (${new Date(s.time).toLocaleString()})?\n\nToday's versions are saved as a snapshot first, so you can undo this.`, '', { input: false });
      if (!ok) return;
      await saveAll();
      const r = await api('history-restore', { root: S.root, id: s.id });
      for (const t of S.tabs) if (r.restored.some((f) => samePath(f, t.path))) await reloadFromDisk(t, { highlight: true });
      refreshTree(); renderHistory(); toast(`Restored ${r.restored.length} file(s)`, 3000);
    };
    box.appendChild(d);
  }
}
let diffEd = null, diffState = null;
async function openDiff(snap, rel, review = false) {
  let old = '';
  try { old = (await api('history-file', { root: S.root, id: snap.id, path: rel })).content; } catch (e) { if (!snap.removed.includes(rel)) return toast(e.message); }
  const t = S.tabs.find((x) => samePath(x.path, rel));
  let cur = '';
  if (t) cur = t.model.getValue(); else { try { cur = (await api('read', { root: S.root, path: rel })).content; } catch { cur = ''; } }
  $('diffModal').classList.remove('hidden');
  $('diffTitle').textContent = rel;
  $('diffSub').textContent = ` · ${snap.label} · ${new Date(snap.time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  if (!diffEd) diffEd = monaco.editor.createDiffEditor($('diffEditor'), { readOnly: true, originalEditable: false, automaticLayout: true, renderSideBySide: true, wordWrap: 'on', diffWordWrap: 'on', minimap: { enabled: false }, fontSize: 13, renderOverviewRuler: true,
    hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 4, revealLineCount: 10 } }); // show only the changed parts
  const prev = diffState;   // dispose the old texts only after the diff editor has the new ones (else Monaco throws)
  const lang = langFor(rel);
  diffState = { o: monaco.editor.createModel(old.replace(/\r\n/g, '\n'), lang), m: monaco.editor.createModel(cur.replace(/\r\n/g, '\n'), lang), snap, rel };
  diffEd.setModel({ original: diffState.o, modified: diffState.m });
  if (prev) { prev.o.dispose(); prev.m.dispose(); }
  $('diffRestore').disabled = snap.removed.includes(rel) && !old;
  diffState.review = review; diffState.cur = -1;
  $('diffReview').classList.toggle('hidden', !review);
  $('diffRestore').classList.toggle('hidden', !!review);
  document.querySelector('.diff-legend').innerHTML = review ? `<span>Before ${aiName()}</span><span>Now (${aiName()}'s version)</span>` : '<span>Earlier version</span><span>Now</span>';
  if (review) { $('diffSub').textContent = ` · ${aiName()}'s changes`; updateReviewBar(); setTimeout(() => { if (diffState && diffState.review && diffState.cur < 0) gotoReviewChange(1); else updateReviewBar(); }, 500); }
}
// ---- Review of Claude's edits: step through each change and keep it or put the earlier text back
function reviewChanges() { return (diffEd && diffEd.getLineChanges()) || []; }
function updateReviewBar() {
  if (!diffState || !diffState.review) return;
  const ch = reviewChanges();
  if (diffState.cur >= ch.length) diffState.cur = ch.length - 1;
  $('rvCount').textContent = ch.length ? `${Math.max(diffState.cur, 0) + 1} of ${ch.length}` : 'No differences';
  $('rvUndo').disabled = !ch.length || diffState.cur < 0; $('rvPrev').disabled = $('rvNext').disabled = !ch.length;
}
function gotoReviewChange(step) {
  const ch = reviewChanges(); if (!ch.length) return;
  diffState.cur = (diffState.cur + step + ch.length) % ch.length;
  const c = ch[diffState.cur];
  const line = Math.max(1, c.modifiedEndLineNumber ? c.modifiedStartLineNumber : c.modifiedStartLineNumber + 1);
  diffEd.getModifiedEditor().revealLineInCenter(line);
  diffEd.getModifiedEditor().setSelection(new monaco.Range(line, 1, Math.max(line, c.modifiedEndLineNumber || line), 1));
  updateReviewBar();
}
// Save text into the project file (through the open tab if there is one, so Ctrl+Z still works)
async function writeReviewed(rel, text) {
  const t = S.tabs.find((x) => samePath(x.path, rel));
  if (t) {
    t.model.pushStackElement();
    t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text }], () => null);
    t.model.pushStackElement();
    await saveTab(t);
  } else await api('write', { root: S.root, path: rel, content: text });
}
$('rvPrev').onclick = () => gotoReviewChange(-1);
$('rvNext').onclick = () => gotoReviewChange(1);
$('rvUndo').onclick = async () => {
  const ch = reviewChanges(); const c = ch[diffState.cur]; if (!c) return;
  const o = diffState.o, m = diffState.m;
  const oldText = c.originalEndLineNumber ? o.getValueInRange(new monaco.Range(c.originalStartLineNumber, 1, c.originalEndLineNumber, o.getLineMaxColumn(c.originalEndLineNumber))) : '';
  let range, text = oldText;
  if (c.modifiedEndLineNumber) {   // lines Claude changed or added
    range = new monaco.Range(c.modifiedStartLineNumber, 1, c.modifiedEndLineNumber, m.getLineMaxColumn(c.modifiedEndLineNumber));
    if (!c.originalEndLineNumber) {   // pure addition: remove the lines including one line break
      range = c.modifiedEndLineNumber < m.getLineCount()
        ? new monaco.Range(c.modifiedStartLineNumber, 1, c.modifiedEndLineNumber + 1, 1)
        : new monaco.Range(Math.max(1, c.modifiedStartLineNumber - 1), c.modifiedStartLineNumber > 1 ? m.getLineMaxColumn(c.modifiedStartLineNumber - 1) : 1, c.modifiedEndLineNumber, m.getLineMaxColumn(c.modifiedEndLineNumber));
      text = '';
    }
  } else {   // lines Claude deleted: put them back after line modifiedStartLineNumber
    const at = c.modifiedStartLineNumber;
    range = at >= 1 ? new monaco.Range(at, m.getLineMaxColumn(at), at, m.getLineMaxColumn(at)) : new monaco.Range(1, 1, 1, 1);
    text = at >= 1 ? '\n' + oldText : oldText + '\n';
  }
  m.pushEditOperations([], [{ range, text }], () => null);
  await writeReviewed(diffState.rel, m.getValue());
  setTimeout(() => { updateReviewBar(); if (!reviewChanges().length) toast('All changes in this file are resolved', 2500); }, 450);
  if (diffState.cur >= 0) diffState.cur--;
};
$('rvUndoFile').onclick = async () => {
  if (!await ask(`Put back ${diffState.rel} exactly as it was before ${aiName()}'s edit?`, '', { input: false })) return;
  const prev = diffState.o.getValue();
  diffState.m.setValue(prev);
  await writeReviewed(diffState.rel, prev);
  toast(`File restored to the version before ${aiName()}'s edit`, 3000); updateReviewBar();
};
$('rvKeep').onclick = () => closeDiff();
// A card under Claude's reply: which files changed, with Review / Undo all
async function addReviewCard(box, files, baseId) {
  const rows = [];
  for (const rel of files) {
    let old = null;
    try { old = (await api('history-file', { root: S.root, id: baseId, path: rel })).content.replace(/\r\n/g, '\n'); } catch {}
    const t = S.tabs.find((x) => samePath(x.path, rel));
    let cur = ''; try { cur = t ? t.model.getValue() : (await api('read', { root: S.root, path: rel })).content.replace(/\r\n/g, '\n'); } catch {}
    let add = 0, del = 0;
    if (old === null) add = cur.split('\n').length;
    else if (old !== cur) {
      const a = old.split('\n'), b = cur.split('\n'); let s = 0;
      while (s < a.length && s < b.length && a[s] === b[s]) s++;
      let ea = a.length - 1, eb = b.length - 1; while (ea >= s && eb >= s && a[ea] === b[eb]) { ea--; eb--; }
      del = ea - s + 1; add = eb - s + 1;
    }
    if (old === null || old !== cur) rows.push({ rel, isNew: old === null, add, del });
  }
  if (!rows.length) return;
  const snap = { id: baseId, label: 'Before ' + aiName(), time: Date.now(), removed: [], changed: [], added: [] };
  const card = document.createElement('div'); card.className = 'review-card';
  card.innerHTML = `<div class="rc-head">✦ ${aiName()} changed ${rows.length} file${rows.length === 1 ? '' : 's'}. Review the changes, or undo them.</div>` +
    rows.map((r, i) => `<div class="rc-row"><span class="rc-name" title="${esc(r.rel)}">${esc(r.rel)}</span><span class="rc-n">${r.isNew ? 'new file' : `<b class="ad">+${r.add}</b> <b class="dl">−${r.del}</b>`}</span>${r.isNew ? '' : `<button class="pill" data-i="${i}">Review changes</button>`}</div>`).join('') +
    `<div class="rc-acts"><button class="pill" data-a="keep">Keep all</button><button class="pill danger" data-a="undo">Undo all</button></div>`;
  card.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => openDiff(snap, rows[+b.dataset.i].rel, true));
  card.querySelector('[data-a=keep]').onclick = () => { card.classList.add('done'); card.innerHTML = '<div class="rc-head">✓ Changes kept.</div>'; };
  card.querySelector('[data-a=undo]').onclick = async () => {
    if (!await ask(`Put back all files exactly as they were before this ${aiName()} edit?`, '', { input: false })) return;
    await saveAll();
    for (const r of rows) {
      if (r.isNew) continue;
      await api('history-restore', { root: S.root, id: baseId, path: r.rel });
      const t = S.tabs.find((x) => samePath(x.path, r.rel)); if (t) await reloadFromDisk(t, { highlight: true });
    }
    refreshTree(); card.classList.add('done'); card.innerHTML = '<div class="rc-head">↺ Changes undone.' + (rows.some((r) => r.isNew) ? ' (New files were left in place.)' : '') + '</div>';
  };
  box.appendChild(card);
  chatEl.scrollTop = chatEl.scrollHeight;
}
function closeDiff() { $('diffModal').classList.add('hidden'); if (diffState) diffState.review = false; }
$('diffClose').onclick = closeDiff;
$('diffModal').addEventListener('mousedown', (e) => { if (e.target === $('diffModal')) closeDiff(); });
$('diffRestore').onclick = async () => {
  if (!diffState) return;
  const { snap, rel } = diffState;
  await saveAll();
  await api('history-restore', { root: S.root, id: snap.id, path: rel });
  const t = S.tabs.find((x) => samePath(x.path, rel));
  if (t) await reloadFromDisk(t, { highlight: true });
  closeDiff(); refreshTree(); if (sbTab === 'history') renderHistory();
  toast(`${rel} restored. Ctrl+Z in the editor (or History) undoes this.`, 4000);
};

// ================================================================== SEARCH IN ALL FILES
let searchTimer = null;
async function runSearch() {
  const q = $('searchQ').value; const box = $('searchResults');
  if (!q.trim() || !S.root) { box.innerHTML = ''; return; }
  await saveAll();
  let r;
  try { r = await api('search', { root: S.root, q, regex: $('searchRe').checked, caseSensitive: $('searchCase').checked, wholeWord: $('searchWord').checked }); }
  catch (e) { box.innerHTML = `<div class="empty-note">${esc(e.message)}</div>`; return; }
  box.innerHTML = `<div class="search-sum">${r.results.length}${r.truncated ? '+' : ''} result${r.results.length === 1 ? '' : 's'} in ${r.files} file${r.files === 1 ? '' : 's'}</div>`;
  let curFile = null;
  for (const x of r.results) {
    if (x.file !== curFile) { curFile = x.file; box.insertAdjacentHTML('beforeend', `<div class="search-file">${esc(x.file)}</div>`); }
    const d = document.createElement('div'); d.className = 'search-hit';
    const a = x.col - 1, pre = x.text.slice(Math.max(0, a - 30), a), hit = x.text.slice(a, a + x.len), post = x.text.slice(a + x.len, a + x.len + 60);
    d.innerHTML = `<span class="ln">${x.line}</span><span class="tx">${a > 30 ? '…' : ''}${esc(pre)}<mark>${esc(hit)}</mark>${esc(post)}</span>`;
    d.onclick = async () => { await openTab(x.file, x.line); editor.setSelection(new monaco.Range(x.line, x.col, x.line, x.col + x.len)); editor.revealRangeInCenter(editor.getSelection()); };
    box.appendChild(d);
  }
  if (!r.results.length) box.insertAdjacentHTML('beforeend', '<div class="empty-note">Nothing found.</div>');
}
$('searchQ').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 300); });
$('searchQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
['searchCase', 'searchWord', 'searchRe'].forEach((id) => $(id).onchange = runSearch);
function openSearch() {
  if (!S.root) return toast('Open a project first');
  setSidebar(true); setSbTab('search');
  const sel = editor.getModel() && editor.getSelection() && !editor.getSelection().isEmpty() ? editor.getModel().getValueInRange(editor.getSelection()) : '';
  if (sel && !sel.includes('\n')) $('searchQ').value = sel;
  $('searchQ').focus(); $('searchQ').select();
  if ($('searchQ').value) runSearch();
}
$('btnSbSearch').onclick = openSearch;

// ================================================================== CITATIONS FROM YOUR LIBRARY (.bib file / Zotero)
const CITE = { entries: [], sel: 0, timer: null };
function bibInfo() { return state.settings.bibLibrary; }
async function openCite() {
  if (!S.active) return toast('Open a document first');
  $('citeModal').classList.remove('hidden'); $('citeQ').value = ''; $('citeQ').focus();
  citeSearch();
}
function closeCite() { $('citeModal').classList.add('hidden'); editor.focus(); }
async function citeSearch() {
  const q = $('citeQ').value.trim();
  const { bib } = await projectIndex();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const proj = bib.filter((b) => words.every((w) => (b.key + ' ' + (b.title || '')).toLowerCase().includes(w))).slice(0, 30).map((b) => ({ key: b.key, title: b.title, source: 'project' }));
  let r = { entries: [], zotero: 'not-running', library: null };
  try { r = await api('bib-search', { q }); } catch {}
  const seen = new Set(proj.map((p) => p.key));
  CITE.entries = [...proj, ...r.entries.filter((e) => !seen.has(e.key))];
  CITE.sel = 0;
  renderCite(r);
}
function renderCite(r) {
  const list = $('citeList'); list.innerHTML = '';
  if (!CITE.entries.length) list.innerHTML = `<div class="empty-note">${$('citeQ').value ? 'No matching references.' : 'Type to search your references.'}</div>`;
  CITE.entries.forEach((e, i) => {
    const d = document.createElement('div'); d.className = 'cite-item' + (i === CITE.sel ? ' sel' : '');
    const who = (e.author || '').split(/\s+and\s+/)[0].split(',')[0];
    d.innerHTML = `<div class="ci-top"><span class="ci-key">${esc(e.key)}</span><span class="ci-src ${e.source}">${e.source === 'project' ? 'in project' : e.source === 'zotero' ? 'Zotero' : 'library'}</span></div>
      <div class="ci-title">${esc(e.title || '')}</div>${who || e.year ? `<div class="ci-meta">${esc(who)}${e.year ? ' · ' + esc(e.year) : ''}</div>` : ''}`;
    d.onclick = () => insertCitation(e);
    list.appendChild(d);
  });
  const z = r.zotero === 'ok' ? '<span class="ok">Zotero connected</span>' : r.zotero === 'api-off' ? 'Zotero is open but its connection is off: Zotero → Settings → Advanced → tick “Allow other applications on this computer to communicate with Zotero”'
    : 'Zotero not running';
  $('citeFoot').innerHTML = `<span>${r.library ? `Library: <b>${esc(r.library.split(/[\\/]/).pop())}</b>` : 'No library file chosen'}</span> · <a href="#" id="citeLib">${r.library ? 'Change' : 'Choose your Zotero .bib export'}</a> · <span>${z}</span><span class="tb-spacer"></span><span class="ci-keys">↑↓ Enter · Esc</span>`;
  $('citeLib').onclick = (ev) => { ev.preventDefault(); chooseLibrary(); };
}
async function chooseLibrary() {
  closeCite();
  let info = {}; try { info = await api('bib-library', {}); } catch {}
  const items = [{ label: 'Bibliography library' }];
  if (info.path) items.push([`Current: ${info.path.split(/[\\/]/).pop()}`, () => {}, { sub: `${info.entries} references` }]);
  for (const c of (info.candidates || []).filter((c) => c !== info.path).slice(0, 6)) items.push([`Use ${c.split(/[\\/]/).pop()}`, () => setLibrary(c), { sub: c.split(/[\\/]/).slice(-2, -1)[0] }]);
  items.push(['Choose a .bib file…', async () => { const f = await browse('file', 'Choose your Zotero (Better BibTeX) .bib export', 'Use this file', 'bib'); if (f) setLibrary(f); }]);
  if (info.path) items.push(['Stop using a library file', () => setLibrary('')]);
  items.push('-', { label: 'Tip: in Zotero, File → Export Library → Better BibLaTeX/BibTeX, tick “Keep updated”' });
  const wc = !$('btnWords').classList.contains('hidden');
  popMenu(wc ? $('btnWords') : $('mbTools'), items, { alignRight: wc });
}
async function setLibrary(p) {
  try { const r = await api('bib-library', { path: p }); state.settings.bibLibrary = r.path; toast(r.path ? `Library set: ${r.entries} references` : 'Library file removed', 3500); }
  catch (e) { toast(e.message, 5000); }
}
async function insertCitation(e) {
  closeCite();
  if (!S.active) return;
  if (e.source !== 'project') {
    try { const r = await api('bib-add', { root: S.root, main: S.main, key: e.key }); if (r.added) { toast(`Added ${e.key} to ${r.target}`, 3000); indexCache.at = 0; refreshTree(); } }
    catch (er) { return toast(er.message, 5000); }
  }
  const model = editor.getModel(), pos = editor.getPosition();
  const before = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
  const lang = model.getLanguageId();
  let text;
  if (lang === 'latex') {
    if (/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^}]*$/.test(before)) text = (/[{,]\s*$/.test(before) ? '' : ', ') + e.key;
    else {
      const usesNatbib = (await fileText(S.main || S.active.path)).match(/\\usepackage(\[[^\]]*\])?\{natbib\}/);
      text = `${usesNatbib ? '\\citet' : '\\cite'}{${e.key}}`;
    }
  } else text = /\[@[^\]]*$/.test(before) ? (/[@;]\s*$/.test(before) ? '' : '; @') + e.key : `[@${e.key}]`;
  editor.executeEdits('cite', [{ range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column), text, forceMoveMarkers: true }]);
  editor.focus();
}
$('citeQ').addEventListener('input', () => { clearTimeout(CITE.timer); CITE.timer = setTimeout(citeSearch, 200); });
$('citeQ').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); closeCite(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); CITE.sel = Math.max(0, Math.min(CITE.entries.length - 1, CITE.sel + (e.key === 'ArrowDown' ? 1 : -1)));
    [...$('citeList').children].forEach((c, i) => c.classList.toggle('sel', i === CITE.sel)); $('citeList').children[CITE.sel]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && CITE.entries[CITE.sel]) { e.preventDefault(); insertCitation(CITE.entries[CITE.sel]); }
});
$('citeModal').addEventListener('mousedown', (e) => { if (e.target === $('citeModal')) closeCite(); });
editor.addCommand(K | monaco.KeyMod.Shift | KC.KeyC, () => openCite());
editor.addCommand(K | monaco.KeyMod.Shift | KC.KeyF, () => openSearch());

// global shortcuts (when focus is outside the editor; the editor has its own)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('diffModal').classList.contains('hidden')) { closeDiff(); return; }
  if (!e.ctrlKey) return;
  const inEditor = !!e.target.closest('.monaco-editor');
  if (e.shiftKey && !inEditor && e.key.toLowerCase() === 'f') { e.preventDefault(); return openSearch(); }
  if (e.shiftKey && !inEditor && e.key.toLowerCase() === 'c' && S.active) { e.preventDefault(); return openCite(); }
  if (e.key === 's') { e.preventDefault(); saveActive(true); }
  else if (e.key === 'Enter' && e.shiftKey && e.target !== $('prompt') && !inEditor) { e.preventDefault(); compileAll(); }
  else if (e.key === 'Enter' && e.target !== $('prompt') && !inEditor) { e.preventDefault(); compile(); }
  else if (e.key === 'o' && !inEditor) { e.preventDefault(); openFileDialog(); }
  else if (e.key === 'l' && !inEditor) { e.preventDefault(); focusClaude(); }
  else if (e.key === 'j' && !inEditor) { e.preventDefault(); syncToPdf(); }
  else if (e.key === '\\') { e.preventDefault(); setSidebar($('sidebar').classList.contains('hidden')); }
  else if ((e.key === '=' || e.key === '+' || e.key === '-') && inEditor) {
    e.preventDefault();
    const s = Math.max(9, Math.min(28, editor.getOption(monaco.editor.EditorOption.fontSize) + (e.key === '-' ? -1 : 1)));
    editor.updateOptions({ fontSize: s }); store.set('fontSize', s);
  }
});

// ================================================================== 1.1.0 (ideas from Overleaf)
// Menu bar, formatting toolbar + breadcrumbs, table picker, paste from Excel/Word, LaTeX check while typing,
// equation preview, symbol palette, replace in all files, plain-English error help, PDF zoom/page/full screen,
// layouts (incl. the PDF in its own window), jump arrows between editor and PDF, and one Settings window.
const PREF = { fmtBar: store.get('fmtBar', true), eqPreview: store.get('eqPreview', true), syntaxCheck: store.get('syntaxCheck', true) };
function setPref(k, v) {
  PREF[k] = v; store.set(k, v);
  if (k === 'fmtBar') updateEdbar();
  if (k === 'eqPreview' && !v) hideEq();
  if (k === 'syntaxCheck') runSyntax();
}
const SVG = (d, extra = '') => `<svg viewBox="0 0 24 24"${extra}>${d}</svg>`;
const CHEV = SVG('<path d="M6 9l6 6 6-6"/>');
const escSnip = (s) => s.replace(/[\\$}]/g, '\\$&');            // literal text inside a Monaco snippet
function snippetInsert(snip) { editor.focus(); editor.getContribution('snippetController2').insert(snip); }
const selText = () => { const m = editor.getModel(), s = editor.getSelection(); return m && s && !s.isEmpty() ? m.getValueInRange(s) : ''; };
// a block (list, equation, table) starts on its own line
function lineLead() {
  const m = editor.getModel(), p = editor.getPosition(); if (!m || !p) return '';
  const sel = editor.getSelection(); const ln = sel && !sel.isEmpty() ? sel.startLineNumber : p.lineNumber, col = sel && !sel.isEmpty() ? sel.startColumn : p.column;
  return m.getLineContent(ln).slice(0, col - 1).trim() ? '\n' : '';
}
function wrapOrSnippet(before, after, placeholder = '') {
  if (!S.active) return toast('Open a document first');
  const t = selText();
  if (t) wrapSelection(before, after);
  else snippetInsert(escSnip(before) + '${1' + (placeholder ? ':' + escSnip(placeholder) : '') + '}' + escSnip(after));
}

// ------------------------------------------------------------------ MENU BAR
function openMb(btn) {
  popMenu(btn, mbItems(btn.dataset.mb));
  const m = [...document.querySelectorAll('.menu.dyn')].pop(); if (m) m.classList.add('mbm');
  btn.classList.add('open');
}
document.querySelectorAll('.mb-menus button').forEach((b) => {
  b.onclick = () => (b.classList.contains('open') ? closeMenus() : openMb(b));
  b.onmouseenter = () => { if (document.querySelector('.mb-menus .open') && !b.classList.contains('open')) openMb(b); };
});
$('btnSettings').onclick = () => openSettings();
const needProject = (fn) => () => (S.root ? fn() : toast('Open a project first'));
const later = (fn) => () => setTimeout(fn, 0);   // open a second menu after the first one has closed
function mbItems(name) {
  const md = isMd(), fs = editor.getOption(monaco.editor.EditorOption.fontSize);
  const setFont = (v) => { editor.updateOptions({ fontSize: v }); store.set('fontSize', v); };
  const edit = (action) => () => { if (!S.active) return toast('Open a document first'); editor.focus(); editor.trigger('menu', action); };
  if (name === 'file') {
    const items = [['New file…', needProject(() => newFile())],
      ['New project…', later(() => popMenu($('mbFile'), NEW_ITEMS())), { sub: 'blank or from a template' }],
      ['Open .tex file…', openFileDialog, { k: 'Ctrl+O' }], ['Open folder…', openFolderDialog], ['All projects', showDashboard],
      '-',
      ['Save', () => saveActive(true), { k: 'Ctrl+S' }],
      ['Save PDF', needProject(() => savePdf())],
      ['Print PDF…', needProject(() => { const o = outputs(); o.pdf ? printPdf(o.pdf) : toast('Compile first'); }), { k: 'Ctrl+P' }],
      ['Export project…', needProject(later(() => projectMenu($('mbFile')))), { sub: '.zip, PDF, Word' }],
      '-',
      ['Show project folder', needProject(() => api('reveal', { root: S.root, path: S.main || '.' }))],
      ['Reference folders…', needProject(later(() => refFoldersMenu($('mbFile'), false))), { sub: 'Literature, data…' }]];
    const rec = state.settings.recent.filter((r) => !samePath(r, S.root)).slice(0, 6);
    if (rec.length) { items.push('-', { label: 'Recent projects' }); for (const r of rec) items.push([r.split(/[\\/]/).pop(), () => openPath(r), { sub: r }]); }
    return items;
  }
  if (name === 'edit') return [
    ['Undo', edit('undo'), { k: 'Ctrl+Z' }], ['Redo', edit('redo'), { k: 'Ctrl+Y' }],
    '-',
    ['Find / replace in this file', edit('editor.action.startFindReplaceAction'), { k: 'Ctrl+H' }],
    ['Search in all files', openSearch, { k: 'Ctrl+Shift+F' }],
    ['Replace in all files…', () => { openSearch(); if (S.root) $('replQ').focus(); }],
    ['Go to line…', edit('editor.action.gotoLine'), { k: 'Ctrl+G' }],
    '-',
    ['Bold', () => fmtAction('bold'), { k: 'Ctrl+B' }], ['Italic', () => fmtAction('italic'), { k: 'Ctrl+I' }],
    ['Comment / uncomment lines', edit('editor.action.commentLine'), { k: 'Ctrl+/' }],
    '-',
    ['Spell check', () => setSpell(!SP.on), { checked: SP.on }],
    ['Spelling: English (UK)', () => setSpell(true, 'en-GB'), { checked: SP.lang === 'en-GB' }],
    ['Spelling: English (US)', () => setSpell(true, 'en-US'), { checked: SP.lang === 'en-US' }],
    ...(SP.words.size ? [['Clear my dictionary', () => { SP.words.clear(); api('settings', { spellWords: [] }); scheduleSpell(0); toast('Your added words were removed'); }, { sub: `${SP.words.size} words` }]] : []),
  ];
  if (name === 'insert') return [
    { label: md ? 'Headings' : 'Structure' },
    ...(md ? [['Heading 1', () => setStyle('section')], ['Heading 2', () => setStyle('subsection')], ['Heading 3', () => setStyle('subsubsection')]]
      : [['Section', () => setStyle('section')], ['Subsection', () => setStyle('subsection')], ['Subsubsection', () => setStyle('subsubsection')]]),
    { label: 'Content' },
    ['Table…', later(() => tablePicker($('mbInsert'))), { sub: 'or paste cells from Excel' }],
    ['Figure: picture from this computer…', () => pickFigureFile()],
    ['Figure: picture already in the project…', later(() => figureFromProject($('mbInsert')))],
    ['Equation', () => fmtAction('display')], ['Inline maths', () => fmtAction('math')],
    ['Symbol…', later(() => symbolPalette($('mbInsert')))],
    ['Bulleted list', () => fmtAction('ul')], ['Numbered list', () => fmtAction('ol')],
    { label: 'References' },
    ['Citation…', openCite, { k: 'Ctrl+Shift+C' }],
    [md ? 'Cross-reference (@)' : 'Cross-reference (\\ref)', () => fmtAction('ref')],
    ['Footnote', () => fmtAction('footnote')], ['Link', () => fmtAction('link')],
  ];
  if (name === 'view') {
    const lay = currentLayout(), side = document.body.classList.contains('claude-side');
    return [
      { label: 'Layout' },
      ['Editor and PDF', () => setLayout('both'), { checked: lay === 'both' }],
      ['Editor only', () => setLayout('editor'), { checked: lay === 'editor' }],
      ['PDF only', () => setLayout('pdf'), { checked: lay === 'pdf' }],
      ['PDF in a separate window', () => setLayout('window'), { checked: lay === 'window', sub: 'e.g. on a second screen' }],
      '-',
      ['Assistant below the editor', () => claudeSide(false), { checked: !side }],
      ['Assistant in its own column', () => claudeSide(true), { checked: side }],
      ['Show the assistant conversation', () => setDock($('dock').classList.contains('collapsed')), { checked: !$('dock').classList.contains('collapsed') }],
      '-',
      ['Sidebar', () => setSidebar($('sidebar').classList.contains('hidden')), { checked: !$('sidebar').classList.contains('hidden'), k: 'Ctrl+\\' }],
      ['Formatting toolbar', () => setPref('fmtBar', !PREF.fmtBar), { checked: PREF.fmtBar }],
      ['Equation preview', () => setPref('eqPreview', !PREF.eqPreview), { checked: PREF.eqPreview }],
      ['Check LaTeX while typing', () => setPref('syntaxCheck', !PREF.syntaxCheck), { checked: PREF.syntaxCheck }],
      ['Word wrap', () => { const w = editor.getOption(monaco.editor.EditorOption.wordWrap) === 'off' ? 'on' : 'off'; editor.updateOptions({ wordWrap: w }); store.set('wordWrap', w); }, { checked: editor.getOption(monaco.editor.EditorOption.wordWrap) !== 'off' }],
      ['Larger text', () => setFont(Math.min(28, fs + 1)), { k: 'Ctrl+=' }],
      ['Smaller text', () => setFont(Math.max(9, fs - 1)), { k: 'Ctrl+-' }],
      ['Dark theme', () => applyTheme(theme === 'dark' ? 'light' : 'dark'), { checked: theme === 'dark' }],
      '-',
      ['Errors and warnings (logs)', () => { if (!S.lastCompile) return toast('Compile first'); setLayoutPdfVisible(); showLogs(true); }],
    ];
  }
  if (name === 'tools') return [
    ['Compile', () => compile(), { k: 'Ctrl+Enter' }],
    ['Compile all documents', () => compileAll(), { k: 'Ctrl+Shift+Enter' }],
    ['Show cursor position in PDF', syncToPdf, { k: 'Ctrl+J' }],
    ['Show PDF position in the source', syncFromPdf],
    ['Delete auxiliary files', () => $('mClean').click()],
    '-',
    ['Word count', () => { if (!S.root) return toast('Open a project first'); updateWordCount().then(() => $('btnWords').click()); }],
    ['History (earlier versions)', needProject(() => { setSidebar(true); setSbTab('history'); })],
    ['Insert citation from library…', openCite, { k: 'Ctrl+Shift+C' }],
    ['Bibliography library (Zotero)…', later(chooseLibrary)],
    ...(!$('btnRStudio').classList.contains('hidden') ? [['Open in RStudio', () => $('btnRStudio').click()]] : []),
    '-',
    ['Settings…', () => openSettings()],
  ];
  if (name === 'help') return [
    ['User Guide', () => openGuide(), { k: 'F1' }],
    ['Keyboard shortcuts', later(showShortcuts)],
    '-',
    ['About Folio', later(showAbout)],
  ];
  return [];
}
async function showShortcuts() {
  const cancel = $('modalCancel'); cancel.classList.add('hidden');
  await ask(`Keyboard shortcuts

Ctrl+S  save (and compile, if Compile on save is on)
Ctrl+Enter  compile        Ctrl+Shift+Enter  compile all documents
Ctrl+J  show the cursor's place in the PDF
Ctrl+B / Ctrl+I  bold / italic        Ctrl+/  comment lines
Ctrl+Shift+C  insert a citation        Ctrl+Shift+F  search all files
Ctrl+H  find / replace in this file        Ctrl+G  go to line
Ctrl+Z / Ctrl+Y  undo / redo        Ctrl+= / Ctrl+-  text size
Ctrl+L  ask the assistant        Ctrl+\\  sidebar
Ctrl+P  print the PDF        F1  User Guide
Ctrl+V  paste: cells from Excel or Word become a table

In the PDF: double-click jumps to the source; the full-screen button shows one page at a time (arrow keys, Esc to leave).`, '', { input: false });
  cancel.classList.remove('hidden');
}

// ------------------------------------------------------------------ LAYOUT (editor and PDF, editor only, PDF only, PDF window)
function currentLayout() {
  if (pdfWinOpen()) return 'window';
  if (document.body.classList.contains('pdf-max')) return 'pdf';
  return $('pdfCol').classList.contains('hidden') ? 'editor' : 'both';
}
function setPdfShown(on) { if ($('pdfCol').classList.contains('hidden') === on) togglePdf(); }
function setLayoutPdfVisible() { const l = currentLayout(); if (l === 'editor') setLayout('both'); }
function setLayout(mode) {
  if (mode !== 'window' && pdfWinOpen()) { const w = PW.win; PW.win = null; clearInterval(PW.timer); try { w.close(); } catch {} }
  document.body.classList.toggle('pdf-max', mode === 'pdf');
  if (mode === 'window') { setPdfShown(false); store.set('pdfHidden', false); openPdfWin(); }
  else setPdfShown(mode !== 'editor');
  fitColumns();
}
function claudeSide(on) { setClaudeSide(on); fitColumns(); requestAnimationFrame(() => { fitColumns(); requestAnimationFrame(fitColumns); }); }

// ---- the PDF in its own window (for a second screen). It reloads after every compile; double-click jumps to the source.
const PW = { win: null, timer: 0 };
const pdfWinOpen = () => !!(PW.win && !PW.win.closed);
function openPdfWin() {
  if (pdfWinOpen()) { PW.win.focus(); return; }
  const w = Math.round(screen.availWidth * 0.45), h = Math.max(500, screen.availHeight - 60);
  PW.win = window.open('pdfwin.html', 'folioPdf', `popup=yes,width=${w},height=${h},left=${Math.max(0, screen.availWidth - w)},top=0`);
  if (!PW.win) { toast('The PDF window could not be opened.', 4000); setLayout('both'); return; }
  clearInterval(PW.timer);
  PW.timer = setInterval(() => {
    if (PW.win && !PW.win.closed) return;
    clearInterval(PW.timer); PW.win = null;
    setPdfShown(true); fitColumns();   // window closed: the PDF comes back next to the editor
  }, 800);
}
function pdfWinLoad(rel) { if (pdfWinOpen() && S.root && rel) PW.win.postMessage({ type: 'load', root: S.root, rel, token: TOKEN }, location.origin); }
async function syncPdfWin() {
  const pos = editor.getPosition();
  try {
    const { result } = await api('synctex-forward', { root: S.root, pdf: S.pdfRel, file: S.active.path, line: pos.lineNumber, col: pos.column });
    if (!result) return toast('Position not found in PDF (try compiling again)');
    PW.win.postMessage({ type: 'sync', result }, location.origin); PW.win.focus();
  } catch (e) { toast(e.message); }
}
async function inverseAt(rel, page, x, y) {
  try {
    const { result } = await api('synctex-inverse', { root: S.root, pdf: rel, page, x, y });
    if (result) { window.focus(); openTab(result.file, result.line); } else toast('No source position found');
  } catch (e) { toast(e.message); }
}
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !PW.win || e.source !== PW.win) return;
  const d = e.data || {};
  if (d.type === 'ready') pdfWinLoad(S.pdfRel || outputs().pdf);
  else if (d.type === 'inverse') inverseAt(d.rel, d.page, d.x, d.y);
  else if (d.type === 'compile') compile();
});
window.addEventListener('pagehide', () => { if (pdfWinOpen()) PW.win.close(); });

// ---- PDF zoom (fit width / fit page / %), typed page number, full screen
function fitScale(view, base) {
  if (pdfV.zoom === 'fit') return Math.max(0.3, (view.clientWidth - 28) / base.width);
  if (pdfV.zoom === 'page') return Math.max(0.2, Math.min((view.clientWidth - 28) / base.width, (view.clientHeight - 12) / base.height));
  return pdfV.zoom;
}
const zoomText = () => (pdfV.zoom === 'fit' ? 'Fit width' : pdfV.zoom === 'page' ? 'Fit page' : Math.round(pdfV.zoom * 100) + '%');
function zoomMenu() {
  if (document.querySelector('.menu.dyn')) return closeMenus();
  popMenu($('zoomLabel'), [['Fit width', () => setZoom('fit'), { checked: pdfV.zoom === 'fit' }], ['Fit page', () => setZoom('page'), { checked: pdfV.zoom === 'page' }], '-',
    ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((z) => [Math.round(z * 100) + '%', () => setZoom(z), { checked: pdfV.zoom === z }])], { above: true });
}
function setPageInfo(cur, n) {
  const inp = $('pageIn');
  if (document.activeElement !== inp) inp.value = n ? cur : '–';
  $('pageCount').textContent = '/ ' + (n || '–');
}
$('pageIn').onfocus = (e) => e.target.select();
$('pageIn').onkeydown = (e) => {
  if (e.key === 'Enter') { const v = parseInt(e.target.value, 10); if (v && pdfV.pages.length) goPageInstant(Math.max(1, Math.min(pdfV.pages.length, v))); e.target.blur(); }
  else if (e.key === 'Escape') e.target.blur();
};
$('pageIn').onblur = () => setPageInfo(pdfV.current, pdfV.pages.length);
function goPageInstant(n) { const pg = pdfV.pages[n - 1]; if (pg) { $('pdfView').scrollTop = pg.div.offsetTop - ($('pdfCol') === document.fullscreenElement ? 0 : 4); renderVisiblePages(); } }
const PRES = { prevZoom: null };
$('btnPresent').onclick = async () => {
  if (document.fullscreenElement) return document.exitFullscreen();
  if (!pdfV.rel) return toast('Compile first');
  const cur = pdfV.current;
  try { await $('pdfCol').requestFullscreen(); } catch { return toast('Full screen is not available here.'); }
  PRES.prevZoom = pdfV.zoom; pdfV.zoom = 'page';
  await loadPdf(pdfV.rel); goPageInstant(cur);
  toast('Full screen: arrow keys or Page Up / Down change the page, Esc leaves.', 3500);
};
document.addEventListener('fullscreenchange', async () => {
  if (document.fullscreenElement || PRES.prevZoom == null) return;
  const cur = pdfV.current; pdfV.zoom = PRES.prevZoom; PRES.prevZoom = null;
  if (pdfV.rel) { await loadPdf(pdfV.rel); goPageInstant(cur); }
});
document.addEventListener('keydown', (e) => {
  if (document.fullscreenElement !== $('pdfCol') || e.target === $('pageIn')) return;
  const n = pdfV.pages.length, c = pdfV.current;
  const go = { ArrowRight: c + 1, ArrowDown: c + 1, PageDown: c + 1, ' ': c + 1, ArrowLeft: c - 1, ArrowUp: c - 1, PageUp: c - 1, Home: 1, End: n }[e.key];
  if (go !== undefined) { e.preventDefault(); goPageInstant(Math.max(1, Math.min(n, go))); }
});

// ---- jump arrows on the divider between the editor and the PDF
{
  const sp = document.querySelector('.splitter[data-target="pdfCol"]');
  const j = document.createElement('div'); j.className = 'jump';
  j.innerHTML = `<button data-d="r" title="Show the cursor's place in the PDF (Ctrl+J)">${SVG('<path d="M5 12h14M13 6l6 6-6 6"/>')}</button>`
    + `<button data-d="l" title="Show the source of the PDF's current place (or double-click the PDF)">${SVG('<path d="M19 12H5M11 6l-6 6 6 6"/>')}</button>`;
  j.addEventListener('pointerdown', (e) => e.stopPropagation());
  j.querySelector('[data-d=r]').onclick = () => syncToPdf();
  j.querySelector('[data-d=l]').onclick = () => syncFromPdf();
  sp.appendChild(j);
}
async function syncFromPdf() {
  if (!S.pdfRel || !pdfV.pages.length || $('pdfCol').classList.contains('hidden')) return toast('Compile first, with the PDF shown.');
  const view = $('pdfView'), y0 = view.scrollTop + view.clientHeight / 3;
  let pg = pdfV.pages[0], n = 1;
  pdfV.pages.forEach((p, i) => { if (p.div.offsetTop <= y0) { pg = p; n = i + 1; } });
  await inverseAt(S.pdfRel, n, pg.div.offsetWidth / 2 / pdfV.scale, Math.max(0, y0 - pg.div.offsetTop) / pdfV.scale);
}

// ------------------------------------------------------------------ FORMATTING TOOLBAR + BREADCRUMBS
const TB = {
  link: SVG('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  ref: SVG('<path d="M4 12h10M10 7l5 5-5 5"/><path d="M19 5v14"/>'),
  cite: SVG('<path d="M6 7h4v4c0 2.2-1.2 3.6-3.5 4.5M14 7h4v4c0 2.2-1.2 3.6-3.5 4.5"/>'),
  figure: SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-9 8"/>'),
  table: SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M3 15h18M10 5v14"/>'),
  ul: SVG('<path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.5" cy="7" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="17" r="1"/>'),
  ol: SVG('<path d="M10 7h10M10 12h10M10 17h10"/><path d="M4 5.5l1.2-.7V9M3.8 14.5c.5-.7 2.2-.6 2 .5-.2.8-2 1.6-2.1 2.5h2.3"/>'),
};
function buildFmtBar() {
  const B = (a, title, html, cls = '') => `<button class="tb ${cls}" data-a="${a}" title="${esc(title)}" data-menu-anchor="1">${html}</button>`;
  const SEP = '<span class="sep"></span>';
  $('fmtBar').innerHTML = [
    `<button class="tb tb-style" data-a="style" title="Paragraph style: normal text or a heading" data-menu-anchor="1"><span id="tbStyleLbl">Normal text</span>${CHEV}</button>`,
    B('bold', 'Bold (Ctrl+B)', '<b>B</b>'), B('italic', 'Italic (Ctrl+I)', '<i>I</i>'),
    SEP,
    B('math', 'Inline maths  $…$', '<span class="tx">$x$</span>'), B('display', 'Equation (numbered, with a label)', '<span class="tx">Σ</span>'),
    B('symbol', 'Insert a symbol: Greek letters, operators, arrows…', '<span class="tx">Ω</span>'),
    SEP,
    B('ref', 'Cross-reference to a label (\\ref)', TB.ref), B('cite', 'Citation (Ctrl+Shift+C)', TB.cite),
    B('footnote', 'Footnote', '<span class="tx">x¹</span>', 'opt'), B('link', 'Link (\\href; needs the hyperref package)', TB.link, 'opt'),
    SEP,
    B('figure', 'Figure', TB.figure), B('table', 'Table (or simply paste cells copied from Excel or Word)', TB.table),
    SEP,
    B('ul', 'Bulleted list', TB.ul, 'opt'), B('ol', 'Numbered list', TB.ol, 'opt'),
    B('comment', 'Comment / uncomment lines (Ctrl+/)', '<span class="tx">%</span>', 'opt'),
  ].join('');
  $('fmtBar').querySelectorAll('.tb').forEach((b) => {
    b.onmousedown = (e) => e.preventDefault();           // keep the editor's selection
    b.onclick = () => { if (b.classList.contains('open')) return closeMenus(); fmtAction(b.dataset.a, b); };
  });
}
buildFmtBar();
new ResizeObserver(() => $('edbar').classList.toggle('narrow', $('edbar').clientWidth < 720)).observe($('edbar'));
// a narrow PDF column (e.g. Claude in its own column): Save PDF becomes an icon so the header stays on one line
new ResizeObserver(() => $('pdfCol').classList.toggle('narrow', $('pdfCol').clientWidth < 460)).observe($('pdfCol'));
function updateEdbar() {
  const lang = S.active ? S.active.model.getLanguageId() : null;
  $('edbar').classList.toggle('hidden', !S.active);
  $('fmtBar').classList.toggle('hidden', !PREF.fmtBar || !(lang === 'latex' || lang === 'markdown'));
  if (window.applyDock) window.applyDock();
  updateCrumbs();
  if (S.active) { refreshDocFlags(); runSyntax(); }
}
const SEC_NAMES = { part: 'Part', chapter: 'Chapter', section: 'Section', subsection: 'Subsection', subsubsection: 'Subsubsection', paragraph: 'Paragraph' };
function updateCrumbs() {
  const el = $('crumbs'); if (!el) return;
  if (!S.active) { el.innerHTML = ''; return; }
  const pos = editor.getPosition(), ln = pos ? pos.lineNumber : 0;
  const chain = [];
  for (const o of outlineItems) { if (o.line > ln) break; while (chain.length && chain[chain.length - 1].level >= o.level) chain.pop(); chain.push(o); }
  el.innerHTML = '';
  const add = (text, title, fn) => {
    if (el.children.length) el.insertAdjacentHTML('beforeend', '<span class="sep">›</span>');
    const b = document.createElement('button'); b.textContent = text; b.title = title; b.onclick = fn; el.appendChild(b);
  };
  add(S.active.path.split('/').pop(), S.active.path + ' (show in Files)', () => { setSidebar(true); setSbTab('files'); });
  for (const o of chain) add(o.title, `Go to “${o.title}” (line ${o.line})`, () => { editor.revealLineNearTop(o.line); editor.setPosition({ lineNumber: o.line, column: 1 }); editor.focus(); });
  // the style box shows what the current line is
  const lbl = $('tbStyleLbl'); if (!lbl || !pos) return;
  const L = S.active.model.getLineContent(ln);
  let m;
  if (isMd()) lbl.textContent = (m = L.match(/^(#{1,6})\s/)) ? 'Heading ' + m[1].length : 'Normal text';
  else lbl.textContent = (m = L.match(/^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*[[{]/)) ? SEC_NAMES[m[1]] : 'Normal text';
}
// make the current line a heading (or normal text again)
function setStyle(kind) {
  if (!S.active) return toast('Open a document first');
  const model = editor.getModel(), ln = editor.getPosition().lineNumber, line = model.getLineContent(ln);
  let text, col;
  if (isMd()) {
    const body = line.replace(/^#{1,6}\s+/, '');
    const lev = { normal: 0, part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4 }[kind];
    text = (lev ? '#'.repeat(lev) + ' ' : '') + body; col = text.length + 1;
  } else {
    const m = line.match(/^(\s*)\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(\[[^\]]*\])?\s*\{/);
    const indent = (m ? m[1] : line.match(/^\s*/)[0]);
    let inner, rest = '';
    if (m) {   // the heading's text, up to its matching }
      let d = 1, j = m[0].length;
      for (; j < line.length; j++) { if (line[j] === '\\') { j++; continue; } if (line[j] === '{') d++; else if (line[j] === '}' && --d === 0) break; }
      inner = line.slice(m[0].length, j); rest = line.slice(j + 1);
    } else inner = line.trim();
    if (kind === 'normal') { text = indent + inner + rest; col = indent.length + inner.length + 1; }
    else { const head = `${indent}\\${kind}${m ? m[3] : ''}{`; text = head + inner + '}' + rest; col = head.length + inner.length + 1; }
  }
  editor.executeEdits('style', [{ range: new monaco.Range(ln, 1, ln, line.length + 1), text }]);
  editor.setPosition({ lineNumber: ln, column: col }); editor.focus();
}
function fmtAction(a, btn) {
  if (!S.active) return toast('Open a document first');
  const md = isMd();
  const anchor = btn || $('mbInsert');
  const sel = selText();
  // buttons that insert something new keep a selected word (e.g. one just made bold): insert after it, never over it
  if (['ref', 'cite', 'symbol', 'figure', 'table'].includes(a) && sel) {
    const r = editor.getSelection();
    editor.setSelection(new monaco.Selection(r.endLineNumber, r.endColumn, r.endLineNumber, r.endColumn));
  }
  switch (a) {
    case 'style': {
      const kinds = md ? [['normal', 'Normal text'], ['section', 'Heading 1'], ['subsection', 'Heading 2'], ['subsubsection', 'Heading 3'], ['paragraph', 'Heading 4']]
        : [['normal', 'Normal text'], ['chapter', 'Chapter'], ['section', 'Section'], ['subsection', 'Subsection'], ['subsubsection', 'Subsubsection'], ['paragraph', 'Paragraph']];
      const cur = $('tbStyleLbl').textContent;
      popMenu(anchor, kinds.map(([k, n]) => [n, () => setStyle(k), { checked: n === cur }])); anchor.classList.add('open'); return;
    }
    case 'bold': return md ? wrapOrSnippet('**', '**') : wrapOrSnippet('\\textbf{', '}');
    case 'italic': return md ? wrapOrSnippet('*', '*') : wrapOrSnippet('\\textit{', '}');
    case 'math': return wrapOrSnippet('$', '$');
    case 'display':
      if (md) return snippetInsert(escSnip(lineLead() + '$$\n') + '${1:' + escSnip(sel) + '}' + escSnip('\n$$\n'));
      return snippetInsert(escSnip(lineLead() + '\\begin{equation}\n  ') + '${1:' + escSnip(sel) + '}' + escSnip('\n  \\label{eq:') + '${2}' + escSnip('}\n\\end{equation}\n'));
    case 'symbol': return symbolPalette(anchor);
    case 'ref':
      if (md) snippetInsert('@$0'); else snippetInsert(escSnip('\\ref{') + '$1' + escSnip('}'));
      setTimeout(() => editor.trigger('folio', 'editor.action.triggerSuggest', {}), 60); return;
    case 'cite': return openCite();
    case 'footnote': return md ? wrapOrSnippet('^[', ']') : wrapOrSnippet('\\footnote{', '}');
    case 'link':
      if (md) return snippetInsert('[${1:' + escSnip(sel || 'text') + '}](${2:https://})');
      return snippetInsert(escSnip('\\href{') + '${1:https://}' + escSnip('}{') + '${2:' + escSnip(sel || 'text') + '}' + escSnip('}'));
    case 'figure':
      popMenu(anchor, [['Picture from this computer…', () => pickFigureFile(), { sub: 'copied into figures/' }], ['Picture already in the project…', later(() => figureFromProject(anchor))],
        ['Empty figure (type the file name)', () => snippetInsert(figureSnippet(''))], '-', { label: 'Tip: you can also paste or drag a picture into the editor' }]);
      anchor.classList.add('open'); return;
    case 'table': return tablePicker(anchor);
    case 'ul': case 'ol': return insertList(a === 'ol');
    case 'comment': editor.focus(); return editor.trigger('folio', 'editor.action.commentLine', {});
  }
}
function insertList(ordered) {
  const md = isMd(), model = editor.getModel(), sel = editor.getSelection();
  const lines = selText().split('\n').map((l) => l.trim()).filter(Boolean);
  if (md) {
    if (lines.length) editor.executeEdits('list', [{ range: sel, text: lines.map((l, i) => (ordered ? `${i + 1}. ` : '- ') + l.replace(/^([-*+]|\d+[.)])\s+/, '')).join('\n') }]);
    else snippetInsert(escSnip(lineLead()) + (ordered ? '1. $0' : '- $0'));
    return editor.focus();
  }
  const env = ordered ? 'enumerate' : 'itemize';
  if (lines.length) editor.executeEdits('list', [{ range: sel, text: `\\begin{${env}}\n${lines.map((l) => '  \\item ' + l.replace(/^\\item\s*/, '')).join('\n')}\n\\end{${env}}` }]);
  else snippetInsert(escSnip(lineLead() + `\\begin{${env}}\n  \\item `) + '$0' + escSnip(`\n\\end{${env}}\n`));
  editor.focus();
  void model;
}
// figures: a picture from this computer (copied into figures/) or one already in the project
let figInput = null;
function pickFigureFile() {
  if (!S.active) return toast('Open a document first');
  if (!figInput) { figInput = document.createElement('input'); figInput.type = 'file'; figInput.accept = 'image/*,.pdf,.eps'; figInput.hidden = true; document.body.appendChild(figInput); figInput.onchange = () => { [...figInput.files].forEach((f) => insertFigureFile(f)); figInput.value = ''; }; }
  figInput.click();
}
function figureSnippet(rel) {
  const base = (S.main || S.active.path).split('/').slice(0, -1).join('/');
  const relp = rel && base && rel.startsWith(base + '/') ? rel.slice(base.length + 1) : rel;
  const label = (relp || 'figure').split('/').pop().replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '-').toLowerCase();
  const file = relp ? escSnip(relp) : '${3:figures/file.png}';
  if (isMd()) return escSnip(lineLead()) + '![${1:Caption}](' + file + (/\.qmd$/i.test(S.active.path) ? '){#fig-' + escSnip(label) + ' width=80%}\n' : ')\n');
  return escSnip(lineLead() + '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{') + file
    + escSnip('}\n  \\caption{') + '${1:Caption}' + escSnip('}\n  \\label{fig:') + '${2:' + escSnip(label) + '}' + escSnip('}\n\\end{figure}\n');
}
function figureFromProject(anchor) {
  const imgs = flatFiles(S.tree).filter((f) => /\.(png|jpe?g|pdf|eps|svg)$/i.test(f) && !/(^|\/)attachments\/\.text\//.test(f));
  const mainPdfs = new Set(flatFiles(S.tree).filter(isMainCandidate).map((f) => f.replace(/\.[^.]+$/, '.pdf').toLowerCase()));
  const list = imgs.filter((f) => !mainPdfs.has(f.toLowerCase())).slice(0, 40);
  if (!list.length) return toast('There are no pictures in this project yet. Use “Picture from this computer…”, or paste a picture into the editor.', 5000);
  popMenu(anchor, [{ label: 'Pictures in this project' }, ...list.map((f) => [f.split('/').pop(), () => snippetInsert(figureSnippet(f)), { sub: f.includes('/') ? f.split('/').slice(0, -1).join('/') : '' }])]);
}

// ---- small pop-overs (table size picker, symbol palette)
function closePops() { document.querySelectorAll('.pop').forEach((p) => p.remove()); document.querySelectorAll('.fmtbar .open').forEach((b) => b.classList.remove('open')); }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('.pop') && !e.target.closest('[data-menu-anchor]')) closePops(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.querySelector('.pop')) { closePops(); editor.focus(); } });
function showPop(pop, anchor) {
  closeMenus(); closePops();
  document.body.appendChild(pop); placeMenu(pop, anchor, false, false);
  if (anchor.classList.contains('tb')) anchor.classList.add('open');
}
function tablePicker(anchor) {
  if (!S.active) return toast('Open a document first');
  const R = 10, C = 8, pop = document.createElement('div'); pop.className = 'pop';
  pop.innerHTML = `<div class="tgrid" style="grid-template-columns:repeat(${C},18px)">${'<span></span>'.repeat(R * C)}</div><div class="tpick-label">Choose the size: rows × columns</div>
    <div class="tpick-note">Tip: you can also copy cells in Excel or Word and paste them into the editor (Ctrl+V). Folio turns them into a table.</div>`;
  const cells = [...pop.querySelectorAll('.tgrid span')];
  cells.forEach((c, k) => {
    const r = Math.floor(k / C) + 1, col = (k % C) + 1;
    c.onmouseenter = () => { cells.forEach((x, q) => x.classList.toggle('on', Math.floor(q / C) < r && q % C < col)); pop.querySelector('.tpick-label').textContent = `${r} × ${col} table (rows × columns)`; };
    c.onclick = () => { closePops(); insertTable(r, col); };
  });
  showPop(pop, anchor);
}
async function insertTable(rows, cols) {
  if (!S.active) return;
  let n = 0;
  const ph = (d = '') => '${' + (++n) + (d ? ':' + escSnip(d) : '') + '}';
  if (isMd()) {
    const line = (f) => '| ' + Array.from({ length: cols }, (_, c) => f(c)).join(' | ') + ' |';
    let s = escSnip(lineLead()) + line((c) => ph('Column ' + (c + 1))) + '\n' + line(() => '---') + '\n';
    for (let r = 1; r < rows; r++) s += line(() => ph()) + '\n';
    return snippetInsert(s + escSnip('\n: ') + ph('Caption') + '\n');
  }
  const bt = DOCF.booktabs;
  let s = escSnip(lineLead() + '\\begin{table}[htbp]\n  \\centering\n  \\caption{') + ph('Caption') + escSnip('}\n  \\label{tab:') + ph('label') + escSnip('}\n  \\begin{tabular}{' + 'l' + 'c'.repeat(cols - 1) + '}\n    ' + (bt ? '\\toprule' : '\\hline') + '\n');
  for (let r = 0; r < rows; r++) {
    s += '    ' + Array.from({ length: cols }, () => ph()).join(' & ') + escSnip(' \\\\') + '\n';
    if (r === 0 && rows > 1) s += escSnip('    ' + (bt ? '\\midrule' : '\\hline')) + '\n';
  }
  s += escSnip('    ' + (bt ? '\\bottomrule' : '\\hline') + '\n  \\end{tabular}\n\\end{table}\n');
  snippetInsert(s);
}
// what the document loads (booktabs for nicer table rules), checked when a file is opened or saved
const DOCF = { booktabs: false, at: 0 };
async function refreshDocFlags() {
  if (!S.active) return;
  try {
    const txt = (await fileText(S.main || S.active.path)) + '\n' + S.active.model.getValue().slice(0, 20000);
    DOCF.booktabs = /\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bbooktabs\b/.test(txt);
    EQ.macros = parseMacros(txt); DOCF.at = Date.now();
  } catch {}
}

// ------------------------------------------------------------------ PASTE FROM EXCEL / WORD
// Cells copied from Excel, Word, Google Docs or a web page become a LaTeX (or Markdown) table; text copied from Word or
// Google Docs keeps bold, italics, lists and headings, and characters LaTeX treats as special (% & $ # _) are escaped.
// Anything else is pasted exactly as before. A button in the message undoes it and pastes the plain text instead.
const texEsc = (s) => s.replace(/\\/g, '\u0000').replace(/([&%$#_{}])/g, '\\$1').replace(/~/g, '\\textasciitilde{}').replace(/\^/g, '\\textasciicircum{}')
  .replace(/\u0000/g, '\\textbackslash{}').replace(/“/g, '``').replace(/”/g, "''").replace(/‘/g, '`').replace(/’/g, "'").replace(/—/g, '---').replace(/–/g, '--').replace(/…/g, '\\ldots{}');
const cellText = (el) => (el.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
function htmlTableRows(tbl) {
  const rows = [];
  for (const tr of tbl.rows) {
    if ((tr.getAttribute('style') || '').replace(/\s/g, '').includes('display:none')) continue;
    rows.push([...tr.cells].map((td) => ({ text: cellText(td), span: Math.max(1, Math.min(50, td.colSpan || 1)) })));
  }
  return trimRows(rows);
}
function tsvRows(text) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length < 2 && !lines[0].includes('\t')) return null;
  const counts = lines.filter((l) => l.trim()).map((l) => l.split('\t').length);
  if (!counts.length || Math.max(...counts) < 2) return null;
  if (counts.some((c) => c !== counts[0])) return null;      // not a clean grid: paste as text
  return trimRows(lines.map((l) => l.split('\t').map((c) => ({ text: c.replace(/^"([\s\S]*)"$/, '$1').replace(/""/g, '"').replace(/\s+/g, ' ').trim(), span: 1 }))));
}
function trimRows(rows) {
  rows = rows.filter((r) => r.some((c) => c.text));
  for (;;) {   // drop empty columns at the right
    const w = Math.max(0, ...rows.map((r) => r.length));
    if (w < 2 || !rows.every((r) => r.length < w || (!r[w - 1].text && r[w - 1].span === 1))) break;
    for (const r of rows) if (r.length === w) r.pop();
  }
  return rows;
}
function tableOut(rows, { md, booktabs, rowsOnly }) {
  const ncol = Math.max(...rows.map((r) => r.reduce((a, c) => a + c.span, 0)));
  if (md) {
    const line = (r) => { const cells = []; for (const c of r) { cells.push(c.text.replace(/\|/g, '\\|')); for (let k = 1; k < c.span; k++) cells.push(''); } while (cells.length < ncol) cells.push(''); return '| ' + cells.join(' | ') + ' |'; };
    return [line(rows[0]), '|' + ' --- |'.repeat(ncol), ...rows.slice(1).map(line)].join('\n');
  }
  const row = (r) => {
    const out = []; let used = 0;
    for (const c of r) { const t = texEsc(c.text); out.push(c.span > 1 ? `\\multicolumn{${c.span}}{c}{${t}}` : t); used += c.span; }
    while (used < ncol) { out.push(''); used++; }
    return out.join(' & ') + ' \\\\';
  };
  if (rowsOnly) return rows.map(row).join('\n');
  const rule = (k) => '    ' + (booktabs ? ['\\toprule', '\\midrule', '\\bottomrule'][k] : '\\hline');
  const body = [rule(0), '    ' + row(rows[0])];
  if (rows.length > 1) body.push(rule(1), ...rows.slice(1).map((r) => '    ' + row(r)));
  body.push(rule(2));
  return ['\\begin{table}[htbp]', '  \\centering', '  \\caption{Caption}', '  \\label{tab:label}', `  \\begin{tabular}{l${'c'.repeat(ncol - 1)}}`, ...body, '  \\end{tabular}', '\\end{table}'].join('\n');
}
const cellCount = (rows) => rows.reduce((a, r) => a + r.length, 0);
// formatted text from Word / Google Docs / LibreOffice → LaTeX or Markdown
function richOut(root, { md, booktabs }) {
  const blocks = []; let buf = '', run = { k: null, f: null, t: '' }, list = null, depth = 0;
  const fk = (f) => [f.b, f.i, f.u, f.sup, f.sub, f.a].join('|');
  const wrap = (t, f) => {
    const m = t.match(/^(\s*)([\s\S]*?)(\s*)$/); let x = md ? m[2] : texEsc(m[2]);
    if (!x) return t;
    if (md) { if (f.b) x = `**${x}**`; if (f.i) x = `*${x}*`; if (f.sup) x = `^${x}^`; if (f.sub) x = `~${x}~`; if (f.a) x = `[${x}](${f.a})`; }
    else {
      if (f.sup) x = `\\textsuperscript{${x}}`; if (f.sub) x = `\\textsubscript{${x}}`; if (f.u && !f.a) x = `\\underline{${x}}`;
      if (f.i) x = `\\textit{${x}}`; if (f.b) x = `\\textbf{${x}}`; if (f.a) x = `\\href{${f.a.replace(/([%#&])/g, '\\$1')}}{${x}}`;
    }
    return m[1] + x + m[3];
  };
  const flushRun = () => { if (run.t) buf += wrap(run.t, run.f); run = { k: null, f: null, t: '' }; };
  const tidy = (t) => t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
  const closeList = () => { if (list && !depth) { blocks.push(listOut(list.items, list.ordered)); list = null; } };
  const flushPara = () => {
    flushRun();
    if (depth) { if (buf && !/\s$/.test(buf)) buf += ' '; return; }
    const t = tidy(buf); buf = ''; if (t) { closeList(); blocks.push(t); }
  };
  const block = (out) => { if (depth) { flushRun(); buf += '\n' + out + '\n'; } else { flushPara(); closeList(); blocks.push(out); } };
  const listOut = (items, ordered) => (md ? items.map((t, i) => (ordered ? `${i + 1}. ` : '- ') + t).join('\n')
    : `\\begin{${ordered ? 'enumerate' : 'itemize'}}\n${items.map((t) => '  \\item ' + t).join('\n')}\n\\end{${ordered ? 'enumerate' : 'itemize'}}`);
  const heading = (lev, t) => (md ? '#'.repeat(lev) + ' ' + t : `\\${['section', 'subsection', 'subsubsection', 'paragraph'][Math.min(lev, 4) - 1]}{${t}}`);
  const fmtOf = (el, p) => {
    const f = { ...p }, tag = el.tagName.toUpperCase(), st = (el.getAttribute('style') || '').toLowerCase();
    if (tag === 'B' || tag === 'STRONG') f.b = true; if (tag === 'I' || tag === 'EM') f.i = true; if (tag === 'U') f.u = true;
    if (tag === 'SUP') f.sup = true; if (tag === 'SUB') f.sub = true;
    const fw = st.match(/font-weight:\s*([a-z0-9]+)/); if (fw) f.b = /bold|[6-9]00/.test(fw[1]);
    const fs = st.match(/font-style:\s*([a-z]+)/); if (fs) f.i = fs[1] === 'italic';
    if (/text-decoration[^;]*underline/.test(st)) f.u = true;
    const va = st.match(/vertical-align:\s*(super|sub)/); if (va) f[va[1] === 'super' ? 'sup' : 'sub'] = true;
    const href = tag === 'A' ? el.getAttribute('href') || '' : '';
    if (/^(https?:|mailto:)/i.test(href)) f.a = href;
    return f;
  };
  const text = (s, f) => {
    s = s.replace(/[\s\u00a0]+/g, ' '); if (!s) return;
    const k = fk(f); if (k !== run.k) { flushRun(); run.k = k; run.f = f; } run.t += s;
  };
  const sub = (n, f) => {
    const save = { buf, run }; buf = ''; run = { k: null, f: null, t: '' }; depth++;
    walk(n, fmtOf(n, f)); flushRun(); const t = tidy(buf);
    depth--; buf = save.buf; run = save.run; return t;
  };
  const walk = (node, f) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { text(n.nodeValue, f); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toUpperCase(), st = (n.getAttribute('style') || '').toLowerCase().replace(/\s+/g, '');
      if (/^(STYLE|SCRIPT|HEAD|META|TITLE|LINK|TEMPLATE|SVG|IMG|BUTTON|INPUT)$/.test(tag) || tag.includes(':')) continue;
      if (st.includes('mso-list:ignore') || st.includes('display:none')) continue;
      if (tag === 'BR') { flushPara(); continue; }
      if (/^H[1-6]$/.test(tag)) { const t = sub(n, f); if (t) block(heading(+tag[1], t)); continue; }
      if (tag === 'UL' || tag === 'OL') { const items = [...n.children].filter((c) => c.tagName === 'LI').map((li) => sub(li, f)).filter(Boolean); if (items.length) block(listOut(items, tag === 'OL')); continue; }
      if (tag === 'TABLE') {
        const rows = htmlTableRows(n);
        if (cellCount(rows) >= 2) block(tableOut(rows, { md, booktabs })); else if (rows.length) text(rows[0][0].text, f);
        continue;
      }
      if (tag === 'P' && st.includes('mso-list:') && !depth) {   // Word's list paragraphs
        flushPara();
        const ig = n.querySelector('[style*="mso-list"]'), mark = ig ? cellText(ig) : '';
        const ordered = /^\(?[0-9a-zA-Z]{1,3}[.)]/.test(mark);
        const t = sub(n, f);
        if (list && list.ordered !== ordered) closeList();
        if (!list) list = { ordered, items: [] };
        if (t) list.items.push(t);
        continue;
      }
      if (/^(P|DIV|SECTION|ARTICLE|BLOCKQUOTE|PRE|LI|TR|TD|TH|CENTER|MAIN|HEADER|FOOTER|BODY|HTML)$/.test(tag)) { flushPara(); walk(n, fmtOf(n, f)); flushPara(); continue; }
      walk(n, fmtOf(n, f));
    }
  };
  walk(root, {}); flushPara(); depth = 0; closeList();
  return blocks.join('\n\n');
}
// returns { text, what } or null (= paste normally)
function convertPaste(html, plain, { md = false, booktabs = false, inTabular = false } = {}) {
  let doc = null;
  if (html) { try { doc = new DOMParser().parseFromString(html, 'text/html'); } catch {} }
  const office = !!html && /urn:schemas-microsoft-com:office:(word|excel)|docs-internal-guid|content="?LibreOffice|ProgId content="?(Word|Excel)|class="?Mso|mso-/i.test(html);
  // 1) a table (Excel, Word, Google Sheets, a web page): only when the table is (nearly) all that was copied
  let rows = null;
  const tbl = doc && doc.querySelector('table');
  if (tbl) {
    const r = htmlTableRows(tbl), all = cellText(doc.body), inTbl = cellText(tbl);
    if (cellCount(r) >= 2 && inTbl.length >= all.length * 0.8) rows = r;
  }
  if (!rows && !doc?.querySelector('table') && plain) rows = tsvRows(plain);
  if (rows && rows.length && (rows.length > 1 || inTabular)) {
    if (inTabular && !md) return { text: tableOut(rows, { rowsOnly: true }), what: `${rows.length} table row${rows.length > 1 ? 's' : ''}`, table: true };
    const ncol = Math.max(...rows.map((r) => r.reduce((a, c) => a + c.span, 0)));
    return { text: tableOut(rows, { md, booktabs }), what: `a table (${rows.length} rows × ${ncol} columns)`, table: true };
  }
  // 2) formatted text from Word / Google Docs / LibreOffice
  if (doc && office) {
    const out = richOut(doc.body, { md, booktabs });
    if (!out || out === (plain || '').trim()) return null;
    return { text: out, what: md ? 'formatted text (bold, italics, lists kept)' : 'formatted text (bold, italics, lists kept; % & $ # _ escaped)' };
  }
  return null;
}
function cursorInTabular() {
  const m = editor.getModel(), p = editor.getPosition(); if (!m || !p) return false;
  const before = m.getValueInRange(new monaco.Range(1, 1, p.lineNumber, p.column));
  let last = null; for (const x of before.matchAll(/\\(begin|end)\{(tabular\*?|tabularx|tabulary|longtable|array|threeparttable)\}/g)) if (!x[2].startsWith('three')) last = x[1];
  return last === 'begin';
}
window.addEventListener('paste', (e) => {
  if (!inEditorEl(e) || !S.active || e.defaultPrevented) return;
  const cd = e.clipboardData; if (!cd) return;
  if ([...cd.types].includes('vscode-editor-data')) return;       // copied inside the editor itself
  const lang = editor.getModel()?.getLanguageId(); if (lang !== 'latex' && lang !== 'markdown') return;
  const html = cd.getData('text/html'), plain = cd.getData('text/plain');
  let conv = null;
  try { conv = convertPaste(html, plain, { md: lang === 'markdown', booktabs: DOCF.booktabs, inTabular: lang === 'latex' && cursorInTabular() }); } catch { conv = null; }
  if (!conv) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const sel = editor.getSelection();
  const text = (conv.table && !conv.text.startsWith('  ') && lineLead() ? '\n' : '') + conv.text + (conv.table ? '\n' : '');
  editor.pushUndoStop();
  editor.executeEdits('paste', [{ range: sel, text, forceMoveMarkers: true }]);
  editor.pushUndoStop();
  toast(`Pasted as ${conv.what}.`, 7000, { label: 'Paste as plain text instead', fn: () => {
    editor.focus(); editor.trigger('folio', 'undo', {});
    editor.executeEdits('paste', [{ range: editor.getSelection(), text: plain, forceMoveMarkers: true }]);
  } });
}, true);

// ------------------------------------------------------------------ LATEX SCAN: maths regions + "check while typing"
const VERB_ENVS = /^(verbatim|Verbatim|lstlisting|minted|comment|filecontents|alltt|BVerbatim|LVerbatim)\*?$/;
const MATH_ENVS = /^(equation|align|gather|multline|flalign|alignat|eqnarray|displaymath|math|dmath|split)\*?$/;
const DEF_CMDS = /^(newcommand|renewcommand|providecommand|def|gdef|edef|xdef|newenvironment|renewenvironment|DeclareRobustCommand|NewDocumentCommand|RenewDocumentCommand|NewDocumentEnvironment|let|newcolumntype|DeclareMathOperator)$/;
function scanTex(text) {
  const probs = [], regions = [], braces = [], envs = [];
  const hasClass = /\\documentclass/.test(text);
  let inDoc = !hasClass, math = null, inDef = false, defBase = 0, i = 0;
  const n = text.length;
  const lineEnd = (k) => { const e = text.indexOf('\n', k); return e < 0 ? n : e; };
  while (i < n) {
    const c = text[i];
    if (c === '%') { i = lineEnd(i); continue; }
    if (c === '\\') {
      const start = i; i++;
      const m = /^[a-zA-Z@]+/.exec(text.slice(i, i + 40));
      const cmd = m ? m[0] : text[i] || '';
      i += cmd.length || 1;
      if (!m) {
        if (cmd === '[' && !math) math = { kind: '[', off: start, body: i };
        else if (cmd === ']' && math && math.kind === '[') { regions.push({ start: math.off, end: i, bodyStart: math.body, bodyEnd: start, display: true }); math = null; }
        else if (cmd === '(' && !math) math = { kind: '(', off: start, body: i };
        else if (cmd === ')' && math && math.kind === '(') { regions.push({ start: math.off, end: i, bodyStart: math.body, bodyEnd: start, display: false }); math = null; }
        continue;
      }
      if (cmd === 'verb' || cmd === 'lstinline') {
        if (text[i] === '*') i++;
        const d = text[i]; if (!d || d === '{' || /\s/.test(d)) continue;
        const e = text.indexOf(d, i + 1); i = e < 0 || e > lineEnd(i) ? lineEnd(i) : e + 1; continue;
      }
      if (DEF_CMDS.test(cmd)) { if (!inDef) { inDef = true; defBase = braces.length; } continue; }
      if (cmd === 'begin' || cmd === 'end') {
        const b = /^\s*\{([^{}\n]*)\}/.exec(text.slice(i, i + 80));
        if (!b) continue;
        i += b[0].length;
        const name = b[1].trim(), tokLen = i - start;
        if (inDef) continue;
        if (cmd === 'begin') {
          if (VERB_ENVS.test(name)) {
            const e = text.indexOf(`\\end{${name}}`, i);
            if (e < 0) { probs.push({ off: start, len: tokLen, msg: `\\begin{${name}} is never closed with \\end{${name}}.` }); i = n; } else i = e + name.length + 6;
            continue;
          }
          if (name === 'document') inDoc = true;
          if (inDoc) envs.push({ name, off: start, len: tokLen });
          if (MATH_ENVS.test(name) && !math) math = { kind: 'env', env: name, off: start, body: i };
        } else {
          if (math && math.kind === 'env' && math.env === name) { regions.push({ start: math.off, end: i, bodyStart: math.body, bodyEnd: start, display: true, env: name }); math = null; }
          if (!inDoc) continue;
          const top = envs[envs.length - 1];
          if (top && top.name === name) envs.pop();
          else {
            let k = envs.length - 1; while (k >= 0 && envs[k].name !== name) k--;
            if (k >= 0) {
              for (let q = envs.length - 1; q > k; q--) probs.push({ off: envs[q].off, len: envs[q].len, msg: `\\begin{${envs[q].name}} is never closed: \\end{${name}} comes first. Add \\end{${envs[q].name}} before it.` });
              envs.length = k;
            } else probs.push({ off: start, len: tokLen, msg: `\\end{${name}} has no matching \\begin{${name}}.` });
          }
        }
        continue;
      }
      continue;
    }
    if (c === '{') { braces.push(i); i++; continue; }
    if (c === '}') {
      if (braces.length) braces.pop(); else probs.push({ off: i, len: 1, msg: 'This } has no matching {.' });
      i++; continue;
    }
    if (c === '$') {
      if (text[i + 1] === '$') {
        if (!math) math = { kind: '$$', off: i, body: i + 2 };
        else if (math.kind === '$$') { regions.push({ start: math.off, end: i + 2, bodyStart: math.body, bodyEnd: i, display: true }); math = null; }
        i += 2; continue;
      }
      if (!math) math = { kind: '$', off: i, body: i + 1 };
      else if (math.kind === '$') { regions.push({ start: math.off, end: i + 1, bodyStart: math.body, bodyEnd: i, display: false }); math = null; }
      i++; continue;
    }
    if (c === '\n') {
      if (inDef && braces.length <= defBase) inDef = false;
      // a blank line ends a paragraph: inline maths must be closed by then
      let k = i + 1; while (k < n && (text[k] === ' ' || text[k] === '\t' || text[k] === '\r')) k++;
      if (text[k] === '\n' && math && (math.kind === '$' || math.kind === '(' || math.kind === '$$')) {
        probs.push({ off: math.off, len: math.kind === '$$' ? 2 : 1, msg: math.kind === '(' ? 'This \\( starts maths that is not closed with \\) before the paragraph ends.' : `This ${math.kind} starts maths that is not closed before the paragraph ends (a blank line).` });
        math = null;
      }
    }
    i++;
  }
  if (math) probs.push({ off: math.off, len: 1, msg: math.kind === 'env' ? `\\begin{${math.env}} is never closed.` : 'This maths is never closed.' });
  for (const e of envs.slice(-5)) if (e.name !== 'document' || hasClass) probs.push({ off: e.off, len: e.len, msg: `\\begin{${e.name}} is never closed with \\end{${e.name}}.` });
  for (const b of braces.slice(-3)) probs.push({ off: b, len: 1, msg: 'This { is never closed with a matching }.' });
  return { regions, probs: probs.slice(0, 30) };
}
// Markdown / Quarto: $…$ and $$…$$ outside code
function mdMathRegions(text) {
  const masked = text.replace(/^(\s*)(```|~~~)[\s\S]*?^\s*\2/gm, (m) => m.replace(/[^\n]/g, ' ')).replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
  const out = [];
  for (const m of masked.matchAll(/\$\$([\s\S]+?)\$\$|\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$/g)) {
    const dd = m[0].startsWith('$$');
    out.push({ start: m.index, end: m.index + m[0].length, bodyStart: m.index + (dd ? 2 : 1), bodyEnd: m.index + m[0].length - (dd ? 2 : 1), display: dd });
  }
  return out;
}
const RG = { model: null, ver: -1, data: null };
function scanFor(model) {
  if (RG.model === model && RG.ver === model.getVersionId()) return RG.data;
  const text = model.getValue(), lang = model.getLanguageId();
  const data = lang === 'markdown' ? { regions: mdMathRegions(text), probs: [] } : lang === 'latex' && text.length < 800000 ? scanTex(text) : { regions: [], probs: [] };
  RG.model = model; RG.ver = model.getVersionId(); RG.data = data;
  return data;
}
function mathRegionAt(model, off) { return scanFor(model).regions.find((r) => off > r.start && off < r.end) || null; }
let syntaxT = 0;
function runSyntax() {
  clearTimeout(syntaxT);
  syntaxT = setTimeout(() => {
    for (const t of S.tabs) if (t !== S.active || !PREF.syntaxCheck) monaco.editor.setModelMarkers(t.model, 'syntax', []);
    const model = editor.getModel();
    if (!model || !PREF.syntaxCheck || model.getLanguageId() !== 'latex') return;
    const { probs } = scanFor(model);
    monaco.editor.setModelMarkers(model, 'syntax', probs.map((p) => {
      const a = model.getPositionAt(p.off), b = model.getPositionAt(p.off + p.len);
      return { severity: monaco.MarkerSeverity.Warning, message: p.msg, source: 'Folio check', startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column };
    }));
  }, 900);
}
editor.onDidChangeModelContent(() => runSyntax());

// ------------------------------------------------------------------ EQUATION PREVIEW (KaTeX)
const EQ = { katex: null, loading: null, macros: {}, el: null, region: null, model: null, timer: 0, hoverT: 0, dismissed: -1, overPop: false };
async function getKatex() {
  if (EQ.katex) return EQ.katex;
  EQ.loading = EQ.loading || (async () => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'vendor/katex/katex.min.css'; document.head.appendChild(l);
    return (await import('./vendor/katex/katex.mjs')).default;
  })();
  try { EQ.katex = await EQ.loading; } catch { EQ.loading = null; }
  return EQ.katex;
}
// \newcommand, \renewcommand, \DeclareMathOperator and \def from the preamble, so your own macros show correctly
function parseMacros(txt) {
  const out = {};
  const body = (k) => { let d = 0, j = k; for (; j < txt.length; j++) { if (txt[j] === '\\') { j++; continue; } if (txt[j] === '{') d++; else if (txt[j] === '}' && --d === 0) break; } return d === 0 ? txt.slice(k + 1, j) : null; };
  for (const m of txt.matchAll(/\\(?:re)?newcommand\*?\s*\{?\s*(\\[a-zA-Z@]+)\s*\}?\s*(?:\[(\d)\])?\s*(\[[^\]]*\])?\s*(?=\{)/g)) {
    if (m[3]) continue; const b = body(m.index + m[0].length); if (b != null) out[m[1]] = b;
  }
  for (const m of txt.matchAll(/\\DeclareMathOperator(\*?)\s*\{?\s*(\\[a-zA-Z]+)\s*\}?\s*(?=\{)/g)) {
    const b = body(m.index + m[0].length); if (b != null) out[m[2]] = `\\operatorname${m[1]}{${b}}`;
  }
  for (const m of txt.matchAll(/\\def\s*(\\[a-zA-Z@]+)\s*(?=\{)/g)) { const b = body(m.index + m[0].length); if (b != null && !(m[1] in out)) out[m[1]] = b; }
  return out;
}
function eqTex(model, r) {
  let tex = model.getValue().slice(r.bodyStart, r.bodyEnd).replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(nonumber|notag)\b/g, '');
  const base = (r.env || '').replace('*', '');
  if (/^(align|flalign|eqnarray)$/.test(base)) tex = `\\begin{aligned}${tex}\\end{aligned}`;
  else if (base === 'alignat') tex = `\\begin{aligned}${tex.replace(/^\s*\{\d+\}/, '')}\\end{aligned}`;
  else if (/^(gather|multline)$/.test(base)) tex = `\\begin{gathered}${tex}\\end{gathered}`;
  else if (base === 'split') tex = `\\begin{aligned}${tex}\\end{aligned}`;
  return tex.trim();
}
function hideEq() { if (EQ.el) EQ.el.remove(); EQ.el = null; EQ.region = null; }
async function showEqAt(model, off) {
  if (!PREF.eqPreview || !model) return hideEq();
  const r = mathRegionAt(model, off);
  if (!r || r.start === EQ.dismissed) return hideEq();
  const tex = eqTex(model, r);
  if (!tex) return hideEq();
  const k = await getKatex(); if (!k) return;
  if (editor.getModel() !== model) return;
  if (Date.now() - DOCF.at > 15000) refreshDocFlags();
  let html;
  try { html = k.renderToString(tex, { displayMode: r.display, throwOnError: false, macros: { ...EQ.macros }, strict: 'ignore', trust: false, output: 'html' }); }
  catch (e) { html = `<span class="katex-error">${esc(e.message)}</span>`; }
  if (!EQ.el) {
    EQ.el = document.createElement('div'); EQ.el.className = 'eqprev'; document.body.appendChild(EQ.el);
    EQ.el.onmouseenter = () => { EQ.overPop = true; }; EQ.el.onmouseleave = () => { EQ.overPop = false; };
    EQ.el.title = 'Preview of the maths (Esc hides it). The PDF may differ slightly.';
  }
  EQ.el.innerHTML = html; EQ.region = r; EQ.model = model;
  placeEq();
}
function placeEq() {
  const r = EQ.region, el = EQ.el; if (!r || !el) return;
  const model = EQ.model, er = $('editor').getBoundingClientRect();
  const a = editor.getScrolledVisiblePosition(model.getPositionAt(r.start)), b = editor.getScrolledVisiblePosition(model.getPositionAt(r.end));
  if (!a || !b) return hideEq();
  const h = el.offsetHeight, w = el.offsetWidth;
  const visA = a.top >= 0 && a.top <= er.height, visB = b.top >= 0 && b.top <= er.height;
  const spans = a.top < 0 && b.top > er.height;   // a long equation that fills the view: keep the preview at the top
  if (!visA && !visB && !spans) { el.style.visibility = 'hidden'; return; }
  el.style.visibility = '';
  let y = visA ? er.top + a.top - h - 6 : -1;
  if (y < er.top + 2) y = spans ? er.top + 4 : er.top + (visB ? b.top + b.height : a.top + a.height) + 6;
  const x = Math.max(er.left + 8, Math.min(er.left + a.left - 12, innerWidth - w - 8));
  el.style.left = x + 'px'; el.style.top = Math.max(4, y) + 'px';
}
const eqFromCursor = () => {
  clearTimeout(EQ.timer);
  EQ.timer = setTimeout(() => {
    const m = editor.getModel(), p = editor.getPosition();
    if (!m || !p || !editor.hasTextFocus()) { if (!EQ.overPop && !EQ.hover) hideEq(); return; }
    const off = m.getOffsetAt(p);
    if (EQ.dismissed >= 0 && !(mathRegionAt(m, off) && mathRegionAt(m, off).start === EQ.dismissed)) EQ.dismissed = -1;
    showEqAt(m, off);
  }, 140);
};
editor.onDidChangeCursorPosition(eqFromCursor);
editor.onDidChangeModelContent(() => { if (EQ.el) eqFromCursor(); });
editor.onDidScrollChange(() => { if (EQ.el) requestAnimationFrame(placeEq); });
editor.onDidBlurEditorText(() => setTimeout(() => { if (!EQ.overPop && !editor.hasTextFocus() && !EQ.hover) hideEq(); }, 200));
editor.onMouseMove((e) => {
  clearTimeout(EQ.hoverT);
  const pos = e.target && e.target.position; const m = editor.getModel();
  if (!pos || !m || !PREF.eqPreview) return;
  EQ.hoverT = setTimeout(() => {
    const off = m.getOffsetAt(pos), r = mathRegionAt(m, off);
    const curOff = editor.getPosition() ? m.getOffsetAt(editor.getPosition()) : -1;
    if (r) { EQ.hover = true; showEqAt(m, off); }
    else if (EQ.hover) { EQ.hover = false; if (!(editor.hasTextFocus() && mathRegionAt(m, curOff))) hideEq(); else eqFromCursor(); }
  }, 280);
});
editor.onMouseLeave(() => { clearTimeout(EQ.hoverT); setTimeout(() => { if (EQ.hover && !EQ.overPop) { EQ.hover = false; eqFromCursor(); } }, 250); });
editor.onKeyDown((e) => { if (e.keyCode === monaco.KeyCode.Escape && EQ.el) { EQ.dismissed = EQ.region ? EQ.region.start : -1; hideEq(); } });
editor.onDidChangeModel(() => { hideEq(); EQ.dismissed = -1; });

// ------------------------------------------------------------------ SYMBOL PALETTE
const SYMS = {
  Greek: 'α alpha|β beta|γ gamma|δ delta|ϵ epsilon|ε varepsilon|ζ zeta|η eta|θ theta|ϑ vartheta|ι iota|κ kappa|λ lambda|μ mu|ν nu|ξ xi|π pi|ρ rho|σ sigma|τ tau|υ upsilon|ϕ phi|φ varphi|χ chi|ψ psi|ω omega|Γ Gamma|Δ Delta|Θ Theta|Λ Lambda|Ξ Xi|Π Pi|Σ Sigma|Υ Upsilon|Φ Phi|Ψ Psi|Ω Omega',
  Operators: '× times|÷ div|± pm|∓ mp|· cdot|∘ circ|∗ ast|⊗ otimes|⊕ oplus|∑ sum|∏ prod|∫ int|∬ iint|∮ oint|∂ partial|∇ nabla|√ sqrt{}|a⁄b frac{}{}|∞ infty|∪ cup|∩ cap|∖ setminus|∧ wedge|∨ vee|¬ neg|lim lim|max max|min min|sup sup|inf inf|log log|ln ln|exp exp|E mathbb{E}',
  Relations: '≠ neq|≈ approx|≡ equiv|∼ sim|≃ simeq|≅ cong|∝ propto|≤ leq|≥ geq|≪ ll|≫ gg|≺ prec|≻ succ|∈ in|∉ notin|∋ ni|⊂ subset|⊆ subseteq|⊃ supset|⊇ supseteq|∅ emptyset|∀ forall|∃ exists|⊥ perp|∥ parallel|∣ mid|⊢ vdash',
  Arrows: '→ rightarrow|← leftarrow|↔ leftrightarrow|⇒ Rightarrow|⇐ Leftarrow|⇔ Leftrightarrow|↦ mapsto|⟶ longrightarrow|⟹ Longrightarrow|⟺ iff|↑ uparrow|↓ downarrow|↗ nearrow|↘ searrow|⇀ rightharpoonup',
  Accents: 'x̂ hat{}|x̄ bar{}|x̃ tilde{}|ẋ dot{}|ẍ ddot{}|x⃗ vec{}|x̲ underline{}|x̅ overline{}|ℝ mathbb{R}|ℕ mathbb{N}|ℤ mathbb{Z}|ℚ mathbb{Q}|ℂ mathbb{C}|𝒜 mathcal{}|𝐱 mathbf{}|x mathrm{}',
  Misc: '… ldots|⋯ cdots|⋮ vdots|⋱ ddots|ℓ ell|′ prime|° circ|⊤ top|∴ therefore|∵ because|ℵ aleph|ı imath|ȷ jmath|♯ sharp|★ star|† dagger|‡ ddagger|∎ blacksquare',
};
const SYM_LIST = Object.entries(SYMS).flatMap(([cat, s]) => s.split('|').map((x) => { const k = x.indexOf(' '); return { cat, g: x.slice(0, k), c: x.slice(k + 1) }; }));
const SYM_STATE = { cat: 'Greek', q: '' };
function symbolPalette(anchor) {
  if (!S.active) return toast('Open a document first');
  const pop = document.createElement('div'); pop.className = 'pop sympal';
  pop.innerHTML = `<input placeholder="Search symbols (e.g. alpha, arrow, sum)" spellcheck="false"><div class="sym-cats">${Object.keys(SYMS).map((c) => `<button data-c="${c}">${c}</button>`).join('')}</div><div class="sym-grid"></div><div class="sym-foot">Click to insert. Outside maths, $…$ is added.</div>`;
  const grid = pop.querySelector('.sym-grid'), q = pop.querySelector('input'), foot = pop.querySelector('.sym-foot');
  const render = () => {
    const w = SYM_STATE.q.trim().toLowerCase();
    const list = w ? SYM_LIST.filter((s) => s.c.toLowerCase().includes(w) || s.cat.toLowerCase().startsWith(w)) : SYM_LIST.filter((s) => s.cat === SYM_STATE.cat);
    pop.querySelectorAll('.sym-cats button').forEach((b) => b.classList.toggle('on', !w && b.dataset.c === SYM_STATE.cat));
    grid.innerHTML = '';
    for (const s of list) {
      const b = document.createElement('button'); b.textContent = s.g; if (s.g.length > 2) b.classList.add('wide');
      const cmd = '\\' + s.c.replace(/\{\}/g, '{…}'); b.title = cmd;
      b.onmouseenter = () => { foot.textContent = cmd; };
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = () => insertSymbol(s.c);
      grid.appendChild(b);
    }
    if (!list.length) grid.innerHTML = '<div class="empty-note" style="grid-column:1/-1">No symbol matches.</div>';
  };
  pop.querySelectorAll('.sym-cats button').forEach((b) => b.onclick = () => { SYM_STATE.cat = b.dataset.c; SYM_STATE.q = ''; q.value = ''; render(); });
  q.oninput = () => { SYM_STATE.q = q.value; render(); };
  q.onkeydown = (e) => { if (e.key === 'Escape') { closePops(); editor.focus(); } };
  q.value = SYM_STATE.q; render();
  showPop(pop, anchor);
  q.focus();
}
function insertSymbol(c) {
  const model = editor.getModel(), p = editor.getPosition(); if (!model || !p) return;
  const off = model.getOffsetAt(p), r = mathRegionAt(model, off);
  const inMath = r && off >= r.bodyStart && off <= r.bodyEnd;
  let snip = escSnip('\\' + c.split('{}')[0]);
  const args = (c.match(/\{\}/g) || []).length, fixed = /\{[A-Z]\}$/.test(c);
  if (fixed) snip = escSnip('\\' + c);
  else for (let k = 1; k <= args; k++) snip += '{$' + k + '}';
  if (!args && !fixed && /[a-zA-Z]/.test(model.getValueInRange(new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column + 1)))) snip += ' ';
  if (!inMath) snip = escSnip('$') + snip + escSnip('$');
  snippetInsert(snip);
}

// ------------------------------------------------------------------ PLAIN-ENGLISH ERROR HELP + GROUPED PROBLEMS LIST
const ERR_HELP = [
  [/Undefined control sequence/i, 'LaTeX does not know a command used here. Check its spelling (look at the end of the line shown), or load the package that provides it with \\usepackage{…} in the preamble.'],
  [/Missing \$ inserted/i, 'A maths-only symbol (such as _ ^ \\alpha or \\frac) is used outside maths. Put the formula between $ … $. For a plain underscore in text write \\_ .'],
  [/File `([^']+)' not found/i, (m) => `LaTeX cannot find the file “${m[1]}”. Check the name and the folder. If it is a package (.sty), MiKTeX normally installs it on the next compile.`],
  [/Environment (\S+) undefined/i, (m) => `There is no environment called “${m[1]}”. Check the spelling, or load the package that defines it.`],
  [/\\begin\{([^}]+)\} on input line (\d+) ended by \\end\{([^}]+)\}/i, (m) => `\\begin{${m[1]}} (line ${m[2]}) is closed by \\end{${m[3]}}. Every \\begin needs its own matching \\end, in the right order.`],
  [/Misplaced alignment tab character &/i, 'An & appears outside a table or an aligned equation. In ordinary text write \\& for the ampersand.'],
  [/Extra alignment tab has been changed/i, 'A table row has more columns (& signs) than the column list in \\begin{tabular}{…} allows. Add a column letter (l, c or r) or remove an &.'],
  [/There's no line here to end/i, 'A line break \\\\ appears where there is no line to end (for example after a blank line). Remove it, or use \\vspace{…} for extra space.'],
  [/Paragraph ended before (\S+) was complete/i, (m) => `A blank line appears inside the argument of ${m[1]}: usually a } is missing before it.`],
  [/Runaway argument/i, 'A { was never closed, so LaTeX kept reading. Check the braces near the line shown.'],
  [/Missing \} inserted|Missing \{ inserted|Extra \}, or forgotten|Too many \}'s/i, 'Braces { } do not match here: one is missing or there is one too many.'],
  [/Extra \\right|Missing \\right|Missing \\left/i, 'Every \\left( needs a matching \\right) in the same formula (use \\right. if you want no bracket).'],
  [/Double (subscript|superscript)/i, 'Two _ or ^ in a row, such as x_1_2. Use braces: x_{1,2} or {x_1}^2.'],
  [/Illegal unit of measure/i, 'A length needs a unit, for example 2cm, 10pt or 0.5\\linewidth.'],
  [/Missing number, treated as zero/i, 'LaTeX expected a number or a length here (for example in \\vspace{} or a column width) and found something else.'],
  [/Option clash for package (\S+)/i, (m) => `The package ${m[1]} is loaded twice with different options. Load it once, with all its options together.`],
  [/Can be used only in preamble/i, 'This command belongs in the preamble, before \\begin{document}.'],
  [/Missing \\begin\{document\}/i, 'Text appears before \\begin{document}, or the preamble contains a stray character.'],
  [/Unicode character (.+?) \(U\+/i, (m) => `The character ${m[1]} cannot be typeset by pdfLaTeX. Choose XeLaTeX or LuaLaTeX (Compile ⌄ menu), or replace the character.`],
  [/Command (\\\S+) already defined/i, (m) => `${m[1]} is defined twice (by you or by two packages). Give your command another name, or use \\renewcommand.`],
  [/Something's wrong--perhaps a missing \\item/i, 'A list (itemize or enumerate) has text before its first \\item, or \\item is used outside a list.'],
  [/Display math should end with \$\$/i, 'A $$ … $$ display is not closed properly.'],
  [/I found no \\(bibdata|citation|bibstyle)/i, 'BibTeX found no bibliography. The document needs \\bibliography{your-bib-file} (without .bib), \\bibliographystyle{…} and at least one \\cite.'],
  [/Citation [`'"]?([^'`"\s]+)['"]? .*undefined|Citation `([^']+)' on page/i, (m) => `The citation key “${m[1] || m[2]}” is not in your .bib file (or it is spelled differently there). Folio reruns BibTeX automatically when citations change.`],
  [/Reference [`'"]?([^'`"\s]+)['"]? .*undefined/i, (m) => `\\ref{${m[1]}} points to a \\label that does not exist. Check the label name.`],
  [/Label [`'"]?([^'`"\s]+)['"]? multiply defined/i, (m) => `The label “${m[1]}” is used more than once. Each \\label must be unique.`],
  [/There were undefined (references|citations)/i, 'Some \\ref or \\cite targets were not found. See the other warnings for which ones.'],
  [/Command (\\\S+) invalid in math mode/i, (m) => `${m[1]} is a text command but LaTeX is in maths here, often because an earlier $ or _ switched to maths by mistake. Fix the error above it first.`],
  [/Rerun to get|Label\(s\) may have changed/i, 'Cross-references changed, so LaTeX needs another pass. Compile again if numbers still show “??”.'],
  [/Float too large for page/i, 'A figure or table is taller than the page. Make it smaller, e.g. width=0.8\\linewidth, or \\resizebox for a table.'],
  [/`!?h' float specifier changed/i, 'LaTeX could not put the figure or table exactly “here”, so it moved it. Use [htbp] to give it more choice.'],
  [/Font shape .* undefined|Font .* not found|Some font shapes were not available/i, 'A font or font style is not available, so LaTeX used a substitute.'],
  [/Overfull \\hbox/i, 'A line sticks out into the right margin by the amount shown. Usually a long word, URL, formula or wide table: rephrase, allow a break, or make the table smaller.'],
  [/Underfull \\hbox/i, 'A line is spaced too loosely, often caused by \\\\ or \\newline at the end of a paragraph. Usually harmless.'],
  [/(Overfull|Underfull) \\vbox/i, 'A page is too full or too empty, often because a large figure or table does not fit. Usually harmless.'],
  [/Emergency stop|Fatal error occurred|==> Fatal error/i, 'LaTeX had to stop. Fix the first error in the list; the rest usually follows from it.'],
  [/LaTeX Error: \\include cannot be nested/i, '\\include cannot be used inside a file that is itself included. Use \\input there instead.'],
  [/Too many unprocessed floats/i, 'Too many figures/tables are waiting for a place. Add \\clearpage now and then, or use [htbp].'],
];
function errorHint(msg) {
  for (const [re, h] of ERR_HELP) { const m = String(msg).match(re); if (m) return typeof h === 'function' ? h(m) : h; }
  return '';
}
const LG = { error: false, warning: false, badbox: true };   // which groups are folded
function renderIssueList(items) {
  const box = $('issues'); box.innerHTML = '';
  if (!items.length) { box.innerHTML = `<div class="issue-empty">${S.lastCompile ? 'No problems. 🎉' : 'Compile to check for problems.'}</div>`; return; }
  const groups = [['error', 'Errors'], ['warning', 'Warnings'], ['badbox', 'Layout: lines too long or too loose']];
  for (const [type, title] of groups) {
    const list = items.filter((x) => x.type === type); if (!list.length) continue;
    const h = document.createElement('div'); h.className = `issue-group ${type}${LG[type] ? ' closed' : ''}`;
    h.innerHTML = `${title} <span class="count${type === 'error' ? ' err' : ''}">${list.length}</span><span class="chev">▾</span>`;
    h.onclick = () => { LG[type] = !LG[type]; renderIssueList(items); };
    box.appendChild(h);
    if (LG[type]) continue;
    for (const it of list) {
      const d = document.createElement('div'); d.className = 'issue ' + it.type;
      const hint = errorHint(it.message);
      d.innerHTML = `<div class="top"><span class="sev">${it.type === 'badbox' ? 'layout' : it.type}</span><span class="loc">${esc(it.file || '')}${it.line ? ':' + it.line : ''}</span></div><div class="msg">${esc(it.message)}</div>${it.context ? `<div class="ctxt">${esc(it.context)}</div>` : ''}${hint ? `<div class="hint"><b>What this means:</b> ${esc(hint)}</div>` : ''}`;
      d.onclick = () => { if (it.file && it.line) openTab(it.file, it.line); };
      box.appendChild(d);
    }
  }
  const raw = document.createElement('div'); raw.className = 'issue-raw';
  raw.innerHTML = 'Need every detail? <a>Show the raw log</a>';
  raw.querySelector('a').onclick = () => showPtab('log');
  box.appendChild(raw);
}

// ------------------------------------------------------------------ REPLACE IN ALL FILES
$('btnReplAll').onclick = async () => {
  if (!S.root) return toast('Open a project first');
  const q = $('searchQ').value, repl = $('replQ').value;
  if (!q) { $('searchQ').focus(); return toast('Type what to search for first.'); }
  const opts = { root: S.root, q, repl, regex: $('searchRe').checked, caseSensitive: $('searchCase').checked, wholeWord: $('searchWord').checked };
  await saveAll();
  let dry;
  try { dry = await api('replace', { ...opts, dry: true }); } catch (e) { return toast(e.message, 6000); }
  const skipNote = dry.skipped ? `\n\n${dry.skipped} match${dry.skipped > 1 ? 'es' : ''} in data or code files (.csv, .R, .do …) are left unchanged.` : '';
  if (!dry.count) return toast('Nothing to replace in the document files.' + (dry.skipped ? ' Matches in data or code files are left unchanged.' : ''), 5000);
  const list = dry.files.slice(0, 10).join('\n') + (dry.files.length > 10 ? `\n… and ${dry.files.length - 10} more` : '');
  if (!await ask(`Replace ${dry.count} match${dry.count > 1 ? 'es' : ''} of “${q}” with “${repl}” in ${dry.files.length} file${dry.files.length > 1 ? 's' : ''}?\n\n${list}${skipNote}\n\nA History snapshot is saved first, so you can undo this (History tab, or Ctrl+Z in an open file).`, '', { input: false })) return;
  let r;
  try { r = await api('replace', opts); } catch (e) { return toast(e.message, 6000); }
  for (const t of S.tabs) if (r.files.some((f) => samePath(f, t.path))) await reloadFromDisk(t, { highlight: true });
  indexCache.at = 0;
  toast(`Replaced ${r.count} match${r.count > 1 ? 'es' : ''} in ${r.files.length} file${r.files.length > 1 ? 's' : ''}.`, 5000);
  runSearch(); if (sbTab === 'history') renderHistory();
};
$('replQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnReplAll').click(); });

// ------------------------------------------------------------------ SETTINGS (one window for all settings)
function openSettings() {
  closeMenus(); closePops();
  let m = $('settingsModal');
  if (!m) {
    m = document.createElement('div'); m.id = 'settingsModal'; m.className = 'modal';
    m.addEventListener('mousedown', (e) => { if (e.target === m) closeSettings(); });
    document.body.appendChild(m);
  }
  m.classList.remove('hidden');
  renderSettings();
}
function closeSettings() { const m = $('settingsModal'); if (m) m.classList.add('hidden'); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('settingsModal') && !$('settingsModal').classList.contains('hidden') && $('modal').classList.contains('hidden') && !document.querySelector('.menu.dyn')) closeSettings(); });
async function renderSettings() {
  const m = $('settingsModal');
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([v, n]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const chk = (id, on) => `<input type="checkbox" id="${id}"${on ? ' checked' : ''}>`;
  const row = (label, ctrl, help = '') => `<div class="set-row"><div class="lbl">${label}${help ? `<small>${help}</small>` : ''}</div>${ctrl}</div>`;
  const mains = S.root ? flatFiles(S.tree).filter(isMainCandidate) : [];
  let pdfDir = null; if (S.root) { try { pdfDir = (await api('pdf-save-dir', { root: S.root })).dir; } catch {} }
  const fs = editor.getOption(monaco.editor.EditorOption.fontSize);
  m.innerHTML = `<div class="settings-card"><div class="set-head"><b>Settings</b><span class="tb-spacer"></span><button class="icon-btn" id="setClose" title="Close (Esc)">${SVG('<path d="M6 6l12 12M18 6L6 18"/>')}</button></div><div class="set-body">
    <div class="set-sec">Compiling</div>
    ${row('PDF compiler', sel('setEngine', [['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX']], S.engine), 'A % !TEX program = … line in a file overrides this')}
    ${row('Output', sel('setFormat', [['pdf', 'PDF'], ['docx', 'Word (.docx)'], ['both', 'PDF + Word'], ['html', 'HTML (Markdown / Quarto / R Markdown)']], S.format))}
    ${row('Word citations', sel('setWcite', [['auto', 'Match the bibliography style'], ['authoryear', 'Author–year (Smith, 2020)'], ['numbered', 'Numbered [1]']], S.wordCitations || state.settings.wordCitations || 'auto'), 'Only for Word output from LaTeX')}
    ${row('Compile on save (Ctrl+S)', chk('setAuto', S.autoCompile))}
    ${row('Compile automatically while I type', chk('setLive', S.liveCompile), 'About 3 seconds after you stop typing; makes the PDF only')}
    ${row('Compile after the assistant edits', chk('setAiComp', S.claudeAutoCompile))}
    <div class="set-sec">Editor</div>
    ${row('Text size', `<input type="number" id="setFont" min="9" max="28" value="${fs}">`)}
    ${row('Word wrap', chk('setWrap', editor.getOption(monaco.editor.EditorOption.wordWrap) !== 'off'))}
    ${row('Formatting toolbar', chk('setTb', PREF.fmtBar), 'The row of buttons above the editor (bold, maths, table, figure…)')}
    ${row('Equation preview', chk('setEq', PREF.eqPreview), 'Shows the formula the cursor is in, without compiling')}
    ${row('Check LaTeX while typing', chk('setSyn', PREF.syntaxCheck), 'Underlines unclosed { }, \\begin without \\end, and maths not closed')}
    ${row('Spell check', chk('setSpell', SP.on))}
    ${row('Spelling language', sel('setLang', [['en-GB', 'English (UK)'], ['en-US', 'English (US)']], SP.lang))}
    <div class="set-sec">Appearance and layout</div>
    ${row('Theme', sel('setTheme', [['light', 'Light'], ['dark', 'Dark']], theme))}
    ${row('Layout', sel('setLayout', [['both', 'Editor and PDF'], ['editor', 'Editor only'], ['pdf', 'PDF only'], ['window', 'PDF in a separate window']], currentLayout()))}
    ${row('Assistant panel', sel('setSide', [['below', 'Below the editor'], ['column', 'In its own column']], document.body.classList.contains('claude-side') ? 'column' : 'below'))}
    <div class="set-sec">Assistant</div>
    ${row('Assistant', sel('setAi', [['claude', 'Claude (Claude Code)'], ['codex', 'Codex (OpenAI Codex CLI)']], S.provider))}
    ${row('Model and effort', `<button class="btn" id="setModel">${esc($('modelChip').textContent)} …</button>`, 'Also: type /model in the message box')}
    ${S.root ? `<div class="set-sec">This project · ${esc(baseName(S.root))}</div>
    ${row('Main file', sel('setMain', [['', '(none)'], ...mains.map((f) => [f, f])], S.main || ''), 'Compiled when the open file is only a part (a chapter)')}
    ${row('Where Save PDF saves', `<button class="btn" id="setPdfDir">Change…</button>`, esc(pdfDir || 'Next to each .tex file'))}
    ${row('Reference folders', `<button class="btn" id="setRefs">Manage…</button>`, esc((S.extra || []).length ? S.extra.map(baseName).join(', ') : 'None: the assistant reads this project folder only'))}` : ''}
    <div class="set-sec">Projects</div>
    ${row('Folder for new projects', `<button class="btn" id="setProjDir">Change…</button>`, esc(D.dir || ''))}
  </div></div>`;
  const on = (id, ev, fn) => { const el = $(id); if (el) el[ev] = fn; };
  on('setClose', 'onclick', closeSettings);
  on('setEngine', 'onchange', (e) => { S.engine = e.target.value; api('settings', { engine: S.engine }); });
  on('setFormat', 'onchange', (e) => setFormat(e.target.value));
  on('setWcite', 'onchange', (e) => { S.wordCitations = e.target.value; api('settings', { wordCitations: e.target.value }); });
  on('setAuto', 'onchange', (e) => $('autoCompile').onchange(e));
  on('setLive', 'onchange', (e) => $('liveCompile').onchange(e));
  on('setAiComp', 'onchange', (e) => $('claudeAutoCompile').onchange(e));
  on('setFont', 'onchange', (e) => { const v = Math.max(9, Math.min(28, +e.target.value || 15)); editor.updateOptions({ fontSize: v }); store.set('fontSize', v); });
  on('setWrap', 'onchange', (e) => { const w = e.target.checked ? 'on' : 'off'; editor.updateOptions({ wordWrap: w }); store.set('wordWrap', w); });
  on('setTb', 'onchange', (e) => setPref('fmtBar', e.target.checked));
  on('setEq', 'onchange', (e) => setPref('eqPreview', e.target.checked));
  on('setSyn', 'onchange', (e) => setPref('syntaxCheck', e.target.checked));
  on('setSpell', 'onchange', (e) => setSpell(e.target.checked));
  on('setLang', 'onchange', (e) => setSpell(true, e.target.value));
  on('setTheme', 'onchange', (e) => applyTheme(e.target.value));
  on('setLayout', 'onchange', (e) => setLayout(e.target.value));
  on('setSide', 'onchange', (e) => claudeSide(e.target.value === 'column'));
  on('setAi', 'onchange', (e) => { $('aiSel').value = e.target.value; $('aiSel').onchange({ target: $('aiSel') }); renderSettings(); });
  on('setModel', 'onclick', () => { closeSettings(); pickModel($('modelChip')); });
  on('setMain', 'onchange', async (e) => { S.main = e.target.value || null; await api('set-main', { root: S.root, main: S.main }); renderTree(); });
  on('setPdfDir', 'onclick', (e) => savePdfMenu(e.currentTarget));
  on('setRefs', 'onclick', (e) => refFoldersMenu(e.currentTarget, false));
  on('setProjDir', 'onclick', async () => { closeSettings(); await $('dashDir').onclick({ preventDefault() {} }); });
  for (const id of ['setPdfDir', 'setRefs']) if ($(id)) $(id).dataset.menuAnchor = '1';
}

renderTree(); renderOutline(); setSbTab('files'); chatEmpty();
const qs = new URLSearchParams(location.search);
if (qs.get('open')) { history.replaceState(null, '', '/'); openPath(qs.get('open')); }
window.__folio = { S, addReviewCard, compile, scheduleLive, get diffEd() { return diffEd; } }; // test hook (used by tools/ui-test.mjs steps)
Object.assign(window.__folio, { refreshTree, renameNode, duplicateNode, deleteNode });
Object.assign(window.__folio, { sendToClaude, syncAI, compileTarget, openTab, runSlash, pickModel });
Object.assign(window.__folio, { compileAll, pdfV, showPdfTab, savePdf, checkConn, conn, showUsage, updateUsageChip, clearChat, deleteAllChats, newChat, loadChats, renderChatList });
Object.assign(window.__folio, { editor, setLayout, currentLayout, insertTable, convertPaste, scanTex, scanFor, mathRegionAt, showEqAt, openSettings, symbolPalette, tablePicker, setStyle, errorHint, renderIssueList, setZoom, syncFromPdf, openMb, PREF, setPref, insertSymbol, runSyntax, pdfWinOpen, showLogs, saveAll, api, get PW() { return PW; } });
