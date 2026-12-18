// Folio: LaTeX -> Word (.docx) export, built on Pandoc.
//
// Pandoc alone loses several things a LaTeX paper relies on. This module adds:
//  1. Source preparation: \input/\include are inlined; PDF/EPS figures become PNG (Word can't show PDF images);
//     TikZ/pgfplots drawings and tables Pandoc can't read are compiled with the user's LaTeX into PNG images.
//  2. AST post-processing: LaTeX-style numbering of sections, equations, figures and tables, and \ref, \eqref,
//     \autoref, \cref resolved to those numbers.
//  3. A bundled reference.docx with academic styles (used unless the project has its own reference.docx).
//  4. The reference list and citations as the PDF shows them (thebibliography / .bbl); citeproc only without a .bbl.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const ASSETS = path.join(__dirname, 'assets');
const CACHE = '.latexstudio/docx'; // inside the main file's folder (hidden in the file tree)
const DPI = 300;

// ------------------------------------------------------------------ small LaTeX text helpers
const stripComments = (s) => s.replace(/(^|[^\\])%.*$/gm, '$1');
// read a balanced {...} group starting at s[i] === '{'; returns { body, end } (end = index after '}')
function group(s, i) {
  if (s[i] !== '{') return null;
  let d = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '{') d++;
    else if (c === '}' && --d === 0) return { body: s.slice(i + 1, j), end: j + 1 };
  }
  return null;
}
// find an environment (outermost, with nesting) starting at or after `from`
function findEnv(s, names, from = 0) {
  const re = new RegExp(`\\\\begin\\{(${names.join('|')})\\}`, 'g');
  re.lastIndex = from;
  const m = re.exec(s);
  if (!m) return null;
  const name = m[1], esc = name.replace(/\*/g, '\\*');
  const tok = new RegExp(`\\\\(begin|end)\\{${esc}\\}`, 'g');
  tok.lastIndex = m.index;
  let d = 0, t;
  while ((t = tok.exec(s))) {
    d += t[1] === 'begin' ? 1 : -1;
    if (d === 0) return { name, start: m.index, end: t.index + t[0].length, inner: s.slice(m.index + m[0].length, t.index) };
  }
  return null;
}
// remove \cmd{...} (with optional [..]) and return the removed group bodies
function takeCommand(s, cmd) {
  const found = [];
  const re = new RegExp(`\\\\${cmd}\\*?\\s*(\\[[^\\]]*\\])?\\s*(?=\\{)`, 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(s))) {
    const g = group(s, m.index + m[0].length);
    if (!g) continue;
    found.push(g.body);
    out += s.slice(last, m.index); last = g.end; re.lastIndex = g.end;
  }
  return { text: out + s.slice(last), found };
}
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

