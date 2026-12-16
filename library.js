// Folio: "project library". Everything in the project folder (papers, Word files, data, figures) is catalogued so the
// assistant (Claude / Codex) knows what is there and can read it:
//   .latexstudio/library/INDEX.md          one line per file: path, pages, opening words
//   .latexstudio/library/text/<path>.txt   plain-text copy of every PDF / Word / PowerPoint / OpenDocument file (with "--- page N ---" marks)
//   .latexstudio/library/manifest.json     cache (a file is only converted again when it changes)
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');

const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '_minted', 'renv', 'packrat', 'venv', '.venv']);
const PDF = new Set(['.pdf']);
const OFFICE = new Set(['.docx', '.doc', '.odt', '.rtf', '.epub', '.pptx']);   // converted with Pandoc (.doc cannot be, it is listed only)
const PANDOC_OK = new Set(['.docx', '.odt', '.rtf', '.epub', '.pptx']);
const TEXTY = new Set(['.txt', '.md', '.markdown', '.rmd', '.qmd', '.tex', '.bib', '.json', '.yml', '.yaml', '.r', '.py', '.do', '.html']);
const TABLE = new Set(['.csv', '.tsv']);
const BINDATA = new Set(['.xlsx', '.xls', '.dta', '.sav', '.rds', '.rdata', '.rda', '.parquet', '.sas7bdat', '.mat']);
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.tif', '.tiff']);
const MAX_FILES = 5000, MAX_DEPTH = 8, MAX_BYTES = 150 * 1024 * 1024;

