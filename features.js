// Folio: project history (snapshots), search across files, and the bibliography library (Zotero).
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const http = require('http');

// text files worth keeping in history and searching
const TEXT_EXT = new Set(['.tex', '.bib', '.qmd', '.rmd', '.md', '.markdown', '.r', '.yml', '.yaml', '.sty', '.cls', '.bst', '.csl',
  '.txt', '.csv', '.json', '.lua', '.py', '.do', '.ltx', '.dtx', '.html', '.css', '.tsv']);
const isText = (rel) => TEXT_EXT.has(path.extname(rel).toLowerCase());

module.exports = function makeFeatures({ inside, projectFiles, settings, saveSettings }) {
  // ------------------------------------------------------------ history (snapshots)
  // Stored in <project>/.latexstudio/history: objects/<sha1> holds file contents (each version stored once) and
  // index.json lists snapshots: { id, time, label, files: { "main.tex": "<sha1>", ... } }.
  const MAX_SNAPSHOTS = 300, MAX_FILE = 2 * 1024 * 1024;
  const hdir = (root) => path.join(root, '.latexstudio', 'history');
  async function readIndex(root) {
    try { return JSON.parse(await fsp.readFile(path.join(hdir(root), 'index.json'), 'utf8')); } catch { return []; }
  }
  async function writeIndex(root, list) {
    const f = path.join(hdir(root), 'index.json');
    await fsp.writeFile(f + '.tmp', JSON.stringify(list), 'utf8');
    await fsp.rename(f + '.tmp', f);
  }
  const locks = new Map(); // one snapshot at a time per project
  const shaCache = new Map(); // root -> Map(rel -> { size, mtime, sha })
  async function snapshot(root, label) {
    const prev = locks.get(root) || Promise.resolve();
    const next = prev.then(() => doSnapshot(root, label)).catch(() => null);
    locks.set(root, next);
    return next;
  }
  async function doSnapshot(root, label) {
    if (!root || !fs.existsSync(root)) return null;
    const files = {};
    await fsp.mkdir(path.join(hdir(root), 'objects'), { recursive: true });
    // files whose size and modified time are unchanged since the last snapshot are not read or hashed again
    let cache = shaCache.get(root); if (!cache) shaCache.set(root, cache = new Map());
    for (const rel of (await projectFiles(root)).filter(isText)) {
      if (rel.startsWith('attachments/')) continue;
      let st;
      try { st = await fsp.stat(path.join(root, rel)); } catch { continue; }
      if (st.size > MAX_FILE) continue;
      const hit = cache.get(rel);
      if (hit && hit.size === st.size && hit.mtime === st.mtimeMs && fs.existsSync(path.join(hdir(root), 'objects', hit.sha))) { files[rel] = hit.sha; continue; }
      let buf;
      try { buf = await fsp.readFile(path.join(root, rel)); } catch { continue; }
      const sha = crypto.createHash('sha1').update(buf).digest('hex');
      const obj = path.join(hdir(root), 'objects', sha);
      if (!fs.existsSync(obj)) await fsp.writeFile(obj, buf);
      files[rel] = sha;
      cache.set(rel, { size: st.size, mtime: st.mtimeMs, sha });
    }
    const list = await readIndex(root);
    const last = list[list.length - 1];
    if (last && JSON.stringify(last.files) === JSON.stringify(files)) return null; // nothing changed
    const snap = { id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), time: Date.now(), label: String(label || 'Snapshot').slice(0, 120), files };
    list.push(snap);
    if (list.length > MAX_SNAPSHOTS) {
      list.splice(0, list.length - MAX_SNAPSHOTS);
      // remove contents no snapshot needs any more
      const used = new Set(list.flatMap((s) => Object.values(s.files)));
      for (const o of await fsp.readdir(path.join(hdir(root), 'objects'))) if (!used.has(o)) fsp.unlink(path.join(hdir(root), 'objects', o)).catch(() => {});
    }
    await writeIndex(root, list);
    return snap;
  }
  async function historyList(root) {
    const list = await readIndex(root);
    // describe each snapshot by what changed since the one before it
    return list.map((s, i) => {
      const before = i ? list[i - 1].files : {};
      const changed = [], added = [], removed = [];
      for (const [f, sha] of Object.entries(s.files)) { if (!(f in before)) added.push(f); else if (before[f] !== sha) changed.push(f); }
      for (const f of Object.keys(before)) if (!(f in s.files)) removed.push(f);
      return { id: s.id, time: s.time, label: s.label, files: Object.keys(s.files).length, changed, added, removed, first: i === 0 };
    }).reverse();
  }
  async function historyFiles(root, id) {
    const s = (await readIndex(root)).find((x) => x.id === id);
    return s ? Object.keys(s.files).sort() : [];
  }
  async function historyFile(root, id, rel) {
    const s = (await readIndex(root)).find((x) => x.id === id);
    if (!s || !s.files[rel]) throw new Error('This file is not in that snapshot.');
    return (await fsp.readFile(path.join(hdir(root), 'objects', s.files[rel]))).toString('utf8');
  }
  async function historyRestore(root, id, rel) {
    const s = (await readIndex(root)).find((x) => x.id === id);
    if (!s) throw new Error('Snapshot not found.');
    await snapshot(root, 'Before restoring a snapshot'); // so the restore itself can be undone
    const files = rel ? [rel] : Object.keys(s.files);
    for (const f of files) {
      if (!s.files[f]) continue;
      const abs = inside(root, f);
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.copyFile(path.join(hdir(root), 'objects', s.files[f]), abs);
    }
    await snapshot(root, rel ? `Restored ${rel}` : `Restored snapshot from ${new Date(s.time).toLocaleString()}`);
    return { restored: files };
  }

  // ------------------------------------------------------------ search across project files
  async function search(root, q, { regex = false, caseSensitive = false, wholeWord = false } = {}) {
    if (!q) return { results: [], files: 0 };
    let re;
    try {
      let src = regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wholeWord) src = `\\b${src}\\b`;
      re = new RegExp(src, caseSensitive ? 'g' : 'gi');
    } catch (e) { throw new Error('Invalid regular expression: ' + e.message); }
    const results = []; let files = 0;
    for (const rel of (await projectFiles(root)).filter(isText)) {
      let txt;
      try { const st = await fsp.stat(path.join(root, rel)); if (st.size > 5e6) continue; txt = await fsp.readFile(path.join(root, rel), 'utf8'); } catch { continue; }
      const lines = txt.split(/\r?\n/); let hit = false;
      for (let i = 0; i < lines.length && results.length < 1000; i++) {
        re.lastIndex = 0; const m = re.exec(lines[i]);
        if (m) { hit = true; results.push({ file: rel, line: i + 1, col: m.index + 1, len: m[0].length || 1, text: lines[i].slice(0, 300) }); }
      }
      if (hit) files++;
    }
    return { results, files, truncated: results.length >= 1000 };
  }

  // Replace in all files: only document files are changed (data and code files are counted but left alone).
  // A History snapshot is taken before and after, so the change can be undone from History.
  const REPL_EXT = new Set(['.tex', '.bib', '.qmd', '.rmd', '.md', '.markdown', '.sty', '.cls', '.txt', '.yml', '.yaml']);
  async function replaceAll(root, q, repl, { regex = false, caseSensitive = false, wholeWord = false, dry = false } = {}) {
    if (!root || !fs.existsSync(root)) throw new Error('Open a project first.');
    if (!q) throw new Error('Type what to search for first.');
    let re;
    try {
      let src = regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wholeWord) src = `\\b${src}\\b`;
      re = new RegExp(src, caseSensitive ? 'g' : 'gi');
    } catch (e) { throw new Error('Invalid regular expression: ' + e.message); }
    const files = [], changes = new Map(); let count = 0, skipped = 0;
    for (const rel of (await projectFiles(root)).filter(isText)) {
      if (rel.startsWith('attachments/')) continue;
      let txt;
      try { const st = await fsp.stat(path.join(root, rel)); if (st.size > 5e6) continue; txt = await fsp.readFile(path.join(root, rel), 'utf8'); } catch { continue; }
      const hits = txt.match(re);
      if (!hits) continue;
      if (!REPL_EXT.has(path.extname(rel).toLowerCase())) { skipped += hits.length; continue; }
      count += hits.length; files.push(rel);
      if (!dry) changes.set(rel, txt.replace(re, regex ? repl : () => repl));
    }
    if (!dry && files.length) {
      await snapshot(root, `Before replacing “${q}”`);
      for (const [rel, txt] of changes) await fsp.writeFile(inside(root, rel), txt, 'utf8');
      await snapshot(root, `Replaced “${q}” with “${repl}”`);
    }
    return { count, files, skipped };
  }

  // ------------------------------------------------------------ bibliography library (a .bib file and/or Zotero)
  // BibTeX parsing: entries as { key, type, title, author, year, raw }
  function parseBib(text) {
    const out = [];
    const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g; let m;
    while ((m = re.exec(text))) {
      if (/^(comment|string|preamble)$/i.test(m[1])) continue;
      // find the matching closing brace of the entry
      let d = 0, j = text.indexOf('{', m.index);
      for (; j < text.length; j++) { const c = text[j]; if (c === '{') d++; else if (c === '}' && --d === 0) break; }
      const raw = text.slice(m.index, j + 1), body = raw;
      const field = (name) => { const f = body.match(new RegExp(`\\b${name}\\s*=\\s*[{"]([\\s\\S]*?)[}"]\\s*,?\\s*\\n`, 'i')); return f ? f[1].replace(/[{}]/g, '').replace(/\s+/g, ' ').trim() : ''; };
      out.push({ key: m[2], type: m[1].toLowerCase(), title: field('title'), author: field('author'), year: field('year') || (field('date').match(/\d{4}/) || [''])[0], raw });
      re.lastIndex = j + 1;
    }
    return out;
  }
  let libCache = { file: null, mtime: 0, entries: [] };
  async function libraryEntries() {
    const f = settings.bibLibrary;
    if (!f || !fs.existsSync(f)) return [];
    const mtime = fs.statSync(f).mtimeMs;
    if (libCache.file !== f || libCache.mtime !== mtime) libCache = { file: f, mtime, entries: parseBib(await fsp.readFile(f, 'utf8')) };
    return libCache.entries;
  }
  // Zotero 7+ local API (Zotero → Settings → Advanced → "Allow other applications on this computer to communicate with Zotero")
  function zoteroGet(pathAndQuery) {
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: 23119, path: pathAndQuery, timeout: 4000, headers: { 'Zotero-Allowed-Request': 'true' } }, (res) => {
        let d = ''; res.setEncoding('utf8'); res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: d }));
      });
      req.on('error', () => resolve(null)); req.on('timeout', () => { req.destroy(); resolve(null); });
    });
  }
  async function zoteroStatus() {
    const r = await zoteroGet('/api/users/0/items?limit=1&format=keys');
    if (!r) return 'not-running';
    return r.status === 200 ? 'ok' : r.status === 403 ? 'api-off' : 'error';
  }
  async function zoteroSearch(q) {
    const r = await zoteroGet(`/api/users/0/items/top?q=${encodeURIComponent(q)}&qmode=titleCreatorYear&limit=30&format=bibtex`);
    if (!r || r.status !== 200) return null;
    return parseBib(r.body).map((e) => ({ ...e, source: 'zotero' }));
  }
  async function bibSearch(q) {
    const lib = (await libraryEntries()).map((e) => ({ ...e, source: 'library' }));
    const ql = String(q || '').toLowerCase().trim();
    const words = ql.split(/\s+/).filter(Boolean);
    let hits = lib.filter((e) => words.every((w) => (e.key + ' ' + e.title + ' ' + e.author + ' ' + e.year).toLowerCase().includes(w))).slice(0, 60);
    let zotero = null;
    if (ql.length >= 2) zotero = await zoteroSearch(q);
    if (zotero) for (const z of zotero) if (!hits.some((h) => h.key === z.key)) hits.push(z);
    return { entries: hits.map(({ raw, ...e }) => e), library: settings.bibLibrary || null, zotero: zotero ? 'ok' : await zoteroStatus() };
  }
  // the project's .bib file: the one the main file names, else references.bib
  async function projectBib(root, main) {
    let src = '';
    try { src = await fsp.readFile(inside(root, main || ''), 'utf8'); } catch {}
    const m = src.match(/\\(?:bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^},]+)/) || src.match(/^bibliography:\s*["']?([^\s"'\]]+)/m) || src.match(/^bibliography:\s*\[\s*["']?([^,"'\]]+)/m);
    let rel = m ? m[1].trim() : 'references.bib';
    if (!/\.bib$/i.test(rel)) rel += '.bib';
    const dir = path.posix.dirname((main || '').replace(/\\/g, '/'));
    return dir && dir !== '.' ? dir + '/' + rel : rel;
  }
  // copy an entry from the library/Zotero into the project's .bib (so the document compiles anywhere)
  async function bibAdd(root, main, key) {
    const target = await projectBib(root, main);
    const abs = inside(root, target);
    let cur = '';
    try { cur = await fsp.readFile(abs, 'utf8'); } catch {}
    if (new RegExp(`@\\w+\\s*\\{\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*,`).test(cur)) return { target, added: false };
    let entry = (await libraryEntries()).find((e) => e.key === key);
    if (!entry) { const z = await zoteroSearch(key); entry = z && z.find((e) => e.key === key); }
    if (!entry) throw new Error(`"${key}" was not found in your library.`);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, cur + (cur && !cur.endsWith('\n') ? '\n' : '') + (cur ? '\n' : '') + entry.raw.trim() + '\n', 'utf8');
    return { target, added: true };
  }
  // look for a Zotero/Better BibTeX export the user may already have
  function findLibraryCandidates(extraDirs) {
    const home = require('os').homedir();
    const dirs = [path.join(home, 'Zotero'), path.join(home, 'Documents'), path.join(home, 'OneDrive', 'Documents'), path.join(home, 'Desktop'), ...extraDirs];
    const out = [];
    for (const d of dirs) {
      try { for (const f of fs.readdirSync(d)) if (/\.bib$/i.test(f)) out.push(path.join(d, f)); } catch {}
    }
    return [...new Set(out)].slice(0, 20);
  }

  return { snapshot, historyList, historyFiles, historyFile, historyRestore, search, replaceAll, bibSearch, bibAdd, projectBib, zoteroStatus, findLibraryCandidates, parseBib, libraryEntries };
};