// ------------------------------------------------------------------ bibliography the way the PDF shows it
// Pandoc cannot read a thebibliography list (it is dropped from the Word file) and cannot resolve \cite keys without a
// .bib file. When the document has a hand-written thebibliography, or BibTeX has written a .bbl for the PDF, Folio uses
// that list as it is and writes every citation the way natbib prints it, so the Word file matches the PDF.
// read [..] starting at s[i] (balanced, braces respected); returns { body, end } or null
function bracket(s, i) {
  if (s[i] !== '[') return null;
  let d = 0, b = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '{') b++; else if (c === '}') b--;
    else if (b === 0 && c === '[') d++;
    else if (b === 0 && c === ']' && --d === 0) return { body: s.slice(i + 1, j), end: j + 1 };
  }
  return null;
}
const skipWs = (s, i) => { while (i < s.length && /\s/.test(s[i])) i++; return i; };
function parseBibItems(list) {
  const items = [];
  // \bibitem[label]{key}, and \harvarditem[short]{long}{year}{key} (harvard-family styles such as aer, agsm, dcu;
  // natbib reads it as the author-year label "short(year)long")
  const re = /\\(bibitem|harvarditem)(?![a-zA-Z])\s*/g;
  const starts = [], kinds = [];
  let m;
  while ((m = re.exec(list))) { starts.push(m.index); kinds.push(m[1]); }
  starts.forEach((st, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : list.length;
    if (kinds[k] === 'harvarditem') {
      let i = skipWs(list, st + 12);
      const sh = bracket(list, i);
      if (sh) i = skipWs(list, sh.end);
      const long = group(list, i); if (!long) return;
      const yr = group(list, skipWs(list, long.end)); if (!yr) return;
      const key = group(list, skipWs(list, yr.end)); if (!key) return;
      const short = (sh ? sh.body : long.body).trim();
      items.push({ key: key.body.trim(), label: `${short}(${yr.body.trim()})${long.body.trim()}`, text: list.slice(key.end, end).trim().replace(/\\bysame\b\s*/g, '\u2014\u2014\u2014 '), n: items.length + 1 });
      return;
    }
    let i = skipWs(list, st + 8);
    const lab = bracket(list, i);
    if (lab) i = skipWs(list, lab.end);
    const key = group(list, i);
    if (!key) return;
    items.push({ key: key.body.trim(), label: lab ? lab.body : null, text: list.slice(key.end, end).trim().replace(/\\bysame\b\s*/g, '\u2014\u2014\u2014 '), n: items.length + 1 });
  });
  return items;
}
// natbib labels: "Jones et~al.(1990)Jones, Baker, and Williams" or "Jones et al., 1990" (apalike); otherwise numeric
function splitLabel(label) {
  if (label == null) return null;
  const clean = label.replace(/\\natexlab\s*\{([^}]*)\}/g, '$1').trim();
  let m = clean.match(/^([\s\S]*?)\(([^()]*)\)([\s\S]*)$/);
  if (m && m[1].trim()) return { short: m[1].trim(), year: m[2].trim(), long: m[3].trim() || m[1].trim() };
  m = clean.match(/^([\s\S]*\S)\s*,\s*([^,]+)$/);
  if (m && /\d{4}|n\.\s*d\.|press|forthcoming|undated/i.test(m[2])) return { short: m[1].trim(), year: m[2].trim(), long: m[1].trim() };
  return null;
}
function prepareBibliography(body, preamble, o, notes, log) {
  const biblatex = /\\usepackage\s*(\[[^\]]*\])?\s*\{biblatex\}/.test(preamble) || /\\printbibliography\b/.test(body);
  if (biblatex) return body;
  let list = null, from = null;
  const env = findEnv(body, ['thebibliography']);
  if (env) { list = env.inner; from = 'list'; }
  else if (/\\bibliography\s*\{/.test(body) && (o.citeStyle || 'auto') === 'auto') {
    const bbl = o.mainAbs.replace(/\.[^.\\/]+$/, '') + '.bbl';
    let txt = null;
    try { txt = fs.readFileSync(bbl, 'utf8'); } catch {}
    const e2 = txt && findEnv(txt, ['thebibliography']);
    if (e2) { list = e2.inner; from = 'bbl'; }
    else { log.push('bibliography: no .bbl from a PDF compile yet, using citeproc'); notes.push('The reference list was formatted without the PDF. For a list exactly like the PDF, compile the PDF once (or choose PDF + Word).'); return body; }
  } else return body;

  const items = parseBibItems(list);
  if (!items.length) {
    log.push(`bibliography: no entries could be read from the ${from === 'bbl' ? '.bbl' : 'thebibliography list'}, using citeproc`);
    if (from === 'bbl') notes.push('The reference list in the Word file is formatted from your .bib file, so it may look different from the PDF (Folio could not read the list your bibliography style made).');
    return body;
  }
  const byKey = new Map(items.map((it) => [it.key, { ...it, lab: splitLabel(it.label) }]));
  if (from === 'bbl') {   // an out-of-date .bbl (a citation added since the last PDF compile): let citeproc use the .bib instead
    const cited = [...body.matchAll(/\\(?:cite(?!text)[a-z]*|Cite[a-z]*|textcite|parencite)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((k) => k.trim())).filter((k) => k && k !== '*');
    const stale = cited.filter((k) => !byKey.has(k));
    if (stale.length) { log.push(`bibliography: .bbl lacks ${stale.length} cited key(s) (${stale.slice(0, 3).join(', ')}), using citeproc`); notes.push('New citations since the last PDF compile: the reference list was formatted without the PDF. Compile the PDF (or PDF + Word) for a list exactly like the PDF.'); return body; }
  }
  // citation punctuation exactly as natbib chooses it: package options, else the \bibliographystyle's built-in setting
  // (natbib.sty \bibstyle@...), then \citestyle / \setcitestyle / \bibpunct. Without natbib: LaTeX's own [1, 2].
  const natbib = /\\usepackage\s*(\[([^\]]*)\])?\s*\{[^}]*\bnatbib\b/.exec(preamble);
  const P = natbib ? { open: '(', close: ')', sep: ';', mode: 'a', aysep: ',', yrsep: ',' } : { open: '[', close: ']', sep: ',', mode: 'n', aysep: ',', yrsep: ',' };
  const BIBSTYLE = {
    chicago: ['(', ')', ';', 'a', ',', ','], named: ['[', ']', ';', 'a', ',', ','], agu: ['[', ']', ';', 'a', ',', ','],
    copernicus: ['(', ')', ';', 'a', ',', ','], egu: ['(', ')', ';', 'a', ',', ','], egs: ['(', ')', ';', 'a', ',', ','],
    agsm: ['(', ')', ',', 'a', '', ','], kluwer: ['(', ')', ',', 'a', '', ','], dcu: ['(', ')', ';', 'a', ';', ','],
    aa: ['(', ')', ';', 'a', '', ','], pass: ['(', ')', ';', 'a', ',', ','], anngeo: ['(', ')', ';', 'a', ',', ','],
    nlinproc: ['(', ')', ';', 'a', ',', ','], cospar: ['/', '/', ',', 'n', '', ''], esa: ['(Ref.~', ')', ',', 'n', '', ''],
    nature: ['', '', ',', 's', '', ','], plain: ['[', ']', ',', 'n', '', ','], alpha: ['[', ']', ',', 'n', '', ','],
    abbrv: ['[', ']', ',', 'n', '', ','], unsrt: ['[', ']', ',', 'n', '', ','],
    plainnat: ['[', ']', ',', 'a', ',', ','], abbrvnat: ['[', ']', ',', 'a', ',', ','], unsrtnat: ['[', ']', ',', 'a', ',', ','],
  };
  const setP = (a) => { [P.open, P.close, P.sep, P.mode, P.aysep, P.yrsep] = a; };
  let compress = false;
  if (natbib) {
    let useBibstyle = true;
    for (const opt of (natbib[2] || '').split(',').map((x) => x.trim()).filter(Boolean)) {
      if (opt === 'numbers') { P.mode = 'n'; P.open = '['; P.close = ']'; P.sep = ','; useBibstyle = false; }
      else if (opt === 'super') { P.mode = 's'; P.open = ''; P.close = ''; useBibstyle = false; }
      else if (opt === 'authoryear') { P.mode = 'a'; P.open = '('; P.close = ')'; P.sep = ';'; }
      else if (opt === 'round') { P.open = '('; P.close = ')'; useBibstyle = false; }
      else if (opt === 'square') { P.open = '['; P.close = ']'; useBibstyle = false; }
      else if (opt === 'curly') { P.open = '{'; P.close = '}'; useBibstyle = false; }
      else if (opt === 'angle') { P.open = '<'; P.close = '>'; useBibstyle = false; }
      else if (opt === 'comma') { P.sep = ','; useBibstyle = false; }
      else if (opt === 'semicolon' || opt === 'colon') { P.sep = ';'; useBibstyle = false; }
      else if (opt === 'nobibstyle') useBibstyle = false;
      else if (opt === 'bibstyle') useBibstyle = true;
      else if (/^(sort&compress|compress)$/.test(opt)) compress = true;
    }
    const bst = ((body.match(/\\bibliographystyle\s*\{([^}]+)\}/) || [])[1] || '').trim();
    if (useBibstyle && BIBSTYLE[bst]) setP(BIBSTYLE[bst]);
    const cs = preamble.match(/\\citestyle\s*\{([^}]+)\}/);
    if (cs && BIBSTYLE[cs[1].trim()]) setP(BIBSTYLE[cs[1].trim()]);
    const ss = preamble.match(/\\setcitestyle\s*\{([^}]*)\}/);
    if (ss) for (const kv of ss[1].split(',').map((x) => x.trim())) {
      const [k, v] = kv.split('=').map((x) => x && x.trim().replace(/^\{|\}$/g, ''));
      if (k === 'authoryear') P.mode = 'a'; else if (k === 'numbers') P.mode = 'n'; else if (k === 'super') P.mode = 's';
      else if (k === 'round') { P.open = '('; P.close = ')'; } else if (k === 'square') { P.open = '['; P.close = ']'; }
      else if (k === 'comma') P.sep = ','; else if (k === 'semicolon') P.sep = ';';
      else if (k === 'open' && v != null) P.open = v; else if (k === 'close' && v != null) P.close = v;
      else if (k === 'citesep' && v != null) P.sep = v; else if (k === 'aysep' && v != null) P.aysep = v; else if (k === 'yysep' && v != null) P.yrsep = v;
    }
    const bp = preamble.match(/\\bibpunct\s*(\[[^\]]*\])?\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}\s*\{([^}]*)\}/);
    if (bp) setP([bp[2], bp[3], bp[4], bp[5].trim(), bp[6], bp[7]]);
  }
  const authorYear = natbib && P.mode === 'a' && items.filter((it) => splitLabel(it.label)).length >= items.length / 2;
  const brace = (x) => x.replace(/[{}]/g, (q) => '\\' + q);   // a curly-bracket style must not open a TeX group
  const open = brace(P.open), close = brace(P.close), sep = P.sep;
  const ay = P.aysep ? P.aysep + ' ' : ' ', ys = P.yrsep + ' ';

  let missing = 0;
  const fmt = (cmd, star, opt1, opt2, keys) => {
    const cap = /^[A-Z]/.test(cmd); const c = cmd.toLowerCase();
    if (c === 'nocite') return '';
    let pre = '', post = '';
    if (opt2 != null) { pre = opt1; post = opt2; } else if (opt1 != null) post = opt1;
    const refs = keys.split(',').map((k) => k.trim()).filter(Boolean).map((k) => {
      const it = byKey.get(k);
      if (!it) { missing++; return { k, au: '??', yr: '??', n: '??' }; }
      const lab = it.lab;
      return { k, au: lab ? (star ? lab.long : lab.short) : '', yr: lab ? lab.year : '', n: it.label && !lab ? it.label : String(it.n) };
    });
    const PRE = (s) => (s ? s + ' ' : ''), POST = (s) => (s ? ', ' + s : '');
    let out;
    if (!authorYear || c === 'citenum') {
      let nums = refs.map((r) => r.n);
      if (compress && nums.every((x) => /^\d+$/.test(x))) {
        const v = [...new Set(nums.map(Number))].sort((a, b) => a - b), parts = [];
        for (let i = 0; i < v.length;) {
          let j = i; while (j + 1 < v.length && v[j + 1] === v[j] + 1) j++;
          if (j - i >= 2) parts.push(`${v[i]}--${v[j]}`); else for (let q = i; q <= j; q++) parts.push(String(v[q]));
          i = j + 1;
        }
        nums = parts;
      }
      const list = nums.join(sep + ' ');
      if (P.mode === 's' && /^(cite|citep)$/.test(c)) out = `\\textsuperscript{${list}}`;
      else if (c === 'citet' && refs.every((r) => r.au)) out = refs.map((r) => `${r.au} ${open}${r.n}${close}`).join(sep + ' ');
      else if (c === 'citeauthor') out = refs.map((r) => r.au || r.n).join(', ');
      else if (/^(citealp|citealt|citenum)$/.test(c)) out = PRE(pre) + list + POST(post);
      else out = open + PRE(pre) + list + POST(post) + close;
    } else {
      // consecutive references by the same authors share one name: "Jones et al., 1990, 1991"
      const groups = [];
      for (const r of refs) { const g = groups[groups.length - 1]; if (g && g.au === r.au && r.au !== '??') g.yrs.push(r.yr); else groups.push({ au: r.au, yrs: [r.yr] }); }
      // natbib: the same authors and year with letters print once, "2007a,b"
      const yrs = (g) => g.yrs.reduce((acc, y, i) => {
        const a = /^(.*\d)([a-z])$/.exec(y), b = i && /^(.*\d)([a-z])$/.exec(g.yrs[i - 1]);
        return acc + (!i ? y : a && b && a[1] === b[1] ? ',' + a[2] : ys + y);
      }, '');
      switch (c) {
        case 'citet': case 'cite': case 'textcite':
          out = groups.map((g, i) => `${g.au} ${open}${i === 0 ? PRE(pre) : ''}${yrs(g)}${i === groups.length - 1 ? POST(post) : ''}${close}`).join(sep + ' '); break;
        case 'citealt':
          out = PRE(pre) + groups.map((g) => `${g.au} ${yrs(g)}`).join(sep + ' ') + POST(post); break;
        case 'citealp':
          out = PRE(pre) + groups.map((g) => g.au + ay + yrs(g)).join(sep + ' ') + POST(post); break;
        case 'citeauthor':
          out = groups.map((g) => g.au).join(sep + ' '); break;
        case 'citeyear':
          out = PRE(pre) + refs.map((r) => r.yr).join(ys) + POST(post); break;
        case 'citeyearpar':
          out = open + PRE(pre) + refs.map((r) => r.yr).join(ys) + POST(post) + close; break;
        default: // citep, parencite
          out = open + PRE(pre) + groups.map((g) => g.au + ay + yrs(g)).join(sep + ' ') + POST(post) + close;
      }
    }
    return cap && out ? out.replace(/^(\W*)(\p{Ll})/u, (m0, a, b) => a + b.toUpperCase()) : out;
  };
  // replace every citation command (outside the list itself)
  const CITE = /\\(citet|citep|citealt|citealp|citeauthor|citeyearpar|citeyear|citenum|Citet|Citep|Citealt|Citealp|Citeauthor|cite|nocite|textcite|parencite)(\*?)(?![a-zA-Z])/g;
  const replaceCites = (s) => {
    let out = '', last = 0, m;
    CITE.lastIndex = 0;
    while ((m = CITE.exec(s))) {
      let i = skipWs(s, m.index + m[0].length);
      const a = bracket(s, i); if (a) i = skipWs(s, a.end);
      const b = a && bracket(s, i); if (b) i = skipWs(s, b.end);
      const g = group(s, i);
      if (!g) continue;
      out += s.slice(last, m.index) + fmt(m[1], !!m[2], a ? a.body : null, b ? b.body : null, g.body);
      last = g.end; CITE.lastIndex = g.end;
    }
    return out + s.slice(last);
  };
  let pre = body, post = '';
  if (env) { pre = body.slice(0, env.start); post = body.slice(env.end); }
  pre = replaceCites(pre); post = replaceCites(post);
  // \citetext{...} -> (...)
  const citetext = (s) => s.replace(/\\citetext\s*\{/g, '\u0002').split('\u0002').map((part, k) => {
    if (k === 0) return part;
    const g = group('{' + part, 0);
    return g ? open + g.body + close + part.slice(g.end - 1) : part;
  }).join('');
  pre = citetext(pre); post = citetext(post);
  if (missing) notes.push(`${missing} citation(s) are not in the reference list (shown as ??). Compile the PDF once so BibTeX updates the list.`);

  // the list: a heading and one paragraph per entry, marked so they get the Word "Bibliography" style (hanging indent)
  const isBook = /\\chapter\s*(\[[^\]]*\])?\s*\{/.test(body);
  const named = (preamble + body).match(isBook ? /\\renewcommand\s*\{?\\bibname\}?\s*\{([^}]*)\}/ : /\\renewcommand\s*\{?\\refname\}?\s*\{([^}]*)\}/);
  const title = named ? named[1] : isBook ? 'Bibliography' : 'References';
  const entry = (t) => t.replace(/\\newblock\b\s*/g, ' ').replace(/\\natexlab\s*\{([^}]*)\}/g, '$1').replace(/\\penalty\d+\s*/g, '')
    .replace(/\\(BIBand|bibAnnoteFile|bibinfo)\b/g, '').replace(/\s*\n\s*/g, ' ').trim();
  const listTex = `\n\\${isBook ? 'chapter' : 'section'}*{${title}}\n\\begin{studiobib}\\end{studiobib}\n\n`
    + items.map((it) => { const t = entry(it.text); if (!t || authorYear) return t; const lab = it.label && !splitLabel(it.label) ? it.label : String(it.n); return `[${lab}]~${t}`; }).filter(Boolean).join('\n\n') + '\n\n\\begin{studiobibend}\\end{studiobibend}\n';
  let out;
  if (env) out = pre + listTex + post;
  else {
    const all = pre.replace(/\\bibliographystyle\s*\{[^}]*\}/g, '');
    const bi = all.search(/\\bibliography\s*\{/);
    const g = group(all, all.indexOf('{', bi));
    out = all.slice(0, bi) + listTex + all.slice(g ? g.end : bi);
  }
  log.push(`bibliography: ${items.length} entries from the ${from === 'bbl' ? '.bbl of the last PDF compile' : 'thebibliography list'}, ${authorYear ? 'author-year' : 'numbered'} citations`);
  return out;
}
// wrap the paragraphs between the studiobib markers in the Word "Bibliography" style
function styleBibliography(blocks) {
  const isMark = (b, name) => b && b.t === 'RawBlock' && new RegExp(`\\\\begin\\{${name}\\}`).test(b.c[1]);
  for (let k = 0; k < blocks.length; k++) {
    if (isMark(blocks[k], 'studiobib')) {
      let e = k + 1; while (e < blocks.length && !isMark(blocks[e], 'studiobibend')) e++;
      const inner = blocks.slice(k + 1, e).map((b) => (b.t === 'Plain' ? { t: 'Para', c: b.c } : b));
      blocks.splice(k, e - k + (e < blocks.length ? 1 : 0), { t: 'Div', c: [['refs-list', [], [['custom-style', 'Bibliography']]], inner] });
      return true;
    }
    const b = blocks[k];
    if (b && b.t === 'Div' && styleBibliography(b.c[1])) return true;
  }
  return false;
}
// Text after the last tabular inside a table environment ("Notes: ...", "Source: ...", tablenotes) is set small and
// single-spaced in the PDF; mark it so it gets the Word style "Table Note" instead of looking like body text.
function markTableNotes(inner) {
  const ends = [...inner.matchAll(/\\end\{(tabular\*?|tabularx|longtable)\}/g)];
  if (!ends.length) return inner;
  const last = ends[ends.length - 1], at = last.index + last[0].length;
  const tail = inner.slice(at);
  if (/\\caption\b/.test(tail)) return inner;   // caption below the table: leave as it is
  const words = tail.replace(/\\label\s*\{[^}]*\}/g, '').replace(/\\(begin|end)\s*\{[^}]*\}(\{[^}]*\})?/g, ' ')
    .replace(/\\[a-zA-Z@]+\*?(\[[^\]]*\])?/g, ' ').replace(/[{}\s%\\]/g, '');
  if (words.length < 3) return inner;
  return inner.slice(0, at) + '\n\\begin{studiotnote}\\end{studiotnote}\n' + tail + '\n\\begin{studiotnoteend}\\end{studiotnoteend}\n';
}
// wrap the blocks between \begin{name} ... \begin{nameend} markers in a Word paragraph style (every occurrence)
function wrapMarked(blocks, name, style) {
  const isMark = (b, nm) => b && b.t === 'RawBlock' && new RegExp(`\\\\begin\\{${nm}\\}`).test(b.c[1]);
  let n = 0;
  for (let k = 0; k < blocks.length; k++) {
    const b = blocks[k];
    if (isMark(b, name)) {
      let e = k + 1; while (e < blocks.length && !isMark(blocks[e], name + 'end')) e++;
      const inner = blocks.slice(k + 1, e).map((x) => (x.t === 'Plain' ? { t: 'Para', c: x.c } : x));
      blocks.splice(k, e - k + (e < blocks.length ? 1 : 0), { t: 'Div', c: [['', [], [['custom-style', style]]], inner] });
      n++;
    } else if (b && b.t === 'Div') n += wrapMarked(b.c[1], name, style);
  }
  return n;
}
function pngSize(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  } catch { return null; }
}
const inches = (px) => (px / DPI).toFixed(2) + 'in';