module.exports = function makeLibrary({ which, findPandoc, run }) {
  const lib = (root) => path.join(root, '.latexstudio', 'library');
  const P = (f) => (f.extra ? f.abs : f.rel);   // the path shown to the assistant
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  // Files of the project folder (rel = path inside it) and of the extra reference folders next to it
  // (rel = "@FolderName/path inside it", abs = the real location, so the assistant can open the original).
  const keyOf = (s) => s.toLowerCase();
  async function walk(root, extras) {
    const out = [];
    const rootKey = keyOf(path.resolve(root));
    async function go(base, label, rel, depth) {
      if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
      let ents; try { ents = await fsp.readdir(path.join(base, rel), { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (e.name.startsWith('.') || e.name.endsWith('(busy)')) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name) || /_files$/.test(e.name)) continue;
          if (label && keyOf(path.resolve(base, r)) === rootKey) continue;   // an extra folder that contains the project: skip the project itself
          await go(base, label, r, depth + 1);
        } else if (e.isFile() && out.length < MAX_FILES) {
          try { const st = await fsp.stat(path.join(base, r)); out.push({ rel: label ? `@${label}/${r}` : r, abs: path.join(base, r), extra: !!label, size: st.size, m: Math.round(st.mtimeMs) }); } catch {}
        }
      }
    }
    await go(root, '', '', 0);
    const used = new Set();
    for (const d of extras || []) {
      let label = path.basename(d) || 'folder', n = 2;
      while (used.has(label.toLowerCase())) label = path.basename(d) + '-' + n++;
      used.add(label.toLowerCase());
      await go(d, label, '', 0);
    }
    return out;
  }

  // run `fn` over items, `n` at a time
  async function pool(items, n, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } }));
  }

  let tools = null;
  async function findTools() {
    if (tools) return tools;
    const pt = (await which('pdftotext')) || null;
    tools = { pdftotext: pt, pandoc: await findPandoc().catch(() => null) };
    return tools;
  }

  async function pdfToText(root, f, t) {
    const out = path.join(lib(root), 'text', f.rel + '.txt');
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const tmp = path.join(os.tmpdir(), `folio-lib-${process.pid}-${Math.random().toString(36).slice(2)}`);
    try {
      // convert via ASCII temp names, because the tool can mishandle accented characters in Windows paths
      await fsp.copyFile(f.abs, tmp + '.pdf');
      const r = await run(t.pdftotext, ['-enc', 'UTF-8', tmp + '.pdf', tmp + '.txt'], { timeout: 120000 });
      let txt = ''; try { txt = await fsp.readFile(tmp + '.txt', 'utf8'); } catch {}
      if (!txt && r.code !== 0) return { err: 'could not read this PDF (' + norm(r.out).slice(0, 80) + ')' };
      const pages = (txt.match(/\f/g) || []).length;
      let n = 1;   // pdftotext ends every page with a form feed
      const body = txt.replace(/\f\s*$/, '').replace(/\f/g, () => `\n\n--- page ${++n} ---\n\n`).replace(/\n{4,}/g, '\n\n\n');
      const clean = '--- page 1 ---\n\n' + body.replace(/-\n(?=[a-z])/g, '');           // join words hyphenated at line ends
      await fsp.writeFile(out, `# Source: ${P(f)}\n\n` + clean, 'utf8');
      return { pages, chars: clean.replace(/\s/g, '').length, text: clean };
    } finally { fsp.unlink(tmp + '.pdf').catch(() => {}); fsp.unlink(tmp + '.txt').catch(() => {}); }
  }
  async function officeToText(root, f, t) {
    const out = path.join(lib(root), 'text', f.rel + '.txt');
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const r = await run(t.pandoc, [f.abs, '-t', 'plain', '--wrap=none', '-o', out], { timeout: 120000 });
    if (r.code !== 0) return { err: 'could not convert this file (' + norm(r.out).slice(0, 80) + ')' };
    const txt = await fsp.readFile(out, 'utf8');
    await fsp.writeFile(out, `# Source: ${P(f)}\n\n` + txt, 'utf8');
    return { chars: txt.replace(/\s/g, '').length, text: txt };
  }

  const inflight = new Map(); // root + extra folders -> { promise, listeners }
  function ensure(root, onProgress, extras = []) {
    const key = root + "|" + extras.join("|");
    let cur = inflight.get(key);
    if (cur) { if (onProgress) cur.listeners.add(onProgress); return cur.promise; }
    cur = { listeners: new Set(onProgress ? [onProgress] : []) };
    cur.promise = build(root, extras, (m) => cur.listeners.forEach((l) => { try { l(m); } catch {} }))
      .finally(() => inflight.delete(key));
    inflight.set(key, cur);
    return cur.promise;
  }

  async function build(root, extras, progress) {
    const files = await walk(root, extras);
    const t = await findTools();
    let man = {}; try { man = JSON.parse(await fsp.readFile(path.join(lib(root), 'manifest.json'), 'utf8')); } catch {}
    const stems = new Set(files.filter((f) => /\.(tex|qmd|rmd)$/i.test(f.rel)).map((f) => f.rel.replace(/\.[^.]+$/, '').toLowerCase()));
    const kind = (f) => {
      const ext = path.extname(f.rel).toLowerCase(), stem = f.rel.replace(/\.[^.]+$/, '').toLowerCase();
      if ((PDF.has(ext) || ext === '.docx' || ext === '.html') && stems.has(stem)) return 'output';   // the document's own compiled result
      if (PDF.has(ext)) return 'pdf';
      if (OFFICE.has(ext)) return 'office';
      if (TABLE.has(ext)) return 'table';
      if (BINDATA.has(ext)) return 'bindata';
      if (IMAGE.has(ext)) return 'image';
      if (TEXTY.has(ext)) return 'text';
      return null;
    };
    const items = files.map((f) => ({ ...f, kind: kind(f) })).filter((f) => f.kind && f.kind !== 'output');
    const todo = items.filter((f) => (f.kind === 'pdf' || f.kind === 'office' || f.kind === 'table' || f.kind === 'text') && !(man[f.rel] && man[f.rel].m === f.m && man[f.rel].s === f.size));
    let done = 0;
    const heavy = todo.filter((f) => f.kind === 'pdf' || f.kind === 'office');
    if (heavy.length > 2) progress(`Reading ${heavy.length} new or changed files in the folder…`);
    await pool(todo, 4, async (f) => {
      const e = { m: f.m, s: f.size };
      try {
        if (f.size > MAX_BYTES) e.err = 'too large to convert';
        else if (f.kind === 'pdf') {
          if (!t.pdftotext) e.err = 'pdftotext (MiKTeX) not found';
          else { const r = await pdfToText(root, f, t); Object.assign(e, r.err ? { err: r.err } : { pages: r.pages, chars: r.chars, open: norm(r.text.replace(/--- page \d+ ---/g, ' ')).slice(0, 300) }); }
        } else if (f.kind === 'office') {
          if (!PANDOC_OK.has(path.extname(f.rel).toLowerCase())) e.err = 'old Word format (.doc): save it as .docx to let the assistant read it';
          else if (!t.pandoc) e.err = 'Pandoc not found';
          else { const r = await officeToText(root, f, t); Object.assign(e, r.err ? { err: r.err } : { chars: r.chars, open: norm(r.text).slice(0, 300) }); }
        } else if (f.kind === 'table') {
          const fd = await fsp.open(f.abs, 'r'); const buf = Buffer.alloc(Math.min(f.size, 4096)); await fd.read(buf, 0, buf.length, 0); await fd.close();
          e.open = norm(buf.toString('utf8').split(/\r?\n/)[0]).slice(0, 300);
          if (f.size < 20 * 1024 * 1024) e.rows = (await fsp.readFile(f.abs, 'utf8')).split('\n').length - 1;
        } else if (f.kind === 'text') {
          const fd = await fsp.open(f.abs, 'r'); const buf = Buffer.alloc(Math.min(f.size, 600)); await fd.read(buf, 0, buf.length, 0); await fd.close();
          e.open = norm(buf.toString('utf8')).slice(0, 200);
        }
      } catch (err) { e.err = String(err.message || err).slice(0, 100); }
      man[f.rel] = e;
      if (heavy.length > 2 && (f.kind === 'pdf' || f.kind === 'office') && ++done % 10 === 0) progress(`Reading files in the folder… ${done}/${heavy.length}`);
    });
    // forget files that are gone
    const here = new Set(items.map((f) => f.rel));
    for (const k of Object.keys(man)) if (!here.has(k)) { delete man[k]; fsp.unlink(path.join(lib(root), 'text', k + '.txt')).catch(() => {}); }

    // ---- INDEX.md
    const by = (k) => items.filter((f) => f.kind === k).sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
    const pdfs = by('pdf'), offs = by('office'), tabs = by('table'), bins = by('bindata'), imgs = by('image'), txts = by('text');
    const L = ['# Folder catalogue (made by Folio)', '', `Project folder: ${root}`, ...(extras.length ? ["Extra reference folders (outside the project): " + extras.join("; ")] : []), `Updated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '',
      'Plain-text copies of PDF and Word files are in `.latexstudio/library/text/<same path>.txt` (PDF text has "--- page N ---" marks).', ''];
    const docLine = (f) => {
      const e = man[f.rel] || {};
      const txt = e.err ? null : `.latexstudio/library/text/${f.rel}.txt`;
      return `- \`${P(f)}\`${e.pages ? ` · ${e.pages} p.` : ''}${e.chars != null ? ` · ~${Math.round(e.chars / 5.5).toLocaleString('en')} words` : ''}` +
        (e.err ? ` · NOT READABLE: ${e.err}` : e.chars != null && e.chars < 200 * Math.max(1, e.pages || 1) && f.kind === 'pdf' ? ' · almost no text (scanned images?): look at it with the Read tool' : '') +
        (e.open && !e.err ? `\n  opening: ${e.open}` : '') + (txt && !e.err ? `\n  text: \`${txt}\`` : '');
    };
    if (pdfs.length) L.push(`## PDF files (${pdfs.length}) — papers, reports, books`, '', ...pdfs.map(docLine), '');
    if (offs.length) L.push(`## Word / OpenDocument / PowerPoint files (${offs.length})`, '', ...offs.map(docLine), '');
    if (tabs.length) L.push(`## Data tables (${tabs.length}) — CSV / TSV`, '', ...tabs.map((f) => { const e = man[f.rel] || {}; return `- \`${P(f)}\` · ${(f.size / 1024).toFixed(0)} KB${e.rows ? ` · ${e.rows.toLocaleString('en')} rows` : ''}${e.open ? `\n  header: ${e.open}` : ''}`; }), '');
    if (bins.length) L.push(`## Other data files (${bins.length}) — Excel, Stata, R, SPSS…`, 'These are not plain text. Read them with Rscript (e.g. readxl, haven, readRDS) when needed.', '', ...bins.map((f) => `- \`${P(f)}\` · ${(f.size / 1024).toFixed(0)} KB`), '');
    if (imgs.length) {
      L.push(`## Images, charts and graphs (${imgs.length})`, 'Open any of them with the Read tool to look at it.', '');
      if (imgs.length <= 300) L.push(...imgs.map((f) => `- \`${P(f)}\``));
      else { const d = {}; for (const f of imgs) { const k = P(f).includes('/') ? P(f).slice(0, P(f).lastIndexOf('/')) : '.'; d[k] = (d[k] || 0) + 1; } L.push(...Object.entries(d).map(([k, n]) => `- folder \`${k}\`: ${n} images`)); }
      L.push('');
    }
    if (txts.length) L.push(`## Text and source files (${txts.length})`, '', ...txts.map((f) => `- \`${P(f)}\`${(man[f.rel] || {}).open ? ' · ' + man[f.rel].open.slice(0, 100) : ''}`), '');
    await fsp.mkdir(lib(root), { recursive: true });
    await fsp.writeFile(path.join(lib(root), 'manifest.json'), JSON.stringify(man), 'utf8');
    await fsp.writeFile(path.join(lib(root), 'INDEX.md'), L.join('\n'), 'utf8');
    const readable = [...pdfs, ...offs].filter((f) => man[f.rel] && !man[f.rel].err).length;
    return { papers: pdfs.length + offs.length, readable, tables: tabs.length + bins.length, images: imgs.length, total: items.length };
  }

  // what the assistant is told about the folder
  function promptFor(s, extras = []) {
    if (!s || !(s.papers || s.tables || s.images)) return '';
    const bits = [s.papers && `${s.papers} PDF/Word documents`, s.tables && `${s.tables} data files`, s.images && `${s.images} images`].filter(Boolean).join(', ');
    return [
      extras.length
        ? `The user's working library is the project folder plus these extra reference folders next to it: ${extras.join('; ')}. Together they hold ${bits}. The writing (LaTeX/Markdown files you edit and the compile) is in the project folder only. The extra folders are READ-ONLY sources: use them for facts, numbers, figures and citations, but never create, edit, move or delete anything there unless the user explicitly asks. Their files appear in the catalogue with full paths.`
        : `The project folder also contains reference material: ${bits}. Treat the whole folder as the user's working library, not only the open document.`,
      'Folio keeps a catalogue at `.latexstudio/library/INDEX.md` (path, pages, opening words of every file) and a plain-text copy of every PDF/Word file in `.latexstudio/library/text/<same path>.txt` (PDF text has "--- page N ---" marks).',
      'Whenever the user mentions their papers, literature, sources, results, data, tables or graphs, or asks for a literature review, summary or comparison: (1) read INDEX.md first; (2) search the text copies with Grep, giving `.latexstudio/library/text` as the path explicitly (hidden folder); (3) read the relevant text files with Read (use offset/limit for long ones);',
      'for a literature review or any request about "all" papers, really go through every relevant paper in batches (at least abstract, introduction, method, results and conclusion) and do not sample or guess; (4) look at images and charts with Read (for a figure inside a PDF, read that PDF page); open CSV/TSV files directly (start with the header and a few rows), and use Rscript for Excel/Stata/R files or large data.',
      'Always say which file (and page) a statement comes from. Never invent a finding, number or reference you have not read; if a file could not be read (scanned or unsupported), say so. Do not edit anything under `.latexstudio/`. Cite papers in the document only with keys that exist in the .bib file or that the user asks you to add.',
    ].join('\n');
  }
  return { ensure, promptFor };
};