// ------------------------------------------------------------------ the export
// ---- small .docx (zip) reader/writer, for touching up document.xml after Pandoc (no npm packages) ----
const zlib = require('zlib');
function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = [];
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    out.push({ name, method, crc, usize, data: buf.subarray(start, start + csize) });
    p += 46 + nlen + elen + clen;
  }
  return out;
}
function writeZip(entries) {
  const parts = [], central = [];
  let off = 0;
  for (const en of entries) {
    const name = Buffer.from(en.name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(en.method, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(en.crc, 14); h.writeUInt32LE(en.data.length, 18);
    h.writeUInt32LE(en.usize, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(en.method, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(en.crc, 16); c.writeUInt32LE(en.data.length, 20);
    c.writeUInt32LE(en.usize, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, name, en.data); central.push(c, name);
    off += 30 + name.length + en.data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
// Wide tables (7+ columns, e.g. one column per sector): full text width and a smaller font, the Word version of
// \resizebox{\textwidth}{!}{...}. Otherwise numbers such as -0.118*** break over two lines in narrow columns.
const RPR_AFTER_SZ = /<w:(highlight|u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)\b/;
function sizeRuns(xml, sz) {
  const tag = `<w:sz w:val="${sz}" /><w:szCs w:val="${sz}" />`;
  const fixRpr = (rpr) => {
    let inner = rpr.slice('<w:rPr>'.length, -'</w:rPr>'.length).replace(/<w:szCs? [^>]*\/>/g, '');
    const m = inner.match(RPR_AFTER_SZ);
    inner = m ? inner.slice(0, m.index) + tag + inner.slice(m.index) : inner + tag;
    return '<w:rPr>' + inner + '</w:rPr>';
  };
  // text runs <w:r> and maths runs <m:r> (whose <w:rPr> follows an optional <m:rPr>)
  return xml.replace(/(<w:r>|<w:r [^>]*>)(<w:rPr>[\s\S]*?<\/w:rPr>)?/g, (m0, open, rpr) => open + (rpr ? fixRpr(rpr) : '<w:rPr>' + tag + '</w:rPr>'))
    .replace(/<m:r>(<m:rPr>[\s\S]*?<\/m:rPr>)?(<w:rPr>[\s\S]*?<\/w:rPr>)?/g, (m0, mrpr, rpr) => '<m:r>' + (mrpr || '') + (rpr ? fixRpr(rpr) : '<w:rPr>' + tag + '</w:rPr>'));
}
function fitWideTables(xml) {
  const pg = xml.match(/<w:pgSz w:w="(\d+)"/), ml = xml.match(/<w:pgMar [^>]*w:right="(\d+)"[^>]*w:left="(\d+)"/);
  const textW = pg && ml ? Number(pg[1]) - Number(ml[1]) - Number(ml[2]) : 9026;
  let n = 0;
  const out = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (t) => {
    if (/<w:tbl>/.test(t.slice(7))) return t;   // a nested table: leave alone
    const cols = (t.match(/<w:gridCol /g) || []).length;
    if (cols < 7) return t;
    n++;
    const widths = [...t.matchAll(/<w:gridCol w:w="(\d+)"/g)].map((m) => Number(m[1]));
    const sum = widths.reduce((a, b) => a + b, 0) || 1;
    let i = 0;
    t = t.replace(/<w:tblW [^>]*\/>/, '<w:tblW w:type="pct" w:w="5000" />')
      .replace(/<w:gridCol w:w="\d+"/g, () => `<w:gridCol w:w="${Math.round(widths[i++] * textW / sum)}"`);
    return sizeRuns(t, cols >= 9 ? 16 : 18);
  });
  return { xml: out, n };
}
// ---- the PDF's page layout, so the Word file looks like it: font size, line spacing, paragraph indent or gap,
// margins and paper size, read from the preamble (class options, setspace, parskip, \parindent/\parskip, geometry).
const TWIPS = { pt: 20 * 72 / 72.27, bp: 20, in: 1440, cm: 1440 / 2.54, mm: 144 / 2.54, pc: 240 * 72 / 72.27 };
const PAPERS = { a4paper: [11906, 16838], letterpaper: [12240, 15840], a5paper: [8391, 11906], b5paper: [9979, 14175],
  legalpaper: [12240, 20160], executivepaper: [10440, 15120] };
function splitOpts(s) {   // "a=1, b={2,3}" -> ['a=1', 'b={2,3}']
  const out = []; let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '{') depth++; else if (ch === '}') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function pageLayout(preamble, bodyStart) {
  const cls = preamble.match(/\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/) || [];
  const copts = splitOpts(cls[1] || ''), klass = (cls[2] || '').trim();
  const ptOpt = copts.map((x) => x.match(/^(?:fontsize=)?(\d+(?:\.\d+)?)pt$/)).find(Boolean);
  // the class's own default size when no option is given; for other classes the size stays Folio's default (12 pt)
  let size = ptOpt ? Number(ptOpt[1]) : /^(article|report|book|amsart|amsbook|amsproc|elsarticle|memoir|proc)$/.test(klass) ? 10
    : /^scr(artcl|reprt|book)$/.test(klass) ? 11 : null;
  if (size && (size < 8 || size > 20)) size = null;
  const fsz = size || 12;
  const base = { 10: 12, 11: 13.6, 12: 14.5 }[fsz] || 1.2 * fsz;   // LaTeX's \baselineskip, pt
  const text = preamble + '\n' + bodyStart;
  const lenTw = (s) => {
    const m = String(s).trim().match(/^(-?[\d.]+)\s*(pt|bp|in|cm|mm|pc|em|ex|\\baselineskip)\b/);
    if (!m) return null;
    const v = Number(m[1]);
    return Math.round(m[2] === 'em' ? v * fsz * 20 : m[2] === 'ex' ? v * fsz * 0.45 * 20 : m[2] === '\\baselineskip' ? v * base * TWIPS.pt : v * TWIPS[m[2]]);
  };
  // line spacing: the distance between lines in the PDF, in pt
  let baseline = base;
  const sp = /\\usepackage\s*\[([^\]]*)\]\s*\{setspace\}|\\(onehalfspacing|doublespacing|singlespacing)\b|\\setstretch\s*\{\s*([\d.]+)\s*\}|\\linespread\s*\{\s*([\d.]+)\s*\}|\\renewcommand\s*\{?\\baselinestretch\}?\s*\{\s*([\d.]+)\s*\}/g;
  for (const m of text.matchAll(sp)) {
    const w = m[2] || (m[1] && (m[1].match(/\b(onehalfspacing|doublespacing|singlespacing)\b/) || [])[1]);
    if (w) baseline = w === 'onehalfspacing' ? 1.5 * fsz : w === 'doublespacing' ? 2 * fsz : base;
    else if (m[3] || m[4] || m[5]) baseline = base * Number(m[3] || m[4] || m[5]);
  }
  // Word's "single" for Times New Roman is about 1.15 x the font size; round to Word-like steps of 0.05
  let mult = baseline / (1.15 * fsz);
  mult = Math.abs(mult - 1) < 0.07 ? 1 : Math.round(mult / 0.05) * 0.05;
  // paragraphs: first-line indent (LaTeX's default) or a gap between paragraphs (parskip)
  let indent = Math.round(({ 10: 15, 11: 17, 12: 18 }[fsz] || 1.5 * fsz) * TWIPS.pt), gap = 0;
  const kp = copts.map((x) => x.match(/^parskip(?:=(\w+))?$/)).find(Boolean);
  if (kp || /\\usepackage\s*(\[[^\]]*\])?\s*\{parskip\}/.test(text)) {
    indent = 0; gap = Math.round((kp && /full/.test(kp[1] || '') ? 1 : 0.5) * base * TWIPS.pt);
  }
  for (const m of text.matchAll(/\\(?:setlength\s*\{?\s*\\(parindent|parskip)\s*\}?\s*\{([^}]*)\}|(parindent|parskip)\s*=?\s*(-?[\d.]+\s*[a-z]{2}))/g)) {
    const v = lenTw((m[2] || m[4]).split(/\s(plus|minus)\s/)[0]);
    if (v == null) continue;
    if ((m[1] || m[3]) === 'parindent') indent = Math.max(0, v); else gap = Math.max(0, v);
  }
  // page: geometry options (package options and \geometry{...}) and class paper options
  const g = [];
  for (const m of text.matchAll(/\\usepackage\s*\[([^\]]*)\]\s*\{geometry\}|\\geometry\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) g.push(...splitOpts(m[1] || m[2]));
  const kv = {}; let paperName = copts.find((x) => PAPERS[x]) || null, landscape = copts.includes('landscape');
  for (const o of g) {
    const [k, ...rest] = o.split('='); const key = k.trim(), val = rest.join('=').trim().replace(/^\{|\}$/g, '');
    if (PAPERS[key]) paperName = key; else if (key === 'landscape') landscape = true;
    else if (key === 'paper' || key === 'papername') { if (PAPERS[val]) paperName = val; }
    else if (val) kv[key] = val;
  }
  let paper = paperName ? [...PAPERS[paperName]] : null;
  if (landscape && paper) paper = [paper[1], paper[0]];
  const pw = (paper || PAPERS.a4paper)[0], ph = (paper || PAPERS.a4paper)[1];
  const two = (v) => { const p = splitOpts(v).map(lenTw); return [p[0], p.length > 1 ? p[1] : p[0]]; };
  let l = null, r = null, t = null, b = null;
  if (kv.margin) l = r = t = b = lenTw(kv.margin);
  if (kv.hmargin) [l, r] = two(kv.hmargin);
  if (kv.vmargin) [t, b] = two(kv.vmargin);
  for (const k of ['left', 'lmargin', 'inner']) if (kv[k]) l = lenTw(kv[k]);
  for (const k of ['right', 'rmargin', 'outer']) if (kv[k]) r = lenTw(kv[k]);
  for (const k of ['top', 'tmargin']) if (kv[k]) t = lenTw(kv[k]);
  for (const k of ['bottom', 'bmargin']) if (kv[k]) b = lenTw(kv[k]);
  const tw = lenTw(kv.textwidth || kv.width || ''), th = lenTw(kv.textheight || kv.height || '');
  if (tw && l == null && r == null) l = r = Math.round((pw - tw) / 2);
  if (th && t == null && b == null) { t = Math.round((ph - th) * 0.4); b = ph - th - t; }
  if (l != null && r == null) r = l; if (r != null && l == null) l = r;
  if (t != null && b == null) b = Math.round(t * 1.5); if (b != null && t == null) t = Math.round(b / 1.5);
  const margins = l != null || t != null ? { l, r, t, b } : null;
  return { size, line: Math.round(mult * 240), mult, indent, gap, paper, landscape, margins };
}
const PPR_ORDER = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr',
  'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi',
  'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection',
  'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'];
// set attributes of a self-closing element such as <w:spacing .../> inside a pPr, keeping the others and Word's element order
function putEl(inner, tag, attrs) {
  const re = new RegExp(`<w:${tag}((?:\\s+[\\w:]+="[^"]*")*)\\s*/>`);
  const m = inner.match(re);
  const merged = {};
  if (m) for (const a of m[1].matchAll(/([\w:]+)="([^"]*)"/g)) merged[a[1]] = a[2];
  Object.assign(merged, attrs);
  const el = `<w:${tag} ${Object.entries(merged).map(([k, v]) => `${k}="${v}"`).join(' ')} />`;
  if (m) return inner.replace(re, el);
  const later = new RegExp(`<w:(${PPR_ORDER.slice(PPR_ORDER.indexOf(tag) + 1).join('|')})\\b`);
  const n = inner.match(later);
  return n ? inner.slice(0, n.index) + el + inner.slice(n.index) : inner + el;
}
function editStylePPr(styles, id, fn) {
  return styles.replace(new RegExp(`<w:style\\b[^>]*w:styleId="${id}"[^>]*>[\\s\\S]*?</w:style>`), (s) => {
    if (/<w:pPr>[\s\S]*?<\/w:pPr>/.test(s)) return s.replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/, (m0, inner) => `<w:pPr>${fn(inner)}</w:pPr>`);
    if (/<w:pPr\s*\/>/.test(s)) return s.replace(/<w:pPr\s*\/>/, `<w:pPr>${fn('')}</w:pPr>`);
    const at = s.search(/<w:rPr>|<w:tblPr>|<\/w:style>/);
    return s.slice(0, at) + `<w:pPr>${fn('')}</w:pPr>` + s.slice(at);
  });
}
function applyLayout(styles, xml, L) {
  // styles: font sizes, body-text spacing and indent
  if (L.size && L.size !== 12) {
    const cut = styles.indexOf('</w:docDefaults>');
    const f = L.size / 12;
    styles = styles.slice(0, cut).replace(/<w:(sz|szCs) w:val="\d+"/g, (m0, t) => `<w:${t} w:val="${Math.round(2 * L.size)}"`)
      + styles.slice(cut).replace(/<w:(sz|szCs) w:val="(\d+)"/g, (m0, t, v) => `<w:${t} w:val="${Math.max(10, Math.round(Number(v) * f))}"`);
  }
  styles = styles.replace(/(<w:pPrDefault>\s*<w:pPr>)([\s\S]*?)(<\/w:pPr>)/, (m0, a, inner, c) => a + putEl(inner, 'spacing', { 'w:line': '240', 'w:lineRule': 'auto' }) + c);
  const line = { 'w:line': String(L.line), 'w:lineRule': 'auto' };
  styles = editStylePPr(styles, 'BodyText', (p) => putEl(putEl(p, 'spacing', { 'w:before': '0', 'w:after': String(L.gap), ...line }), 'ind', { 'w:firstLine': String(L.indent) }));
  for (const id of ['Abstract', 'Bibliography']) styles = editStylePPr(styles, id, (p) => putEl(p, 'spacing', line));
  // every style built on Body Text (First Paragraph, Compact for lists and table cells, ...) starts without an indent,
  // as LaTeX does after a heading
  const basedOn = {};
  for (const m of styles.matchAll(/<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)) {
    const bo = m[2].match(/<w:basedOn w:val="([^"]+)"/); basedOn[m[1]] = { base: bo ? bo[1] : null, ind: /<w:ind\b/.test(m[2]) };
  }
  const fromBody = (id, d = 0) => d < 10 && !!basedOn[id] && (basedOn[id].base === 'BodyText' || fromBody(basedOn[id].base, d + 1));
  for (const id of Object.keys(basedOn)) if (id !== 'BodyText' && !basedOn[id].ind && fromBody(id)) styles = editStylePPr(styles, id, (p) => putEl(p, 'ind', { 'w:firstLine': '0' }));
  // document: list paragraphs get the body's line spacing (not inside tables); page size and margins
  if (L.line !== 240) {
    const tables = []; let depth = 0, start = 0;
    for (const m of xml.matchAll(/<w:tbl>|<\/w:tbl>/g)) {
      if (m[0] === '<w:tbl>') { if (depth++ === 0) start = m.index; } else if (--depth === 0) tables.push([start, m.index]);
    }
    const inTable = (i) => tables.some(([a, b]) => i > a && i < b);
    xml = xml.replace(/<w:pPr>((?:(?!<\/w:pPr>)[\s\S])*?<w:numPr>[\s\S]*?)<\/w:pPr>/g, (m0, inner, off) => inTable(off) ? m0 : `<w:pPr>${putEl(inner, 'spacing', line)}</w:pPr>`);
  }
  if (L.paper) xml = xml.replace(/<w:pgSz\b[^>]*\/>/g, `<w:pgSz w:w="${L.paper[0]}" w:h="${L.paper[1]}"${L.landscape ? ' w:orient="landscape"' : ''} />`);
  if (L.margins) {
    const set = { top: L.margins.t, right: L.margins.r, bottom: L.margins.b, left: L.margins.l };
    xml = xml.replace(/<w:pgMar\b([^>]*)\/>/g, (m0, attrs) => '<w:pgMar' + attrs.replace(/w:(top|right|bottom|left)="\d+"/g, (a, k) => set[k] != null ? `w:${k}="${set[k]}"` : a) + '/>');
  }
  return { styles, xml };
}
const entryText = (en) => (en.method === 8 ? zlib.inflateRawSync(en.data) : en.data).toString('utf8');
function setEntry(en, text) {
  const raw = Buffer.from(text, 'utf8');
  Object.assign(en, { method: 8, data: zlib.deflateRawSync(raw), usize: raw.length, crc: zlib.crc32(raw) >>> 0 });
}
async function touchUpDocx(file, log, layout) {
  const entries = readZip(await fsp.readFile(file));
  const doc = entries.find((en) => en.name === 'word/document.xml');
  const sty = entries.find((en) => en.name === 'word/styles.xml');
  if (!doc) return;
  let xml = entryText(doc), changed = false;
  if (layout && sty) {
    const r = applyLayout(entryText(sty), xml, layout);
    setEntry(sty, r.styles); xml = r.xml; changed = true;
    const cm = (tw) => (tw / 1440 * 2.54).toFixed(1);
    log.push(`page layout as in the PDF: ${layout.size || 12} pt text, line spacing ${layout.mult.toFixed(2)}, `
      + (layout.indent ? `paragraph indent ${(layout.indent / 20).toFixed(0)} pt` : `${(layout.gap / 20).toFixed(0)} pt between paragraphs`)
      + (layout.margins ? `, margins ${cm(layout.margins.l)}/${cm(layout.margins.r)}/${cm(layout.margins.t)}/${cm(layout.margins.b)} cm` : '')
      + (layout.paper ? `, paper ${(layout.paper[0] / 1440 * 25.4).toFixed(0)}x${(layout.paper[1] / 1440 * 25.4).toFixed(0)} mm` : ''));
  }
  const r = fitWideTables(xml);
  if (r.n) { xml = r.xml; changed = true; log.push(`${r.n} wide table(s) set to full width with a smaller font`); }
  if (!changed) return;
  setEntry(doc, xml);
  await fsp.writeFile(file, writeZip(entries));
}

// ------------------------------------------------------------------ preamble as Pandoc should see it
// Pandoc applies \renewcommand / \renewenvironment definitions from the preamble literally. Redefinitions of things it
// already understands break the conversion: a \RenewDocumentEnvironment{tabular} that wraps every table in adjustbox
// (Prism's "fit wide tables" helper) made Pandoc stop with "expecting \end{adjustbox}", and \renewcommand{\parencite}
// that calls a \let-copy loses every citation. Word needs none of these tweaks, so they are removed from Pandoc's copy
// of the preamble (the page layout is still read from the full preamble).
const KNOWN_CMD = /^(\w*cite\w*|(sub)*section|chapter|part|(sub)?paragraph|footnote|footnotetext|caption|emph|textbf|textit|texttt|textsc|textsf|textrm|underline|ref|eqref|autoref|cref|Cref|pageref|nameref|href|url|includegraphics|item|maketitle|title|author|date|label|tableofcontents|appendix|thanks|bibliography|printbibliography)$/;
function pandocPreamble(pre) {
  const re = /\\(renewenvironment|RenewDocumentEnvironment|renewcommand|RenewDocumentCommand|DeclareRobustCommand|def|let)\b\*?\s*/g;
  let out = '', last = 0, m;
  while ((m = re.exec(pre))) {
    let i = m.index + m[0].length, name;
    if (pre[i] === '{') { const g = group(pre, i); if (!g) continue; name = g.body.trim(); i = g.end; }
    else { const n = pre.slice(i).match(/^\\([a-zA-Z@]+)/); if (!n) continue; name = '\\' + n[1]; i += n[0].length; }
    const isEnv = /environment$/i.test(m[1]);
    if (!isEnv && !KNOWN_CMD.test(name.replace(/^\\/, ''))) continue;
    // swallow the definition: \let\x\y / \let\x=\y, or every following [..] / {..} argument (and \def's #1#2 pattern)
    if (m[1] === 'let') { const t = pre.slice(i).match(/^\s*=?\s*(\\[a-zA-Z@]+|.)/); if (t) i += t[0].length; }
    else {
      if (m[1] === 'def') { const p = pre.slice(i).match(/^[^{\n]*/); i += p[0].length; }
      for (;;) {
        const j = skipWs(pre, i);
        const b = pre[j] === '{' ? group(pre, j) : pre[j] === '[' ? bracket(pre, j) : null;
        if (!b) break;
        i = b.end;
      }
    }
    out += pre.slice(last, m.index); last = i; re.lastIndex = i;
  }
  return dropLayoutCommands(out + pre.slice(last));
}

// remove layout-only commands with all their arguments (at most `max` [..]/{..} groups). Pandoc stops with "unexpected"
// on \titleformat{\chapter}[display] when its arguments continue on the next lines (seen in the body, before an appendix).
// \setlength right after \begin{description} made Pandoc give up on the whole list; \markboth is a running head.
const LAYOUT_CMDS = { titleformat: 7, titlespacing: 5, titlelabel: 1, titleclass: 3, setlength: 2, addtolength: 2, markboth: 2, markright: 1 };
function dropLayoutCommands(s) {
  const re = new RegExp(`\\\\(${Object.keys(LAYOUT_CMDS).join('|')})\\*?`, 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(s))) {
    let i = m.index + m[0].length;
    for (let k = 0; k < LAYOUT_CMDS[m[1]]; k++) {
      const j = skipWs(s, i);
      const cs = k === 0 && s.slice(j).match(/^\\[a-zA-Z@]+/); // \setlength\itemsep{3pt}
      if (cs) { i = j + cs[0].length; continue; }
      const b = s[j] === '{' ? group(s, j) : s[j] === '[' ? bracket(s, j) : null;
      if (!b) break;
      i = b.end;
    }
    out += s.slice(last, m.index); last = i; re.lastIndex = i;
  }
  return out + s.slice(last);
}

// small things Pandoc drops or chokes on, each with its text kept:
//  - \mbox / \fbox / \framebox / \makebox: Pandoc drops them outside maths, text and pictures included -> \textrm (works in maths too)
//  - a titlepage environment (its title, authors and date were lost) -> just its content
//  - \endnote (endnotes package) -> a Word footnote; \theendnotes is dropped
//  - setspace / ragged2e / flushright environments (doublespacing, singlespace, FlushRight, ...) -> just their content
//  - lists defined with enumitem's \newlist{cvlist}{description}{1} -> the base list (they vanished from Word)
const PANDOC_TEXT = /^text(bf|it|sl|sc|tt|sf|rm|md|up|normal|superscript|subscript|color|width|height|backslash|ellipsis|emdash|endash|bar|less|greater|quoteleft|quoteright|quotedbl|degree|trademark|registered|copyright|bullet|periodcentered|underscore|dollar|section|paragraph|pm|mu|asciitilde|asciicircum|style|ipa|cyrillic|greek|arabic|hebrew|vietnamese|turkish|thai|tamil|hindi|bengali|devanagari|urdu|persian|english|french|german|spanish|italian|portuguese|russian|ul|st|overline|strikeout|uppercase|lowercase)$/;
function smallFixes(body, preamble) {
  body = body.replace(/\\(mbox|fbox|framebox|makebox)\s*(\[[^\]]*\]\s*){0,2}(?=\{)/g, '\\textrm')
    .replace(/\\(begin|end)\{titlepage\}/g, '').replace(/\\endnote\b/g, '\\footnote').replace(/\\theendnotes\b/g, '')
    // line spacing (setspace) and alignment (ragged2e, flushright) environments: Pandoc dropped them with their text
    .replace(/\\begin\{spacing\}\s*\{[^{}]*\}/g, '')
    .replace(/\\(begin|end)\{(singlespace\*?|singlespacing|onehalfspace|onehalfspacing|doublespace|doublespacing|spacing|FlushRight|FlushLeft|Center|justify|flushright|flushleft|raggedleft|raggedright)\}/g, '');
  // font commands Pandoc does not know drop their words: \DeclareTextFontCommand{\textcalig}{\calligra} (a thesis wrote
  // "Certificate", "Declaration" with it) and any other \textxyz{..} -> \textrm{..}
  const fontCmds = [...preamble.matchAll(/\\DeclareTextFontCommand\s*\{?\\([a-zA-Z]+)\}?/g)].map((m) => m[1]);
  body = body.replace(/\\([a-zA-Z]+)(?=\s*\{)/g, (x, name) => (fontCmds.includes(name) || (/^text[a-z]+$/.test(name) && !/cite|ref/.test(name) && !PANDOC_TEXT.test(name)) ? '\\textrm' : x));
  for (const m of preamble.matchAll(/\\newlist\s*\{([^}]+)\}\s*\{(itemize|enumerate|description)\}/g)) {
    const esc = m[1].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    body = body.replace(new RegExp(`\\\\(begin|end)\\{${esc}\\}`, 'g'), `\\$1{${m[2]}}`);
  }
  // list options: Pandoc reads the short enumerate style [(a)] / [i.], ignores most enumitem keys, and gives up on the whole
  // list for a label with braces ([label={[J\arabic*]}]); a size switch right after \begin{description} also loses the list.
  // So: label=(\alph*) -> [(a)], every other option dropped, \small etc. at the start of a list removed.
  const re = /\\begin\{(itemize|enumerate|description)\}/g;
  let out = '', last = 0, m;
  while ((m = re.exec(body))) {
    let i = m.index + m[0].length, opt = '';
    const j = skipWs(body, i);
    if (body[j] === '[') {
      const b = bracket(body, j);
      if (b) {
        i = b.end;
        const lab = m[1] === 'enumerate' && (b.body.match(/(?:^|,)\s*label\s*=\s*(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|[^,]*)/) || [])[1];
        if (lab) {
          const short = lab.replace(/^\{([\s\S]*)\}$/, '$1').trim().replace(/\\arabic\*/g, '1').replace(/\\alph\*/g, 'a')
            .replace(/\\Alph\*/g, 'A').replace(/\\roman\*/g, 'i').replace(/\\Roman\*/g, 'I').replace(/[{}]/g, '');
          if (/^[(\[]?[1aAiI][.)\]]?$/.test(short)) opt = `[${short}]`;
        } else if (m[1] === 'enumerate' && /^\s*[(\[]?[1aAiI][.)\]]?\s*$/.test(b.body)) opt = `[${b.body.trim()}]`; // already short
      }
    }
    const sz = body.slice(i).match(/^(\s*\\(tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|itshape|bfseries|rmfamily|sffamily|ttfamily)\b)+/);
    if (sz) i += sz[0].length;
    out += body.slice(last, m.index) + m[0] + opt; last = i; re.lastIndex = i;
  }
  return out + body.slice(last);
}

// ------------------------------------------------------------------ framed boxes (tcolorbox, mdframed, framed)
// Pandoc does not know these boxes: their text was dropped from Word (or, for some, the whole export stopped). Each box
// becomes its title as a bold line followed by its content. Boxes defined in the preamble with \newtcolorbox / \newmdenv
// are found by name; their title= option (with #1.. filled in from the arguments) is used.
const BOX_ENVS = ['tcolorbox', 'mdframed', 'framed', 'shaded', 'snugshade', 'leftbar', 'oframed'];
function boxTitle(opts) {
  const m = (opts || '').match(/(?:^|,)\s*title\s*=\s*/);
  if (!m) return '';
  const i = m.index + m[0].length;
  const g = opts[i] === '{' ? group(opts, i) : null;
  const t = g ? g.body : opts.slice(i).split(',')[0];
  return t.replace(/\\ding\s*\{\d+\}|\\fa[A-Z][a-zA-Z]*(\{\})?/g, '').replace(/\\\s/g, ' ').replace(/~/g, ' ').trim();
}
function convertBoxes(body, preamble) {
  const defs = new Map(); // name -> { n, optFirst, opts }
  for (const m of preamble.matchAll(/\\(?:new|renew)tcolorbox\s*(\[[^\]]*\])?\s*\{([^}]+)\}\s*(?:\[(\d)\])?\s*(\[[^\]]*\])?\s*(?=\{)/g)) {
    const g = group(preamble, m.index + m[0].length);
    defs.set(m[2].trim(), { n: Number(m[3] || 0), optFirst: !!m[4], opts: g ? g.body : '' });
  }
  for (const m of preamble.matchAll(/\\newmdenv\s*(\[[^\]]*\])?\s*\{([^}]+)\}/g)) defs.set(m[2].trim(), { n: 0, optFirst: false, opts: (m[1] || '').slice(1, -1), md: true });
  const names = [...BOX_ENVS, ...defs.keys()].filter((n, k, a) => a.indexOf(n) === k);
  let count = 0;
  const conv = (s) => {
    let out = '', i = 0, env;
    while ((env = findEnv(s, names.map((n) => n.replace(/\*/g, '\\*')), i))) {
      const def = defs.get(env.name), inner = env.inner;
      let j = 0, opts = def ? def.opts : '';
      const args = [];
      const take = (kind) => { const k = skipWs(inner, j); const b = kind === '[' ? (inner[k] === '[' ? bracket(inner, k) : null) : group(inner, k); if (b) { j = b.end; return b.body; } return null; };
      if (!def || def.md) { const o = take('['); if (o != null) opts += ',' + o; }
      else for (let a = 1; a <= def.n; a++) args.push((a === 1 && def.optFirst ? take('[') : take('{')) || '');
      if (env.name === 'framed' || env.name === 'leftbar') opts = '';
      const title = boxTitle(opts).replace(/#(\d)/g, (x, d) => args[d - 1] || '');
      out += s.slice(i, env.start) + '\n\n' + (title ? `\\textbf{${title}}\n\n` : '') + conv(inner.slice(j)).trim() + '\n\n';
      i = env.end; count++;
    }
    return out + s.slice(i);
  };
  return { body: conv(body), count };
}

// ------------------------------------------------------------------ Beamer slides -> an ordinary document
// Pandoc does not know Beamer's frame, block and columns environments. With latex+raw_tex it keeps them as raw LaTeX,
// which Word drops, so a presentation came out as nothing but its \section headings. Here every frame becomes an
// unnumbered heading (its title) followed by its content, blocks become a bold title line, theorem-like environments
// a bold "Theorem (name)." lead-in, and overlays (\pause, <2->, \only, \uncover) are removed. The title frame and a
// frame holding only \tableofcontents are left out (Word shows the title from \title / \author / \date).
const BEAMER_THM = { theorem: 'Theorem', corollary: 'Corollary', definition: 'Definition', definitions: 'Definitions', fact: 'Fact',
  lemma: 'Lemma', example: 'Example', examples: 'Examples' };
function beamerToArticle(body, preamble) {
  // overlay specifications: \item<2->, \only<1>{..}, \begin{itemize}[<+->]
  body = body
    .replace(/\\(item|only|uncover|visible|invisible|onslide|alt|alert|structure|textbf|textit|emph|textsl|color|textcolor|includegraphics|action|label|note)\s*<[^<>{}$\n]*>/g, '\\$1')
    .replace(/(\\begin\{(?:itemize|enumerate|description)\})\s*\[<[^\]]*>\]/g, '$1')
    .replace(/\\pause\b(\[\d+\])?/g, '').replace(/\\(only|uncover|visible|invisible|onslide)\b\*?(?=\s*\{)/g, '')
    .replace(/\\onslide\b\*?/g, '').replace(/\\structure\b/g, '\\textbf');
  body = takeCommand(body, 'note').text;
  body = body.replace(/\\(begin|end)\{columns\}(\[[^\]]*\])?/g, '').replace(/\\end\{column\}/g, '')
    .replace(/\\begin\{column\}(\[[^\]]*\])?\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '');
  // a heading level below the document's own sections
  const level = /\\subsection\b/.test(body) ? 'subsubsection' : /\\section\b/.test(body) ? 'subsection' : 'section';
  const optArgs = (s, i) => { // skip <..> and [..] arguments; returns the index after them
    for (;;) {
      const j = skipWs(s, i);
      if (s[j] === '<') { const k = s.indexOf('>', j); if (k < 0) return i; i = k + 1; continue; }
      if (s[j] === '[') { const b = bracket(s, j); if (!b) return i; i = b.end; continue; }
      return i;
    }
  };
  const replaceEnvs = (s, names, fn) => {
    let out = '', i = 0, env;
    while ((env = findEnv(s, names, i))) { out += s.slice(i, env.start) + fn(env); i = env.end; }
    return out + s.slice(i);
  };
  // blocks and theorem-like environments (beamer predefines these; Pandoc only knows them after a \newtheorem)
  const own = new Set([...preamble.matchAll(/\\newtheorem\*?\s*\{([^}]+)\}/g)].map((m) => m[1].trim()));
  const thm = Object.keys(BEAMER_THM).filter((n) => !own.has(n));
  const blocks = (s) => replaceEnvs(s, ['block', 'alertblock', 'exampleblock', ...thm], (env) => {
    let i = optArgs(env.inner, 0), title = '';
    if (BEAMER_THM[env.name]) {
      const b = bracket(env.inner, skipWs(env.inner, 0));
      if (b) { title = ` (${b.body})`; i = optArgs(env.inner, b.end); }
      return `\n\n\\textbf{${BEAMER_THM[env.name]}${title}.} ${blocks(env.inner.slice(i)).trim()}\n\n`;
    }
    const g = group(env.inner, skipWs(env.inner, i));
    if (g) { title = g.body.trim(); i = g.end; }
    return '\n\n' + (title ? `\\textbf{${title}}\n\n` : '') + blocks(env.inner.slice(i)).trim() + '\n\n';
  });
  // frames
  return replaceEnvs(body, ['frame'], (env) => {
    const s = env.inner;
    let i = optArgs(s, 0), title = '', sub = '';
    let g = group(s, skipWs(s, i));
    if (g) { title = g.body.trim(); i = g.end; g = group(s, skipWs(s, i)); if (g) { sub = g.body.trim(); i = g.end; } }
    let content = s.slice(i);
    if (/\\titlepage\b|\\maketitle\b/.test(content)) return '\n';
    const ft = takeCommand(content.replace(/\\(frametitle|framesubtitle)\s*<[^<>]*>/g, '\\$1'), 'frametitle');
    const fs2 = takeCommand(ft.text, 'framesubtitle');
    content = fs2.text.replace(/\\tableofcontents\b(\[[^\]]*\])?/g, '');
    if (!title && ft.found.length) title = ft.found[0].trim();
    if (!sub && fs2.found.length) sub = fs2.found[0].trim();
    if (!content.replace(/\\[vh]space\*?\s*\{[^}]*\}|\\(centering|bigskip|medskip|smallskip)\b|\s/g, '')) return '\n';
    return '\n\n' + (title ? `\\${level}*{${title}}\n\n` : '') + (sub ? `\\textit{${sub}}\n\n` : '') + blocks(content).trim() + '\n\n';
  });
}

async function buildDocx(o) {
  // o: { root, mainAbs, pandoc, engine, run, which, refDoc, outName }
  const dir = path.dirname(o.mainAbs);
  const cacheAbs = path.join(dir, CACHE);
  await fsp.mkdir(cacheAbs, { recursive: true });
  const notes = []; // warnings shown in the Logs panel
  const log = [];

  // 1. inline \input / \include (comments removed first, so commented-out lines stay out)
  const seen = new Set();
  async function flatten(file, depth) {
    let s;
    try { s = stripComments(await fsp.readFile(file, 'utf8')); } catch { return null; }
    if (depth > 12) return s;
    const re = /\\(input|include)\s*\{([^}]+)\}/g;
    let out = '', last = 0, m;
    while ((m = re.exec(s))) {
      let f = path.resolve(dir, m[2].trim());
      if (!fs.existsSync(f) && fs.existsSync(f + '.tex')) f += '.tex';
      const key = f.toLowerCase();
      const sub = !seen.has(key) && fs.existsSync(f) && fs.statSync(f).isFile() ? (seen.add(key), await flatten(f, depth + 1)) : null;
      out += s.slice(last, m.index) + (sub != null ? '\n' + sub + '\n' : m[0]); last = m.index + m[0].length;
    }
    return out + s.slice(last);
  }
  let src = await flatten(o.mainAbs, 0);
  const bd = src.indexOf('\\begin{document}');
  const preamble = bd >= 0 ? src.slice(0, bd) : '';
  let body = bd >= 0 ? src.slice(bd) : src;
  const cls = (preamble.match(/\\documentclass\s*(\[[^\]]*\])?\s*\{([^}]+)\}/) || []);
  const classOpts = (cls[1] || '').slice(1, -1).split(',').map((x) => x.trim()).filter((x) => /^\d+pt$/.test(x));
  if ((cls[2] || '').trim() === 'beamer') { body = beamerToArticle(body, preamble); log.push('beamer: slides turned into headings and paragraphs'); }
  body = smallFixes(dropLayoutCommands(body), preamble);
  { const b = convertBoxes(body, preamble); body = b.body; if (b.count) log.push(`${b.count} framed box(es) turned into a bold title and text`); }
  const tools = { pdftoppm: await o.which('pdftoppm'), gs: (await o.which('mgs')) || (await o.which('gswin64c')) };

  // 2. graphics: resolve file names, convert PDF/EPS to PNG
  const gpaths = [''];
  const gp = preamble.match(/\\graphicspath\s*\{((?:\{[^}]*\}\s*)+)\}/);
  if (gp) for (const m of gp[1].matchAll(/\{([^}]*)\}/g)) gpaths.push(m[1]);
  const EXTS = ['', '.png', '.jpg', '.jpeg', '.pdf', '.eps', '.PNG', '.JPG', '.PDF'];
  function resolveGraphic(name) {
    for (const g of gpaths) for (const e of EXTS) {
      const f = path.resolve(dir, g, name + e);
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
    }
    return null;
  }
  async function toPng(file, page) {
    const ext = path.extname(file).toLowerCase();
    const out = path.join(cacheAbs, 'img-' + hash(file.toLowerCase() + '|' + page));
    const png = out + '.png';
    try { if (fs.statSync(png).mtimeMs >= fs.statSync(file).mtimeMs) return png; } catch {}
    if (ext === '.pdf' && tools.pdftoppm) await o.run(tools.pdftoppm, ['-r', String(DPI), '-png', '-singlefile', '-f', String(page), '-l', String(page), file, out], { timeout: 120000 });
    else if (ext === '.eps' && tools.gs) await o.run(tools.gs, ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', `-r${DPI}`, '-dEPSCrop', '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', `-sOutputFile=${png}`, file], { timeout: 120000 });
    return fs.existsSync(png) ? png : null;
  }
  const relToDir = (f) => path.relative(dir, f).replace(/\\/g, '/');
  {
    const re = /\\includegraphics\s*(\[[^\]]*\])?\s*\{([^}]+)\}/g;
    let out = '', last = 0, m;
    while ((m = re.exec(body))) {
      let opts = m[1] ? m[1].slice(1, -1) : '';
      const f = resolveGraphic(m[2].trim());
      let target = m[2];
      if (f) {
        target = relToDir(f);
        if (/\.(pdf|eps)$/i.test(f)) {
          const page = Number((opts.match(/page\s*=\s*(\d+)/) || [])[1] || 1);
          const png = await toPng(f, page);
          if (png) {
            target = relToDir(png);
            if (!/(^|,)\s*(width|height|scale)\s*=/.test(opts)) { const sz = pngSize(png); if (sz) opts = (opts ? opts + ',' : '') + 'width=' + inches(sz.w); }
            const sc = opts.match(/(^|,)\s*scale\s*=\s*([\d.]+)/);
            if (sc) { const sz = pngSize(png); if (sz) opts = opts.replace(/(^|,)\s*scale\s*=\s*[\d.]+/, `$1width=${inches(sz.w * Number(sc[2]))}`); }
          } else notes.push(`Could not convert ${path.basename(f)} to an image for Word (pdftoppm/Ghostscript not found).`);
        }
      } else notes.push(`Figure file not found: ${m[2]}`);
      out += body.slice(last, m.index) + `\\includegraphics${opts ? '[' + opts + ']' : ''}{${target}}`; last = m.index + m[0].length;
    }
    body = out + body.slice(last);
  }

  // 3. render LaTeX snippets (TikZ, unreadable tables) to PNG with the user's own preamble
  const fontspec = /\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\b(fontspec|unicode-math)\b/.test(preamble);
  const engine = fontspec ? (o.engine === 'lualatex' ? 'lualatex' : 'xelatex') : (['pdflatex', 'xelatex', 'lualatex'].includes(o.engine) ? o.engine : 'pdflatex');
  const userPre = preamble.replace(/\\documentclass\s*(\[[^\]]*\])?\s*\{[^}]*\}/, '')
    .replace(/\\usepackage\s*(\[[^\]]*\])?\s*\{(endfloat|lineno|fancyhdr|titling)\}/g, '').replace(/\\(linenumbers|includeonly\{[^}]*\})/g, '');
  // packages first, then settings that need them: a beamer deck may \definecolor before \usepackage{xcolor} (beamer loads it)
  const minimalLines = userPre.split(/\r?\n/);
  const minimalPkgs = minimalLines.filter((l) => /\\(usepackage|RequirePackage)\b.*\{[^}]*(tikz|pgfplots|xcolor|color|amsmath|amssymb|booktabs|multirow|siunitx|threeparttable|array|graphicx|circuitikz|forest|dcolumn|makecell|tabularx|longtable)/.test(l));
  const minimalPre = [...(minimalPkgs.some((l) => /\bx?color\b/.test(l)) ? [] : ['\\usepackage{xcolor}']), ...minimalPkgs,
    ...minimalLines.filter((l) => /\\(usetikzlibrary|usepgfplotslibrary|pgfplotsset|tikzset|definecolor|colorlet|newcolumntype|sisetup)\b/.test(l))].join('\n');
  async function render(snippet, kind) {
    const key = hash(engine + '|' + classOpts.join() + '|' + userPre + '|' + snippet);
    const base = path.join(cacheAbs, kind + '-' + key);
    if (fs.existsSync(base + '.png')) return base + '.png';
    if (!tools.pdftoppm) return null;
    const engineExe = await o.which(engine);
    if (!engineExe) return null;
    const isMiktex = /miktex/i.test(engineExe);
    const opts = ['border=4pt', ...classOpts, ...(kind === 'tbl' ? ['varwidth=17cm'] : [])].join(',');
    for (const pre of [userPre, minimalPre]) {
      const tex = `\\documentclass[${opts}]{standalone}\n${pre}\n\\begin{document}\n${snippet}\n\\end{document}\n`;
      await fsp.writeFile(base + '.tex', tex, 'utf8');
      const args = ['-interaction=nonstopmode', '-halt-on-error', `-output-directory=${CACHE}`, relToDir(base + '.tex')];
      if (isMiktex) args.unshift('-enable-installer');
      const r = await o.run(engine, args, { cwd: dir, timeout: 300000 });
      log.push(`render ${kind}-${key} with ${engine}: ${r.code === 0 ? 'ok' : 'failed'}`);
      if (r.code === 0 && fs.existsSync(base + '.pdf')) {
        await o.run(tools.pdftoppm, ['-r', String(DPI), '-png', '-singlefile', base + '.pdf', base], { timeout: 120000 });
        for (const e of ['.aux', '.log', '.tex', '.pdf', '.out', '.nav', '.snm', '.toc']) fsp.unlink(base + e).catch(() => {});
        if (fs.existsSync(base + '.png')) return base + '.png';
      }
    }
    return null;
  }
  // 3a. TikZ / pgfplots / forest / circuitikz drawings
  {
    let out = '', i = 0, env, n = 0;
    while ((env = findEnv(body, ['tikzpicture', 'circuitikz', 'forest'], i))) {
      const snippet = body.slice(env.start, env.end);
      const png = await render(snippet, 'tikz');
      let rep = snippet;
      if (png) { const sz = pngSize(png); rep = `\\includegraphics[width=${inches(sz ? sz.w : 600)}]{${relToDir(png)}}`; n++; }
      else notes.push('A TikZ drawing could not be rendered for Word (see the PDF log for LaTeX errors).');
      out += body.slice(i, env.start) + rep; i = env.end;
    }
    body = out + body.slice(i);
    if (n) log.push(`${n} drawing(s) rendered as images`);
  }
  // 3b. tables: simplify what Pandoc can't read; if it still can't, render the table as an image
  // >{\raggedright\arraybackslash} / <{..} in a column spec: Pandoc pastes that code into every cell, which drops
  // \multicolumn rows (e.g. an italic "Regions" heading row) and leaves raw \arraybackslash everywhere. Word needs none of it.
  body = body.replace(/(\\begin\{(?:tabular\*|tabularx|tabulary)\}\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\s*(?=\{)|\\begin\{(?:tabular|longtable)\}\s*(?:\[[^\]]*\]\s*)?(?=\{))/g, '$1\u0002')
    .split('\u0002').map((part, k) => {
      if (k === 0) return part;
      const g = group(part, 0);
      if (!g || !/[<>]\{/.test(g.body)) return part;
      let spec = g.body, prev;
      do { prev = spec; spec = spec.replace(/[<>]\{[^{}]*(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}[^{}]*)*\}/g, ''); } while (spec !== prev);
      return '{' + spec + '}' + part.slice(g.end);
    }).join('');
  const tableImages = new Set();
  {
    const pandocReads = async (tex) => {
      const r = await o.run(o.pandoc, ['-f', 'latex+raw_tex', '-t', 'json'], { cwd: dir, input: pandocPreamble(preamble) + '\\begin{document}\n' + tex + '\n\\end{document}\n', timeout: 60000 });
      if (r.code !== 0) return false;
      // readable = Pandoc produced a real table and kept no raw tabular code
      return /"t":"Table"/.test(r.stdout) && !/\\\\begin\{(tabular|tabularx|longtable)/.test(r.stdout);
    };
    let out = '', i = 0, env;
    while ((env = findEnv(body, ['table', 'table\\*', 'sidewaystable'], i))) {
      let inner = env.inner;
      if (!/\\begin\{(tabular|tabularx|tabular\*|longtable)/.test(inner)) { out += body.slice(i, env.end); i = env.end; continue; }
      // simplify: siunitx S columns -> c, drop wrappers Pandoc doesn't know, table notes -> a paragraph
      // rewrite the column spec of every tabular
      let simple = inner.replace(/\\begin\{tabular\}\s*\{/g, '\u0001');
      simple = simple.split('\u0001').map((part, k) => {
        if (k === 0) return part;
        const g = group('{' + part, 0);
        if (!g) return '\\begin{tabular}{' + part;
        const spec = g.body.replace(/S(\[[^\]]*\])?/g, 'c').replace(/D\{[^}]*\}\{[^}]*\}\{[^}]*\}/g, 'c');
        return '\\begin{tabular}{' + spec + '}' + part.slice(g.end - 1);
      }).join('');
      simple = simple.replace(/\\(begin|end)\{(threeparttable|ThreePartTable|adjustbox)\}(\{[^}]*\})?/g, '')
        .replace(/\\begin\{tablenotes\}(\[[^\]]*\])?([\s\S]*?)\\end\{tablenotes\}/g, (m0, a, notesTxt) => '\n\n' + notesTxt.replace(/\\item\s*(\[[^\]]*\])?/g, (x, lab) => ' ' + (lab ? lab.slice(1, -1) + ' ' : '')).trim() + '\n\n')
        .replace(/\\resizebox\s*\{[^}]*\}\s*\{[^}]*\}\s*\{/g, '{').replace(/\\scalebox\s*\{[^}]*\}\s*\{/g, '{')
        // regression-table habits: \sym{***} or $^{***}$ stars -> superscript text, $-$ -> a real minus sign (no small maths objects in Word)
        .replace(/\\sym\s*\{([^{}]*)\}/g, '\\textsuperscript{$1}').replace(/\$\s*\^\s*\{?(\*+|\\dagger|\\ddagger|[abc+])\}?\s*\$/g, (m0, x) => `\\textsuperscript{${x}}`)
        .replace(/(^|[\s&(\[{~])\$\s*-\s*\$(?=\s*[\d.])/gm, '$1\u2212')
        // booktabs spacing: after a bare \addlinespace Pandoc drops the next row (e.g. a "Panel B" heading); Word needs none of it
        .replace(/\\addlinespace\b\s*(\[[^\]]*\])?/g, '').replace(/\\morecmidrules\b/g, '')
        .replace(/\\specialrule\s*\{[^}]*\}\s*\{[^}]*\}\s*\{[^}]*\}/g, '\\midrule')
        // \multicolumn{3}{@{}l}{...} (a panel heading without padding) makes Pandoc give up on the whole table: keep only the
        // alignment letter (Word has no such padding anyway); p{..}/m{..}/X become l
        .replace(/\\multicolumn\s*\{(\d+)\}\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, (m0, n, spec) => {
          const a = (spec.replace(/[@!<>]\{[^{}]*\}/g, '').match(/[lcrpmbX]/) || ['l'])[0];
          return `\\multicolumn{${n}}{${/[pmbX]/.test(a) ? 'l' : a}}`;
        });
      const sEnv = `\\begin{${env.name}}${simple}\\end{${env.name}}`;
      if (await pandocReads(sEnv)) { out += body.slice(i, env.start) + `\\begin{${env.name}}${markTableNotes(simple)}\\end{${env.name}}`; i = env.end; continue; }
      if (process.env.FOLIO_DOCX_DEBUG) await fsp.writeFile(path.join(cacheAbs, 'failed-table-' + hash(sEnv) + '.tex'), sEnv, 'utf8');
      // fall back to an image of the table body, keeping caption and label as text
      const cap = takeCommand(inner.replace(/^\s*\[[^\]]*\]/, ''), 'caption'); const lab = takeCommand(cap.text, 'label');
      // a \label may also sit inside the caption (esttab does this)
      if (cap.found.length) { const inCap = takeCommand(cap.found[0], 'label'); cap.found[0] = inCap.text; lab.found.push(...inCap.found); }
      const content = lab.text.replace(/\\centering\b/g, '');
      const png = await render(`\\centering\n${content}`, 'tbl');
      if (png) {
        const sz = pngSize(png);
        const rel = relToDir(png); tableImages.add(rel);
        out += body.slice(i, env.start) + `\\begin{figure}\n\\centering\n\\includegraphics[width=${inches(Math.min(sz ? sz.w : 1800, 6.3 * DPI))}]{${rel}}\n` +
          (cap.found.length ? `\\caption{${cap.found[0]}}\n` : '') + (lab.found.length ? `\\label{${lab.found[0]}}\n` : '') + '\\end{figure}';
      } else { out += body.slice(i, env.start) + sEnv; notes.push('A table could not be converted for Word and may be missing.'); }
      i = env.end;
    }
    body = out + body.slice(i);
  }
  // 3c. bibliography and citations as in the PDF (hand-written thebibliography, or the .bbl of the last PDF compile)
  body = prepareBibliography(body, preamble, o, notes, log);

  // appendix marker (Pandoc drops \appendix; we letter the sections after it)
  body = body.replace(/\\appendix\b/g, '\\begin{studioappendix}\\end{studioappendix}');
  // counter resets and number formats, e.g. appendix tables "A1": \setcounter{table}{0}, \renewcommand{\thetable}{A\arabic{table}}
  body = body.replace(/\\setcounter\s*\{(table|figure|equation)\}\s*\{(\d+)\}/g, '\\begin{studioset}$1=$2\\end{studioset}')
    .replace(/\\renewcommand\s*\{?\\the(table|figure|equation)\}?\s*\{([^{}\\]*)\\arabic\{\1\}\}/g, '\\begin{studiothe}$1=$2\\end{studiothe}');

  // 4. Pandoc: LaTeX -> JSON AST
  // \today as LaTeX prints it ("December 18, 2026"; babel british "18th December 2026", australian/newzealand "18 December 2026"); Pandoc drops it
  const now = new Date(), month = now.toLocaleString('en-US', { month: 'long' });
  const bab = (/\\usepackage\s*\[([^\]]*)\]\s*\{babel\}/.exec(preamble) || [])[1] || '';
  const d = now.getDate(), th = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
  const today = /\b(british|UKenglish)\b/.test(bab) ? `${d}${th} ${month} ${now.getFullYear()}`   // babel british: "18th December 2026"
    : /\b(australian|newzealand)\b/.test(bab) ? `${d} ${month} ${now.getFullYear()}` : `${month} ${d}, ${now.getFullYear()}`;
  const prepared = (pandocPreamble(preamble) + body).replace(/\\today(?![a-zA-Z])(\{\})?[ \t]*/g, today);   // like TeX, the spaces after \today are swallowed
  if (process.env.FOLIO_DOCX_DEBUG) await fsp.writeFile(path.join(cacheAbs, 'prepared.tex'), prepared, 'utf8');
  const r1 = await o.run(o.pandoc, ['-f', 'latex+raw_tex', '-t', 'json', '--resource-path=.'], { cwd: dir, input: prepared, timeout: 180000 });
  if (r1.code !== 0) {
    const env = (r1.out.match(/expecting \\end\{([^}]+)\}/) || [])[1];
    const plain = env ? `Pandoc could not read the document: a \\begin{${env}} has no matching \\end{${env}} (or the file ends too early). Check that the PDF compiles without errors.`
      : r1.out.trim().split(/\r?\n/).slice(-3).join(' ');
    return { ok: false, notes, log: log.join('\n') + '\n' + r1.out, error: plain };
  }
  const doc = JSON.parse(r1.stdout);
  styleBibliography(doc.blocks);
  const tableNotes = wrapMarked(doc.blocks, 'studiotnote', 'Table Note');
  if (tableNotes) log.push(`tables: ${tableNotes} note(s) set in the small "Table Note" style`);
  const pandocWarnings = r1.stderr;

  // 5. numbering and cross-references
  const numberSections = !/\\setcounter\{secnumdepth\}\{\s*(-|0\s*\})/.test(preamble) && /\\(chapter|section)\s*(\[[^\]]*\])?\s*\{/.test(body);
  const hasChapters = /\\chapter\s*(\[[^\]]*\])?\s*\{/.test(body);
  const eqWithin = (preamble.match(/\\numberwithin\{equation\}\{(section|chapter)\}/) || [])[1];
  // report/book (anything with \chapter) number figures, tables and equations within the chapter: Figure 2.1, Table 5.3, (3.4);
  // \counterwithout{figure}{chapter} switches that off
  const byChapter = (c) => hasChapters && !new RegExp(`\\\\counterwithout\\*?\\s*\\{${c}\\}`).test(preamble);
  const chapPrefix = (c) => (byChapter(c) && sec[0] ? (appendix ? String.fromCharCode(64 + sec[0]) : sec[0]) + '.' : '');
  const figNo = () => pre.figure ? pre.figure + fig : chapPrefix('figure') + fig;
  const tabNo = () => pre.table ? pre.table + tab : chapPrefix('table') + tab;
  const labels = new Map(); // label -> { num, kind }
  const S = (t) => ({ t: 'Str', c: t }), SP = { t: 'Space' };
  const strs = (text) => text.split(' ').flatMap((w, k) => (k ? [SP, S(w)] : [S(w)])).filter((x) => x.t !== 'Str' || x.c);
  const sec = [0, 0, 0, 0, 0, 0];
  let appendix = false, fig = 0, tab = 0, eq = 0, sub = 0, rawDropped = 0;
  const droppedRaw = []; // the LaTeX Word cannot show (reported when it holds real text)
  const pre = { table: '', figure: '', equation: '' }; // number prefixes set by \renewcommand{\thetable}{A\arabic{table}}
  const marker = (text) => {
    let m = text.match(/studioset\}(table|figure|equation)=(\d+)/);
    if (m) { const v = Number(m[2]); if (m[1] === 'table') tab = v; else if (m[1] === 'figure') fig = v; else eq = v; return true; }
    m = text.match(/studiothe\}(table|figure|equation)=([^\\]*)\\end/);
    if (m) { pre[m[1]] = m[2]; return true; }
    if (/studioappendix/.test(text)) { appendix = true; sec.fill(0); return true; }
    return false;
  };
  const secNum = (level) => {
    const parts = sec.slice(0, level).map((n, k) => (k === 0 && appendix ? String.fromCharCode(64 + n) : String(n)));
    return parts.join('.');
  };
  const eqLabel = () => pre.equation + ((eqWithin || byChapter('equation')) && sec[0] && !pre.equation ? (appendix ? String.fromCharCode(64 + sec[0]) : sec[0]) + '.' + eq : String(eq));
  const NUMBERED = /^(equation|align|gather|multline|flalign|alignat|eqnarray)$/;
  function splitRows(s) {
    const rows = []; let d = 0, e = 0, st = 0;
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      if (c === '\\') {
        if (s.startsWith('\\begin{', j)) e++;
        else if (s.startsWith('\\end{', j)) e--;
        else if (s[j + 1] === '\\' && d === 0 && e === 0) { rows.push(s.slice(st, j)); st = j + 2; j++; continue; }
        j++; continue;
      }
      if (c === '{') d++; else if (c === '}') d--;
    }
    rows.push(s.slice(st));
    return rows;
  }
  function numberMath(text) {
    const m = text.match(/^\s*\\begin\{([a-zA-Z]+)(\*?)\}(\{\d+\})?([\s\S]*)\\end\{\1\*?\}\s*$/);
    const clean = (s) => s.replace(/\\label\{[^}]*\}/g, '').replace(/\\(nonumber|notag)\b/g, '');
    if (!m) return clean(text);
    const [, envName, star, , inner] = m;
    const multi = /^(align|gather|flalign|alignat|eqnarray)$/.test(envName);
    const wrap = envName === 'gather' || envName === 'multline' ? 'gathered' : multi ? 'aligned' : null;
    if (star || !NUMBERED.test(envName)) return wrap ? `\\begin{${wrap}}${clean(inner)}\\end{${wrap}}` : clean(inner);
    const tagged = (row) => {
      if (/\\(nonumber|notag)\b/.test(row) || !row.trim()) return clean(row);
      eq++;
      const n = eqLabel();
      for (const l of row.matchAll(/\\label\{([^}]*)\}/g)) labels.set(l[1], { num: n, kind: 'eq' });
      const tag = row.match(/\\tag\*?\{([^}]*)\}/);
      if (tag) { eq--; return clean(row).replace(/\\tag\*?\{[^}]*\}/, '') + `\\qquad(${tag[1]})`; }
      return clean(row) + `\\qquad(${n})`;
    };
    if (multi) return `\\begin{${wrap}}${splitRows(inner).map(tagged).filter((r) => r.trim()).join('\\\\')}\\end{${wrap}}`;
    if (wrap) return `\\begin{${wrap}}${tagged(inner.replace(/\s+$/, ''))}\\end{${wrap}}`; // multline: one number, on the last line
    return tagged(inner);
  }
  const prefixCaption = (caption, label) => {
    const blocks = caption && caption[1];
    if (!blocks || !blocks.length) return false;
    const first = blocks[0];
    if (first && (first.t === 'Plain' || first.t === 'Para')) first.c.unshift(...strs(label.startsWith('(') ? label : label + ':'), SP);
    return true;
  };
  let lastNumbered = null; // the last numbered heading, figure or table (what a stray \label refers to)
  function pass1(node, inFigure) {
    if (Array.isArray(node)) { for (const x of node) pass1(x, inFigure); return; }
    if (!node || typeof node !== 'object') return;
    switch (node.t) {
      case 'Header': {
        const [level, attr, inl] = node.c;
        if (attr[1].includes('unnumbered') || !numberSections) break;
        const lv = hasChapters ? level : level; // \chapter is level 1 when present, else \section is
        sec[lv - 1]++; for (let k = lv; k < sec.length; k++) sec[k] = 0;
        if (lv === 1) { if (eqWithin || byChapter('equation')) eq = 0; if (byChapter('figure')) fig = 0; if (byChapter('table')) tab = 0; }
        const n = secNum(lv);
        lastNumbered = { num: n, kind: lv === 1 && hasChapters ? 'chapter' : appendix && lv === 1 ? 'appendix' : 'section' };
        if (attr[0]) labels.set(attr[0], lastNumbered);
        if (lv <= 4) inl.unshift(S(n), { t: 'Str', c: '\u2003' });
        break;
      }
      case 'Math':
        if (node.c[0].t === 'DisplayMath') node.c[1] = numberMath(node.c[1]);
        else node.c[1] = node.c[1].replace(/\\label\{[^}]*\}/g, '');
        return;
      case 'RawBlock':
        if (!marker(node.c[1]) && (node.c[0] === 'latex' || node.c[0] === 'tex')) { rawDropped++; droppedRaw.push(node.c[1]); }
        return;
      case 'Figure': {
        const [attr, caption, blocks] = node.c;
        const isTableImg = JSON.stringify(blocks).match(/"([^"]*\/tbl-[0-9a-f]+\.png)"/);
        if (inFigure) { sub++; const l = String.fromCharCode(96 + sub); if (attr[0]) labels.set(attr[0], { num: figNo() + l, kind: 'figure' }); prefixCaption(caption, `(${l})`); pass1(blocks, true); return; }
        const hasCap = caption && caption[1] && caption[1].length;
        if (isTableImg && tableImages.has(isTableImg[1])) {
          if (hasCap) { tab++; prefixCaption(caption, `Table ${tabNo()}`); }
          if (attr[0]) labels.set(attr[0], { num: tabNo(), kind: 'table' });
          node.tableImage = true;
        } else {
          if (hasCap) { fig++; prefixCaption(caption, `Figure ${figNo()}`); lastNumbered = { num: figNo(), kind: 'figure' }; }
          if (attr[0]) labels.set(attr[0], { num: figNo(), kind: 'figure' });
        }
        sub = 0; pass1(blocks, true);
        if (caption) pass1(caption[1], true);
        return;
      }
      case 'Table': {
        const [attr, caption] = node.c;
        if (caption && caption[1] && caption[1].length) { tab++; prefixCaption(caption, `Table ${tabNo()}`); lastNumbered = { num: tabNo(), kind: 'table' }; }
        if (attr[0]) labels.set(attr[0], { num: tabNo(), kind: 'table' });
        break;
      }
      case 'RawInline': {
        // a second \label after a heading (\section{..}\label{a}\label{b}) stays as raw code: like LaTeX, it names the last numbered item
        const lb = node.c[1].trim().match(/^\\label\{([^}]+)\}$/);
        if (lb && lastNumbered && !labels.has(lb[1])) labels.set(lb[1], lastNumbered);
        marker(node.c[1]); return;
      }
    }
    if ('c' in node) pass1(node.c, inFigure);
  }
  pass1(doc.blocks, false);

  // table images: put the caption above the image, like a real table
  const fixTableImages = (blocks) => {
    for (let k = 0; k < blocks.length; k++) {
      const b = blocks[k];
      if (b && b.tableImage) {
        const [attr, caption, inner] = b.c;
        blocks.splice(k, 1,
          { t: 'Div', c: [[attr[0], [], [['custom-style', 'Table Caption']]], caption[1] && caption[1].length ? caption[1] : []] },
          { t: 'Div', c: [['', [], [['custom-style', 'Figure']]], inner] });
        k++;
      } else if (b && typeof b === 'object' && b.c && Array.isArray(b.c)) {
        for (const x of b.c) if (Array.isArray(x) && x.length && x[0] && x[0].t) fixTableImages(x);
      }
    }
  };
  fixTableImages(doc.blocks);

  // text written inside a figure after the picture (an "Alt text: ..." line, notes) made Pandoc lay the picture and the
  // text side by side in a table. Move such paragraphs below the figure (style "Figure Note"); an "Alt text:" paragraph
  // also becomes the picture's own Word alt text.
  const hasImage = (x) => JSON.stringify(x).includes('"t":"Image"');
  const plainText = (inl) => { let s = ''; const walk = (a) => { for (const n of a) { if (!n || typeof n !== 'object') continue;
    if (n.t === 'Str') s += n.c; else if (n.t === 'Space' || n.t === 'SoftBreak' || n.t === 'LineBreak') s += ' ';
    else if (n.t === 'Math') s += n.c[1].replace(/\\times/g, '\u00d7').replace(/[{}\\$]/g, '').replace(/^\s*-/, '\u2212');
    else if (Array.isArray(n.c)) walk(n.c.filter((y) => Array.isArray(y) && (y.length === 0 || (y[0] && y[0].t))).flat()); } };
    walk(inl); return s.replace(/\s+/g, ' ').trim(); };
  const setAlt = (x, alt) => { if (!x || typeof x !== 'object') return;
    if (x.t === 'Image') { if (!x.c[1].length) x.c[1] = [{ t: 'Str', c: alt }]; return; }
    if (Array.isArray(x)) x.forEach((y) => setAlt(y, alt)); else if (x.c) setAlt(x.c, alt); };
  let altMoved = 0;
  const liftFigureText = (blocks) => {
    for (let k = 0; k < blocks.length; k++) {
      const b = blocks[k];
      if (!b || typeof b !== 'object') continue;
      if (b.t === 'Figure' && !b.tableImage) {
        const inner = b.c[2];
        if (!hasImage(inner)) continue;
        const text = inner.filter((x) => (x.t === 'Para' || x.t === 'Plain' || x.t === 'Div') && !hasImage(x) && plainText(x.t === 'Div' ? [] : x.c) !== '');
        if (!text.length) continue;
        b.c[2] = inner.filter((x) => !text.includes(x));
        for (const t of text) {
          const s = plainText(t.c), m = s.match(/^(alt(ernative)?[ -]?text|image description)\s*:\s*/i);
          if (m) setAlt(b.c[2], s.slice(m[0].length));
        }
        blocks.splice(k + 1, 0, ...text.map((t) => ({ t: 'Div', c: [['', [], [['custom-style', 'Figure Note']]], [{ t: 'Para', c: t.c }]] })));
        altMoved += text.length; k += text.length;
      } else if (b.c && Array.isArray(b.c)) {
        for (const x of b.c) if (Array.isArray(x) && x.length && x[0] && x[0].t) liftFigureText(x);
      }
    }
  };
  liftFigureText(doc.blocks);
  if (altMoved) log.push(`figures: ${altMoved} text paragraph(s) moved below their figure`);

  const KIND = { section: ['Section', 'Section', 'section'], chapter: ['Chapter', 'Chapter', 'chapter'], appendix: ['Appendix', 'Appendix', 'appendix'], figure: ['Figure', 'Fig.', 'figure'], table: ['Table', 'Table', 'table'], eq: ['Equation', 'Eq.', 'equation'] };
  let unresolved = 0;
  function refText(cmd, keys) {
    const parts = keys.split(',').map((k) => k.trim()).filter(Boolean).map((k) => {
      const l = labels.get(k);
      if (!l) { unresolved++; return { txt: '??', kind: null }; }
      return { txt: l.kind === 'eq' && cmd !== 'ref' ? `(${l.num})` : l.num, kind: l.kind };
    });
    const nums = parts.map((p) => p.txt);
    const joined = nums.length > 1 ? nums.slice(0, -1).join(', ') + ' and ' + nums[nums.length - 1] : nums[0] || '??';
    if (/^(autoref|cref|Cref|vref|Vref)$/.test(cmd) && parts[0] && parts[0].kind) {
      const k = KIND[parts[0].kind];
      let word = cmd === 'cref' || cmd === 'vref' ? (parts[0].kind === 'eq' ? 'eq.' : k[2]) : k[0];
      if (nums.length > 1) word += word.endsWith('.') ? '' : 's';
      return word + '\u00a0' + joined;
    }
    if (cmd === 'pageref') return '';
    return joined;
  }
  const REF = /^\\(ref|eqref|autoref|cref|Cref|vref|Vref|pageref|nameref)\*?\{([^}]*)\}$/;
  function pass2(node) {
    if (Array.isArray(node)) {
      for (let k = 0; k < node.length; k++) {
        const x = node[k];
        if (x && x.t === 'RawInline' && (x.c[0] === 'latex' || x.c[0] === 'tex')) {
          const m = x.c[1].trim().match(REF);
          if (m) node[k] = S(refText(m[1], m[2]));
          else if (!/^\\(label|nonumber|notag|centering|noindent|vspace|hspace|newpage|clearpage|smallskip|medskip|bigskip|small|footnotesize|normalsize|large|Large)\b/.test(x.c[1].trim())) { rawDropped++; droppedRaw.push(x.c[1]); }
        } else if (x && x.t === 'Link' && x.c[0][2].some((kv) => kv[0] === 'reference-type')) {
          const kv = Object.fromEntries(x.c[0][2]);
          node[k] = S(refText(kv['reference-type'], kv.reference || ''));
        } else if (!(x && x.t === 'Cite')) pass2(x); // citations are handled by citeproc
      }
      return;
    }
    if (node && typeof node === 'object') for (const v of Object.values(node)) if (typeof v === 'object') pass2(v);
  }
  pass2(doc.blocks); pass2(doc.meta);
  // drop leftovers with no Word equivalent (e.g. a lone \centering). Inside a figure they would otherwise
  // become an extra empty column next to the image.
  const isRaw = (x) => x && (x.t === 'RawInline' || x.t === 'RawBlock') && (x.c[0] === 'latex' || x.c[0] === 'tex');
  const emptyBlock = (b) => isRaw(b) || ((b.t === 'Plain' || b.t === 'Para') && b.c.every((x) => isRaw(x) || x.t === 'Space' || x.t === 'SoftBreak'));
  (function clean(node) {
    if (Array.isArray(node)) {
      for (let k = node.length - 1; k >= 0; k--) {
        const x = node[k];
        if (x && typeof x === 'object' && typeof x.t === 'string' && /^(Plain|Para|RawBlock)$/.test(x.t) && emptyBlock(x) && node.length > 1) node.splice(k, 1);
        else clean(x);
      }
    } else if (node && typeof node === 'object') for (const v of Object.values(node)) if (typeof v === 'object') clean(v);
  })(doc.blocks);
  if (unresolved) notes.push(`${unresolved} cross-reference(s) point to labels that don't exist (shown as ??).`);
  if (process.env.FOLIO_DOCX_DEBUG && droppedRaw.length) fs.writeFileSync(path.join(cacheAbs, 'dropped-raw.txt'), droppedRaw.join('\n----\n'), 'utf8');
  {
    // tell the user when what was left out holds real text (not only spacing, fonts, colours or icons)
    const words = (raw) => raw.replace(/\\(text)?colou?r\s*(\[[^\]]*\])?\s*\{[^{}]*\}/g, ' ').replace(/\\[a-zA-Z@]+\*?/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ').replace(/[^A-Za-z\u00C0-\u024F]+/g, ' ').split(' ').filter((w) => w.length >= 3);
    const TEXTY = /^\\(multicolumn|multirow|makecell|shortstack|parbox|framebox|fbox|colorbox|fcolorbox|tcbox|marginpar|todo|text[a-z]+)\b/;
    const lost = new Map();
    for (const raw of droppedRaw) {
      const t = raw.trim(), env = t.match(/^\\begin\{([^}]+)\}/);
      const n = words(t).length;
      if (env ? n >= 4 : (TEXTY.test(t) && n >= 1) || n >= 8) {
        const name = env ? `\\begin{${env[1]}}` : (t.match(/^\\[a-zA-Z@]+\*?/) || [t.slice(0, 30)])[0];
        lost.set(name, (lost.get(name) || 0) + 1);
      }
    }
    if (lost.size) notes.push('Some parts could not be converted and are missing from the Word file: ' +
      [...lost].map(([k, v]) => k + (v > 1 ? ` (${v}x)` : '')).join(', ') + '. Check these places in Word.');
  }
  if (rawDropped) log.push(`${rawDropped} LaTeX command(s)/block(s) without a Word equivalent were left out.`);

  // 6. Pandoc: JSON -> docx (citations, styles)
  const args = ['-f', 'json', '-t', 'docx', '-o', o.outName, '--resource-path=.', '--citeproc'];
  if (o.refDoc) args.push('--reference-doc=' + o.refDoc);
  if (/\\(bibliography|printbibliography)\b/.test(body) && !/\\begin\{thebibliography\}/.test(body)) args.push('-M', 'reference-section-title=' + (hasChapters ? 'Bibliography' : 'References'));
  const bst = (body.match(/\\bibliographystyle\{([^}]+)\}/) || preamble.match(/\\usepackage\[[^\]]*style=([a-z-]+)/) || [])[1] || '';
  const natNumbers = /\\usepackage\s*\[[^\]]*\b(numbers|super)\b[^\]]*\]\s*\{natbib\}/.test(preamble);
  const csl = /^(plain|unsrt|abbrv|ieeetr|IEEEtran|siam|acm|alpha|numeric|numeric-comp|ieee|phys|nature|vancouver)$/i.test(bst) || (natNumbers && /^(unsrtnat|plainnat|abbrvnat)$/i.test(bst)) ? 'ieee.csl'
    : /^(apalike|apa|apacite|apa6|authoryear-apa)$/i.test(bst) ? 'apa.csl' : null;
  // The user's choice (Compile menu → Word citations) overrides what the bibliography style implies.
  const cslChoice = o.citeStyle === 'numbered' ? 'ieee.csl' : o.citeStyle === 'authoryear' ? (csl === 'apa.csl' ? 'apa.csl' : null) : csl;
  if (cslChoice && fs.existsSync(path.join(ASSETS, 'csl', cslChoice))) args.push('--csl=' + path.join(ASSETS, 'csl', cslChoice));
  let r2 = await o.run(o.pandoc, args, { cwd: dir, input: JSON.stringify(doc), timeout: 180000 });
  // A .bib entry Pandoc cannot read (e.g. "@Misc{," without a key, which Biber/BibTeX just skip) made the whole Word export
  // fail. Use a copy of that .bib without the broken entry (in the cache folder; the user's file is untouched) and retry.
  {
    const metaText = (m) => !m ? [] : m.t === 'MetaList' ? m.c.flatMap(metaText)
      : m.t === 'MetaInlines' || m.t === 'MetaString' ? [m.t === 'MetaString' ? m.c : m.c.map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : '')).join('')] : [];
    let bibs = metaText(doc.meta && doc.meta.bibliography);
    const copies = new Map(); // original bib (as written) -> its text, with skipped entries removed
    for (let tries = 0; r2.code !== 0 && tries < 25; tries++) {
      const m = r2.out.match(/Error reading bibliography file '([^']+)':\s*\(line (\d+), column \d+\)/);
      if (!m || !bibs.length) break;
      const bad = m[1], line = Number(m[2]);
      const orig = bibs.find((b) => b === bad || path.basename(b) === path.basename(bad)) ||
        [...copies.keys()].find((b) => path.basename(bad).startsWith('bib-') && bad.endsWith(path.basename(b)));
      if (!orig) break;
      let text = copies.has(orig) ? copies.get(orig) : await fsp.readFile(path.resolve(dir, orig), 'utf8').catch(() => null);
      if (text == null) break;
      const lines = text.split('\n');
      let a = Math.min(line - 1, lines.length - 1);
      while (a > 0 && !/^\s*@/.test(lines[a])) a--;
      let b = Math.min(line, lines.length);
      while (b < lines.length && !/^\s*@/.test(lines[b])) b++;
      const entry = lines.splice(a, b - a).join('\n');
      text = lines.join('\n'); copies.set(orig, text);
      const title = (entry.match(/\btitle\s*=\s*[{"]+([^}"\n]+)/i) || [])[1];
      const head = (entry.match(/^\s*(@\w+\s*\{[^,\n]*)/) || ['', entry.slice(0, 40)])[1].trim();
      notes.push(`A reference entry Word's converter cannot read was skipped in ${path.basename(orig)}: ${head}${title ? ` (title "${title.trim()}")` : ''}` +
        `${/^@\w+\s*\{\s*$/.test(head) ? ', which has no citation key' : ''}. Fix it in the .bib file to include it.`);
      const files = [];
      for (const bib of bibs) {
        if (!copies.has(bib)) { files.push(bib); continue; }
        const rel = path.join(CACHE, 'bib-' + path.basename(bib)).replace(/\\/g, '/');
        await fsp.writeFile(path.join(dir, rel), copies.get(bib), 'utf8');
        files.push(rel);
      }
      const retry = args.filter((x) => !x.startsWith('--bibliography='));
      retry.splice(retry.indexOf('--citeproc') + 1, 0, ...files.map((f) => '--bibliography=' + f));
      r2 = await o.run(o.pandoc, retry, { cwd: dir, input: JSON.stringify(doc), timeout: 180000 });
      if (r2.code === 0) { args.length = 0; args.push(...retry); }
    }
  }
  if (r2.code === 0) {
    // the PDF's page layout, unless the project brings its own reference.docx (then its styles decide)
    const ownRef = o.refDoc && path.resolve(o.refDoc).toLowerCase() !== path.join(ASSETS, 'reference.docx').toLowerCase();
    let layout = null;
    if (!ownRef) { try { layout = pageLayout(preamble, body.slice(0, 3000)); } catch (e) { log.push('page layout: not read (' + e.message + ')'); } }
    try { await touchUpDocx(path.join(dir, o.outName), log, layout); } catch (e) { log.push('page layout / wide tables: left as Pandoc wrote them (' + e.message + ')'); }
  }
  return {
    ok: r2.code === 0, notes, args,
    log: [...log, pandocWarnings.trim(), `pandoc ${args.join(' ')}`, r2.out.trim() || '(no messages)'].filter(Boolean).join('\n'),
    error: r2.code !== 0 ? r2.out : null,
  };
}

module.exports = { buildDocx, pageLayout };
