// Folio (formerly LaTeX Studio) — local backend.
// Serves the UI, reads/writes project files, compiles with the TeX engines on
// this machine, and runs the Claude Code CLI (headless) inside the project folder.
'use strict';
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { buildDocx } = require('./docx');
const { isDoc, renderDoc, findTools, DOC_TEMPLATES } = require('./docs');
const makeFeatures = require('./features');
// HTML previews are served from /view/<key>/... with a per-project random key (never the API token), sandboxed
const viewKeys = new Map(); // key -> root
function viewKey(root) {
  for (const [k, r] of viewKeys) if (r === root) return k;
  const k = crypto.randomBytes(16).toString('hex'); viewKeys.set(k, root); return k;
}

const PORT = Number(process.env.LATEX_STUDIO_PORT || 47321);
const APP_DIR = __dirname;
const DATA_DIR = path.join(process.env.APPDATA || APP_DIR, 'LatexClaudeStudio');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const TOKEN = crypto.randomBytes(24).toString('hex');
// About Folio (shown in the app's About dialog and on the start page). Bump the version here with every release.
const APP_INFO = { name: 'Folio', version: '1.2.2', developer: 'Dr. Tariq Masood', affiliation: 'Aligarh Muslim University, Aligarh', year: 2026 };
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------------------------------------------------------------- settings
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { return {}; }
}
function saveSettings(s) { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2)); }
let settings = Object.assign({ recent: [], projects: {}, model: '', engine: 'pdflatex' }, loadSettings());

// ---------------------------------------------------------------- helpers
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.pdf': 'application/pdf',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
  '.map': 'application/json',
};
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
  req.on('error', reject);
});
// Only allow access inside the open project folder.
function inside(root, p) {
  const abs = path.resolve(root, p);
  const rel = path.relative(path.resolve(root), abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Path outside project: ' + p);
  return abs;
}
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let out = '';
    const so = [], se = [];
    let child;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true, env: opts.env || process.env });
    } catch (e) { return resolve({ code: -1, out: String(e) }); }
    const timer = setTimeout(() => { out += '\n[Timed out — process killed]\n'; killTree(child.pid); }, opts.timeout || 180000);
    child.stdout.on('data', (d) => { out += d; so.push(d); });
    child.stderr.on('data', (d) => { out += d; se.push(d); });
    child.stdin.on('error', () => {});
    child.stdin.end(opts.input != null ? Buffer.from(opts.input, 'utf8') : undefined);
    const done = (code, extra = '') => { clearTimeout(timer); resolve({ code, out: out + extra, stdout: Buffer.concat(so).toString('utf8'), stderr: Buffer.concat(se).toString('utf8') }); };
    child.on('error', (e) => done(-1, String(e)));
    child.on('close', (code) => done(code));
  });
}
function killTree(pid) {
  if (!pid) return;
  try { execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch {}
}
function which(cmd) {
  return new Promise((resolve) => execFile('where', [cmd], { windowsHide: true }, (err, out) => resolve(err ? null : out.split(/\r?\n/)[0].trim())));
}

// ---------------------------------------------------------------- project files
const HIDDEN_EXT = new Set(['.aux', '.log', '.out', '.toc', '.lof', '.lot', '.fls', '.fdb_latexmk', '.synctex', '.gz', '.bbl', '.blg', '.bcf', '.nav', '.snm', '.vrb', '.xdv', '.idx', '.ind', '.ilg', '.run', '.xml', '.dvi', '.lol', '.glo', '.gls', '.glg', '.ist', '.acn', '.acr', '.alg', '.thm', '.loa']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.claude', '__pycache__', '.vscode', '_minted']);
async function listTree(root, rel = '', depth = 0) {
  if (depth > 6) return [];
  let entries;
  try { entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.latexmkrc') continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      // Quarto / R Markdown support folders (main_files next to main.qmd / main.html) are just clutter in the tree
      if (/_files$/.test(e.name) && entries.some((f) => f.isFile() && new RegExp('^' + e.name.slice(0, -6).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.(qmd|rmd|md|html)$', 'i').test(f.name))) continue;
      out.push({ name: e.name, path: r, dir: true, children: await listTree(root, r, depth + 1) });
    } else {
      const ext = path.extname(e.name).toLowerCase();
      if (HIDDEN_EXT.has(ext) || e.name.endsWith('.synctex.gz') || e.name.endsWith('(busy)')) continue;
      out.push({ name: e.name, path: r, dir: false });
    }
  }
  out.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return out;
}
function rememberProject(root, extra = {}) {
  settings.recent = [root, ...settings.recent.filter((r) => r.toLowerCase() !== root.toLowerCase())].slice(0, 500);
  const p = settings.projects[root] = Object.assign(settings.projects[root] || {}, extra);
  if (!p.created) { try { p.created = Math.round(fs.statSync(root).birthtimeMs) || Date.now(); } catch { p.created = Date.now(); } }
  p.opened = Date.now();
  if (settings.hiddenProjects) settings.hiddenProjects = settings.hiddenProjects.filter((h) => h.toLowerCase() !== root.toLowerCase());
  saveSettings(settings);
}
// Sibling folders of the project that look like reference material (not other projects, not system folders)
async function suggestExtraDirs(root) {
  try {
    const parent = path.dirname(root);
    if (path.parse(parent).root.toLowerCase() === parent.toLowerCase()) return [];
    const sh = Object.values(await shellFolders()).map((x) => path.resolve(x).toLowerCase());
    const bad = new Set([...sh, require('os').homedir().toLowerCase(), path.resolve(await projectsDir()).toLowerCase()]);
    if (bad.has(parent.toLowerCase())) return [];
    const recent = settings.recent.map((r) => path.resolve(r).toLowerCase());
    const out = [];
    for (const e of await fsp.readdir(parent, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const d = path.join(parent, e.name);
      if (d.toLowerCase() === root.toLowerCase() || recent.includes(d.toLowerCase())) continue;
      let top = []; try { top = await fsp.readdir(d); } catch { continue; }
      if (!top.length || top.some((f) => /\.(tex|qmd|rmd)$/i.test(f))) continue;   // empty, or a document project of its own
      out.push(d);
    }
    return out.slice(0, 12);
  } catch { return []; }
}
// Only folders Folio lists as projects may be renamed or deleted from the start page
async function isKnownProject(dir) {
  const d = path.resolve(dir).toLowerCase();
  if (settings.recent.some((r) => path.resolve(r).toLowerCase() === d)) return true;
  try { return path.dirname(d) === path.resolve(await projectsDir()).toLowerCase(); } catch { return false; }
}
// Windows' real Desktop/Documents/Downloads folders (they may be redirected to OneDrive)
let shellMemo = null;   // { at, value }: the registry answer barely changes, so reuse it for a minute
function shellFolders() {
  if (shellMemo && Date.now() - shellMemo.at < 60000) return Promise.resolve(shellMemo.value);
  return new Promise((resolve) => execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'],
    { windowsHide: true }, (err, out) => {
      const m = {};
      if (!err) for (const line of out.split(/\r?\n/)) {
        const x = line.match(/^\s+(\S+)\s+REG_(?:EXPAND_)?SZ\s+(.+)$/);
        if (x) m[x[1]] = x[2].trim().replace(/%([^%]+)%/g, (_, v) => process.env[v] || '');
      }
      if (!err) shellMemo = { at: Date.now(), value: m };
      resolve(m);
    }));
}
// The projects folder inside `parent`: "Folio Projects", or the older "LaTeX Studio Projects" if that already exists
// (the app was called LaTeX Studio before 1.6), so existing projects stay where they are.
function projectsFolderIn(parent) {
  const old = path.join(parent, 'LaTeX Studio Projects');
  return fs.existsSync(old) ? old : path.join(parent, 'Folio Projects');
}
// Where "New project" puts projects: Documents\Folio Projects unless the user chose another folder.
async function projectsDir() {
  if (settings.projectsDir) return settings.projectsDir;
  const sh = await shellFolders();
  return projectsFolderIn(sh.Personal || path.join(require('os').homedir(), 'Documents'));
}
// Google Drive for desktop: where "My Drive" is, and whether the app is installed / running.
async function googleDrive({ quick = false } = {}) {
  const home = require('os').homedir();
  const out = { installed: null, running: false, myDrive: null };
  const base = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Drive File Stream');
  try {
    const vers = fs.readdirSync(base).filter((d) => /^\d+(\.\d+)+$/.test(d)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const v of vers.reverse()) { const exe = path.join(base, v, 'GoogleDriveFS.exe'); if (fs.existsSync(exe)) { out.installed = exe; break; } }
  } catch {}
  if (!quick) out.running = await new Promise((resolve) => execFile('tasklist', ['/FI', 'IMAGENAME eq GoogleDriveFS.exe', '/NH'], { windowsHide: true }, (e, o) => resolve(!e && /GoogleDriveFS/i.test(o))));
  const cands = [];
  for (let c = 68; c <= 90; c++) cands.push(String.fromCharCode(c) + ':\\My Drive');
  cands.push(path.join(home, 'My Drive'), path.join(home, 'Google Drive', 'My Drive'), path.join(home, 'Google Drive'));
  for (const c of cands) { try { if (fs.statSync(c).isDirectory()) { out.myDrive = c; break; } } catch {} }
  return out;
}
const inFolder = (p, dir) => !!(p && dir) && (p.toLowerCase() + '\\').startsWith(dir.toLowerCase().replace(/\\?$/, '\\'));
async function copyProject(src, destParent) {
  const name = path.basename(src);
  let dest = path.join(destParent, name);
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(destParent, `${name} (${i})`);
  const skip = (n) => HIDDEN_EXT.has(path.extname(n).toLowerCase()) || n.endsWith('.synctex.gz') || n.endsWith('(busy)') || n === '.latexstudio' || n === 'node_modules' || n === '.git';
  async function cp(a, b) {
    await fsp.mkdir(b, { recursive: true });
    for (const e of await fsp.readdir(a, { withFileTypes: true })) {
      if (skip(e.name)) continue;
      if (e.isDirectory()) await cp(path.join(a, e.name), path.join(b, e.name));
      else if (e.isFile()) await fsp.copyFile(path.join(a, e.name), path.join(b, e.name));
    }
  }
  await cp(src, dest);
  return dest;
}
// ---------------------------------------------------------------- attachments (files the user gives to Claude)
const MAX_UPLOAD = 100 * 1024 * 1024;
const safeName = (n) => path.basename(String(n || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file';
function uniquePath(dir, name) {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${stem} (${i})${ext}`);
  return p;
}
// Saves the request body to <project>/attachments/<name>. Word/OpenDocument/RTF files also get a Markdown copy
// (attachments/.text/<name>.md) so Claude can read them; Claude reads images and PDFs directly.
async function saveUpload(req, root, name, sub = 'attachments') {
  if (!root || !fs.existsSync(root)) throw new Error('Open a project first.');
  const dir = inside(root, sub === 'figures' ? 'figures' : 'attachments');
  await fsp.mkdir(dir, { recursive: true });
  const dest = uniquePath(dir, safeName(name));
  const chunks = []; let size = 0;
  await new Promise((resolve, reject) => {
    req.on('data', (c) => { size += c.length; if (size > MAX_UPLOAD) { reject(new Error('File is larger than 100 MB.')); req.destroy(); } else chunks.push(c); });
    req.on('end', resolve); req.on('error', reject);
  });
  await fsp.writeFile(dest, Buffer.concat(chunks));
  const rel = path.relative(root, dest).replace(/\\/g, '/');
  let text = null;
  if (/\.(docx|odt|rtf|epub)$/i.test(dest)) {
    const pandoc = await findPandoc();
    if (pandoc) {
      const tdir = path.join(dir, '.text'); await fsp.mkdir(tdir, { recursive: true });
      const out = path.join(tdir, path.basename(dest) + '.md');
      const r = await run(pandoc, [dest, '-t', 'gfm', '-o', out, '--wrap=none'], { timeout: 120000 });
      if (r.code === 0) text = path.relative(root, out).replace(/\\/g, '/');
    }
  }
  return { rel, name: path.basename(dest), size, text };
}

// ---------------------------------------------------------------- downloads / exports
async function downloadsDir() {
  const sh = await shellFolders();
  return sh['{374DE290-123F-4565-9164-39C4925E467B}'] || path.join(require('os').homedir(), 'Downloads');
}
// files of a project worth sharing: sources, figures, data and outputs, but no LaTeX temp files or app caches
async function projectFiles(root) {
  const out = [];
  async function walk(rel) {
    let ents; try { ents = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !['.latexstudio', '.quarto', '.Rproj.user'].includes(e.name)) await walk(r); }
      else if (e.isFile() && !HIDDEN_EXT.has(path.extname(e.name).toLowerCase()) && !e.name.endsWith('.synctex.gz') && !e.name.endsWith('(busy)')) out.push(r);
    }
  }
  await walk('');
  return out;
}
async function zipProject(root, destDir) {
  const files = await projectFiles(root);
  const dest = uniquePath(destDir, path.basename(root) + '.zip');
  const list = path.join(require('os').tmpdir(), `folio-zip-${Date.now()}.txt`);
  await fsp.writeFile(list, files.join('\n'), 'utf8');
  // paths are passed through environment variables, so no quoting problems
  const ps = 'Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem; ' +
    '$z = [IO.Compression.ZipFile]::Open($env:FOLIO_DEST, "Create"); ' +
    'foreach ($r in [IO.File]::ReadAllLines($env:FOLIO_LIST)) { if ($r) { [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, (Join-Path $env:FOLIO_SRC $r), $r) } }; $z.Dispose()';
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 600000,
    env: Object.assign({}, process.env, { FOLIO_SRC: root, FOLIO_DEST: dest, FOLIO_LIST: list }) });
  fsp.unlink(list).catch(() => {});
  if (r.code !== 0 || !fs.existsSync(dest)) throw new Error('Could not create the zip file: ' + r.out.trim().split(/\r?\n/).pop());
  return { path: dest, files: files.length };
}
async function projectInfo(root) {
  const proj = settings.projects[root] || {};
  const main = await guessMain(root);
  let modified = 0, pdf = null, pdfMtime = 0, created = proj.created || 0;
  try { const st = await fsp.stat(root); modified = st.mtimeMs; if (!created) created = st.birthtimeMs; } catch { return null; }
  if (main) {
    try { modified = Math.max(modified, (await fsp.stat(path.join(root, main))).mtimeMs); } catch {}
    const pr = main.replace(/\.(tex|qmd|rmd|md|markdown)$/i, '.pdf');
    try { pdfMtime = (await fsp.stat(path.join(root, pr))).mtimeMs; pdf = pr; } catch {}
  }
  return { path: root, name: path.basename(root), main, pdf, pdfMtime, modified: Math.max(modified, pdfMtime), created, opened: proj.opened || 0 };
}
const latexEscape = (s) => s.replace(/[\\{}&%$#_^~]/g, (c) => ({ '\\': '\\textbackslash{}', '^': '\\^{}', '~': '\\~{}' }[c] || '\\' + c));
async function guessMain(root) {
  const p = settings.projects[root];
  if (p && p.main && fs.existsSync(path.join(root, p.main))) return p.main;
  let files = [];
  try { files = (await fsp.readdir(root)).filter((f) => f.toLowerCase().endsWith('.tex')); } catch {}
  const pref = ['main.tex', 'thesis.tex', 'paper.tex', 'report.tex', 'document.tex'];
  const withClass = [];
  for (const f of files) {
    try { if (/^[^%\n]*\\documentclass/m.test(await fsp.readFile(path.join(root, f), 'utf8'))) withClass.push(f); } catch {}
  }
  const tex = withClass.find((f) => pref.includes(f.toLowerCase())) || withClass[0] || files[0];
  if (tex) return tex;
  // no LaTeX: a Quarto / R Markdown / Markdown document
  let docs = [];
  try { docs = (await fsp.readdir(root)).filter((f) => isDoc(f) && !/^(readme|license|changelog)\./i.test(f)); } catch {}
  const rank = (f) => (/^(index|main)\./i.test(f) ? 0 : 1) * 10 + ({ '.qmd': 0, '.rmd': 1, '.md': 2, '.markdown': 2 }[path.extname(f).toLowerCase()] ?? 3);
  return docs.sort((a, b) => rank(a) - rank(b))[0] || null;
}

const TEMPLATE = String.raw`\documentclass[11pt]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{graphicx}
\usepackage[margin=1in]{geometry}
\usepackage{hyperref}

\title{Untitled Document}
\author{Your Name}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
Start writing here. Ask Claude for help in the panel on the right.

\end{document}
`;
// Templates for "New project" (TITLE is replaced by the project name)
const TEMPLATES = {
  blank: String.raw`\documentclass{article}
\usepackage[utf8]{inputenc}

\title{TITLE}
\author{}
\date{\today}

\begin{document}
\maketitle

\end{document}
`,
  article: TEMPLATE.replace('Untitled Document', 'TITLE'),
  paper: String.raw`\documentclass[12pt]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage[margin=1in]{geometry}
\usepackage{setspace}\onehalfspacing
\usepackage{natbib}
\usepackage[colorlinks=true,allcolors=blue]{hyperref}

\title{TITLE}
\author{Your Name\thanks{Affiliation. Email: you@example.com}}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
Write your abstract here.
\end{abstract}

\noindent\textbf{Keywords:} keyword one; keyword two\\
\textbf{JEL codes:} C00

\section{Introduction}
Start writing here \citep{example2024}.

\section{Data and Methodology}

\section{Results}

\section{Conclusion}

\bibliographystyle{apalike}
\bibliography{references}

\end{document}
`,
  beamer: String.raw`\documentclass{beamer}
\usetheme{Madrid}
\usepackage[utf8]{inputenc}

\title{TITLE}
\author{Your Name}
\institute{Your Institution}
\date{\today}

\begin{document}

\begin{frame}
  \titlepage
\end{frame}

\begin{frame}{Outline}
  \tableofcontents
\end{frame}

\section{Introduction}
\begin{frame}{Introduction}
  \begin{itemize}
    \item First point
    \item Second point
  \end{itemize}
\end{frame}

\end{document}
`,
};
// Journal & academic templates
Object.assign(TEMPLATES, {
  elsevier: String.raw`\documentclass[preprint,12pt,authoryear]{elsarticle}
% Elsevier journals (e.g. Journal of Development Economics, World Development, Energy Economics).
% Change "preprint" to "review" for double spacing, or to "5p,times" for the final two-column look.
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{hyperref}

\journal{Journal Name}

\begin{document}
\begin{frontmatter}

\title{TITLE}

\author[a]{First Author\corref{cor1}}
\ead{first.author@university.edu}
\author[b]{Second Author}
\cortext[cor1]{Corresponding author.}
\affiliation[a]{organization={Department of Economics, University},
  city={City}, country={Country}}
\affiliation[b]{organization={Institute},
  city={City}, country={Country}}

\begin{abstract}
Write your abstract here (usually at most 250 words).
\end{abstract}

\begin{highlights}
\item First research highlight (at most 85 characters)
\item Second research highlight
\end{highlights}

\begin{keyword}
keyword one \sep keyword two \sep keyword three
\JEL F13 \sep F14
\end{keyword}

\end{frontmatter}

\section{Introduction}
Start writing here \citep{example2024}.

\section{Data}

\section{Empirical strategy}

\section{Results}

\section{Conclusion}

\section*{Declaration of competing interest}
The authors declare no competing interests.

\bibliographystyle{elsarticle-harv}
\bibliography{references}

\end{document}
`,
  econwp: String.raw`\documentclass[12pt]{article}
% Economics working paper / AER-style manuscript: title page, abstract, JEL codes, 1.5 spacing. Put Stata/R output in tables/ and figures/ (\input{tables/...}).
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{amsmath,amssymb,amsthm}
\usepackage{graphicx}
\usepackage{booktabs,threeparttable}
\usepackage[margin=1in]{geometry}
\usepackage{setspace}\onehalfspacing
\usepackage{natbib}
\usepackage[colorlinks=true,allcolors=blue]{hyperref}
\usepackage[capitalise,nameinlink]{cleveref}

\newtheorem{proposition}{Proposition}
\newtheorem{lemma}{Lemma}

\title{TITLE\thanks{We thank \dots\ for helpful comments. All errors are our own.}}
\author{First Author\thanks{Department of Economics, University. Email: first@uni.edu}
  \and Second Author\thanks{Institute. Email: second@inst.org}}
\date{\today}

\begin{document}
\begin{titlepage}
\maketitle
\begin{abstract}
\noindent Write your abstract here (about 100--150 words).

\medskip
\noindent\textbf{Keywords:} keyword one; keyword two\\
\textbf{JEL Codes:} F13, F14
\end{abstract}
\end{titlepage}

\section{Introduction}
Start writing here \citep{example2024}. Our main result is in \cref{tab:main}.

\section{Related literature}

\section{Data}

\section{Empirical strategy}
\begin{equation}\label{eq:main}
  y_{it} = \alpha_i + \gamma_t + \beta x_{it} + \varepsilon_{it}
\end{equation}

\section{Results}
\begin{table}[htbp]
  \centering
  \begin{threeparttable}
  \caption{Main results}\label{tab:main}
  \begin{tabular}{lcc}
    \toprule
     & (1) & (2) \\
    \midrule
    $x_{it}$ & 0.12 & 0.10 \\
             & (0.03) & (0.04) \\
    \midrule
    Fixed effects & Yes & Yes \\
    Observations & 1{,}200 & 1{,}200 \\
    \bottomrule
  \end{tabular}
  \begin{tablenotes}\footnotesize
  \item \textit{Notes:} Robust standard errors in parentheses.
  \end{tablenotes}
  \end{threeparttable}
\end{table}

\section{Conclusion}

\bibliographystyle{aer}
\bibliography{references}

\appendix
\section{Additional results}

\end{document}
`,
  thesis: String.raw`\documentclass[12pt,a4paper,oneside]{report}
% Thesis / dissertation: front matter, chapters, appendices.
\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage[margin=1in,left=1.25in]{geometry}
\usepackage{setspace}\onehalfspacing
\usepackage{natbib}
\usepackage[hidelinks]{hyperref}

\begin{document}

\begin{titlepage}
  \centering
  \vspace*{2cm}
  {\LARGE\bfseries TITLE\par}
  \vspace{1.5cm}
  {\large A thesis submitted for the degree of\\ Doctor of Philosophy\par}
  \vspace{1.5cm}
  {\large Your Name\par}
  \vfill
  {\large Department of Economics\\ University\\ \the\year\par}
\end{titlepage}

\pagenumbering{roman}
\chapter*{Declaration}
I declare that this thesis is my own work.

\chapter*{Acknowledgements}
Thanks to \dots

\chapter*{Abstract}
Write your abstract here.

\tableofcontents
\listoffigures
\listoftables

\cleardoublepage
\pagenumbering{arabic}

\chapter{Introduction}
Start writing here \citep{example2024}.

\chapter{Literature review}

\chapter{Data and methodology}

\chapter{Results}

\chapter{Conclusion}

\appendix
\chapter{Additional tables}

\bibliographystyle{apalike}
\bibliography{references}

\end{document}
`,
  referee: String.raw`\documentclass[11pt]{article}
% Response to referees: reviewer comments in boxes, your replies below them.
\usepackage[margin=1in]{geometry}
\usepackage{xcolor}
\usepackage[most]{tcolorbox}
\usepackage{enumitem}
\usepackage[colorlinks=true,allcolors=blue]{hyperref}

\newtcolorbox{refcomment}{colback=gray!8, colframe=gray!40, boxrule=0.4pt, arc=2pt, left=6pt, right=6pt, fontupper=\itshape}
\newcounter{point}
\newcommand{\point}[1]{\refstepcounter{point}\par\medskip\noindent\textbf{Comment \thepoint.}\begin{refcomment}#1\end{refcomment}}
\newcommand{\reply}{\noindent\textbf{Response:} }

\title{Response to the Referees\\[4pt] \large TITLE}
\author{}
\date{\today}

\begin{document}
\maketitle

\noindent Dear Editor,

\smallskip
\noindent We thank you and the referees for the careful reading of our manuscript and the constructive comments.
Below we reply to each comment; changes in the manuscript are summarised after each reply.

\section*{Referee 1}
\setcounter{point}{0}

\point{The paper should discuss the robustness of the main result to alternative specifications.}
\reply We agree. We now report \dots\ (Section 5.2, Table 4).

\point{Second comment of the referee.}
\reply Our response.

\section*{Referee 2}
\setcounter{point}{0}

\point{First comment.}
\reply Our response.

\end{document}
`,
  letter: String.raw`\documentclass[11pt]{letter}
% Cover letter for a journal submission.
\usepackage[margin=1in]{geometry}
\usepackage[hidelinks]{hyperref}

\signature{Your Name\\ Department of Economics, University\\ \href{mailto:you@uni.edu}{you@uni.edu}}
\address{Department of Economics\\ University\\ City, Country}

\begin{document}
\begin{letter}{The Editor\\ Journal Name}

\opening{Dear Editor,}

Please find attached our manuscript, \textquotedblleft TITLE\textquotedblright, which we submit for consideration for publication in \emph{Journal Name}.

[One paragraph on the question and why it matters. One paragraph on the main contribution and findings.
One sentence on fit with the journal.]

The manuscript is original, has not been published, and is not under consideration elsewhere. All authors have
approved the submission and we declare no conflicts of interest.

\closing{Yours sincerely,}

\end{letter}
\end{document}
`,
});
const PAPER_BIB = `@article{example2024,
  author  = {Author, A. and Writer, B.},
  title   = {An Example Article},
  journal = {Journal of Examples},
  year    = {2024},
  volume  = {1},
  pages   = {1--10}
}
`;

// ---------------------------------------------------------------- compile
const ENGINES = ['pdflatex', 'xelatex', 'lualatex'];
function magicComments(src) {
  const m = {};
  const prog = src.match(/^\s*%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(\w+)/im);
  if (prog) m.program = prog[1].toLowerCase();
  const root = src.match(/^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im);
  if (root) m.root = root[1];
  return m;
}
function parseLog(log, mainRel) {
  const items = [];
  const lines = log.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    let m = L.match(/^(.*?\.(?:tex|sty|cls|bib|ltx|dtx|cfg|def)):(\d+): (.*)$/);
    if (m) {
      let msg = m[3];
      // package errors continue on "(fontspec)   ..." lines; long messages wrap at 79 chars
      for (let j = i + 1, prevLen = L.length; j < lines.length && lines[j].trim() && (/^\(\S+\)\s/.test(lines[j]) || (prevLen >= 79 && !/^l\.\d+|^See the|^Type/.test(lines[j]))); j++) {
        prevLen = lines[j].length; msg += ' ' + lines[j].replace(/^\(\S+\)\s*/, '').trim();
      }
      msg = msg.replace(/\s+/g, ' ').trim();
      // the next lines usually show the offending context ("l.12 ...")
      const ctx = [];
      for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) { if (/^l\.\d+/.test(lines[j])) { ctx.push(lines[j], lines[j + 1] || ''); break; } }
      let file = m[1].replace(/^\.\//, '').replace(/\\/g, '/');
      items.push({ type: 'error', file, line: Number(m[2]), message: msg, context: ctx.join('\n').trim() });
      continue;
    }
    if (/^! /.test(L) && !items.some((x) => x.message === L.slice(2))) {
      const lm = lines.slice(i, i + 8).join('\n').match(/l\.(\d+)/);
      items.push({ type: 'error', file: mainRel, line: lm ? Number(lm[1]) : null, message: L.slice(2) });
      continue;
    }
    m = L.match(/^(?:LaTeX|Package (\S+)|Class (\S+)) Warning: (.*)$/);
    if (m) {
      let msg = m[3];
      // continuation: "(pkg)  ..." lines, or TeX's hard wrap at 79 chars
      let j = i + 1, prevLen = L.length;
      while (j < lines.length && lines[j].trim() && (/^\(\S+\)\s/.test(lines[j]) || prevLen >= 79)) {
        prevLen = lines[j].length; msg += ' ' + lines[j].replace(/^\(\S+\)\s*/, '').trim(); j++;
      }
      const lm = msg.match(/on input line (\d+)/);
      items.push({ type: 'warning', file: mainRel, line: lm ? Number(lm[1]) : null, message: (m[1] || m[2] ? `[${m[1] || m[2]}] ` : '') + msg.trim() });
      continue;
    }
    if (/^(Overfull|Underfull) \\[hv]box/.test(L)) {
      const lm = L.match(/at lines? (\d+)/);
      items.push({ type: 'badbox', file: mainRel, line: lm ? Number(lm[1]) : null, message: L.trim() });
    }
  }
  // de-duplicate, and fold near-identical warnings (e.g. hundreds of microtype "Unknown slot" lines) into one with a count
  const seen = new Map(); const out = [];
  for (const x of items) {
    const k = x.type !== 'warning' ? x.type + x.file + x.line + x.message
      : x.type + x.message.replace(/`[^']*'|"[^"]*"|\d+/g, '#');
    const prev = seen.get(k);
    if (prev) { if (x.type === 'warning') prev.count = (prev.count || 1) + 1; continue; }
    seen.set(k, x); out.push(x);
  }
  for (const x of out) if (x.count > 1) x.message += ` (×${x.count} similar)`;
  return out;
}
const running = new Map(); // root -> compile in progress

// format: 'pdf' | 'docx' | 'both' | 'html' (html: Markdown/Quarto/R Markdown only)
async function compile(root, mainRel, engineReq, format = 'pdf') {
  const t0 = Date.now();
  if (isDoc(mainRel)) {
    const mainAbs = inside(root, mainRel);
    const ref = ['reference.docx', 'template.docx'].find((f) => fs.existsSync(path.join(path.dirname(mainAbs), f)));
    const bundledRef = path.join(APP_DIR, 'assets', 'reference.docx');
    const res = await renderDoc({ root, mainRel, mainAbs, format, run, which, pandoc: await findPandoc(), engine: engineReq,
      refDoc: ref ? path.join(path.dirname(mainAbs), ref) : (fs.existsSync(bundledRef) ? bundledRef : null) });
    res.format = format; res.seconds = ((Date.now() - t0) / 1000).toFixed(1);
    if (res.html) res.htmlUrl = `/view/${viewKey(root)}/${res.html.split('/').map(encodeURIComponent).join('/')}`;
    return res;
  }
  if (format === 'html') format = 'pdf';
  let res = { ok: true, engine: null, steps: [], items: [], log: '', console: '', pdf: null, pdfMtime: 0 };
  if (format !== 'docx') res = await compilePdf(root, mainRel, engineReq);
  if (format === 'docx' || format === 'both') {
    const d = await compileDocx(root, mainRel, res.engine || engineReq);
    res.steps = [...(res.steps || []), 'pandoc → Word'];
    res.items = [...(res.items || []), ...d.items];
    res.docx = d.docx; res.docxMtime = d.docxMtime;
    res.ok = res.ok && d.ok;
    res.log = (res.log ? res.log + '\n\n' : '') + '===== pandoc (Word .docx) =====\n' + d.log;
    res.engine = res.engine || 'pandoc';
  }
  res.format = format;
  res.seconds = ((Date.now() - t0) / 1000).toFixed(1);
  return res;
}

// ---------------------------------------------------------------- Word (.docx) via pandoc
let pandocCache;
async function findPandoc() {
  if (pandocCache !== undefined) return pandocCache;
  const pf = process.env.ProgramFiles || 'C:\\Program Files', la = process.env.LOCALAPPDATA || '';
  const cands = [
    await which('pandoc'),
    path.join(la, 'Pandoc', 'pandoc.exe'),
    path.join(pf, 'Pandoc', 'pandoc.exe'),
    // copies bundled with RStudio / Quarto (used by R Markdown)
    path.join(pf, 'RStudio', 'resources', 'app', 'bin', 'quarto', 'bin', 'tools', 'x86_64', 'pandoc.exe'),
    path.join(pf, 'RStudio', 'resources', 'app', 'bin', 'quarto', 'bin', 'tools', 'pandoc.exe'),
    path.join(pf, 'RStudio', 'bin', 'quarto', 'bin', 'tools', 'pandoc.exe'),
    path.join(pf, 'RStudio', 'bin', 'pandoc', 'pandoc.exe'),
    path.join(pf, 'Quarto', 'bin', 'tools', 'x86_64', 'pandoc.exe'),
    path.join(pf, 'Quarto', 'bin', 'tools', 'pandoc.exe'),
    path.join(la, 'Programs', 'Quarto', 'bin', 'tools', 'x86_64', 'pandoc.exe'),
  ];
  return (pandocCache = cands.find((c) => c && fs.existsSync(c)) || null);
}
async function compileDocx(root, mainRel, engine) {
  const mainAbs = inside(root, mainRel);
  const dir = path.dirname(mainAbs);
  const base = path.basename(mainAbs, path.extname(mainAbs));
  const out = base + '.docx';
  const pandoc = await findPandoc();
  if (!pandoc) {
    const msg = 'Pandoc was not found. Install it from https://pandoc.org/installing.html (or install RStudio/Quarto, which include it).';
    return { ok: false, items: [{ type: 'error', file: mainRel, line: null, message: msg }], log: msg };
  }
  // a reference.docx in the project folder controls the Word styles (fonts, headings, margins); otherwise the bundled one
  const ref = ['reference.docx', 'template.docx'].find((f) => fs.existsSync(path.join(dir, f)));
  const bundledRef = path.join(APP_DIR, 'assets', 'reference.docx');
  const refDoc = ref || (fs.existsSync(bundledRef) ? bundledRef : null);
  let r;
  try {
    r = await buildDocx({ root, mainAbs, pandoc, engine, run, which, refDoc, outName: out, citeStyle: settings.wordCitations || 'auto' });
  } catch (e) { r = { ok: false, notes: [], log: String(e && e.stack || e), error: String(e && e.message || e) }; }
  const items = [];
  for (const n of r.notes || []) items.push({ type: 'warning', file: mainRel, line: null, message: '[Word] ' + n });
  for (const line of (r.log || '').split(/\r?\n/)) {
    const m = line.match(/^\[WARNING\]\s*(.*)$/);
    if (m) items.push({ type: 'warning', file: mainRel, line: null, message: '[pandoc] ' + m[1] });
  }
  if (!r.ok) {
    const locked = /permission denied|resource busy|locked|being used|withBinaryFile/i.test(r.error || '');
    items.unshift({ type: 'error', file: mainRel, line: null, message: locked
      ? `${out} is open in Word (or another program). Close it and compile again.`
      : 'Word export failed: ' + ((r.error || '').trim().split(/\r?\n/).slice(-3).join(' ') || 'unknown error') });
  }
  let docxMtime = 0;
  try { docxMtime = fs.statSync(path.join(dir, out)).mtimeMs; } catch {}
  return {
    ok: r.ok, items, log: r.log || '(no messages)',
    docx: docxMtime ? path.relative(root, path.join(dir, out)).replace(/\\/g, '/') : null, docxMtime,
  };
}

// `where` costs ~100 ms per call; the location of an engine does not change while Folio runs
const whichMemo = new Map();
async function whichCached(cmd) {
  if (whichMemo.has(cmd) && fs.existsSync(whichMemo.get(cmd))) return whichMemo.get(cmd);
  const p = await which(cmd);
  if (p) whichMemo.set(cmd, p);
  return p;
}
// Fingerprint of everything BibTeX/Biber reads: the citation list (.aux or .bcf) and the .bib files (name, size, date).
const bibSigs = new Map(); // main file -> fingerprint at the last successful BibTeX/Biber run
function bibSignature(dir, base) {
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'latin1'); } catch { return null; } };
  const h = crypto.createHash('sha1');
  const files = [];
  let tool;
  const bcf = read(base + '.bcf');
  if (bcf != null) {
    tool = 'biber'; h.update(bcf);
    for (const m of bcf.matchAll(/<bcf:datasource[^>]*>([^<]+)</g)) files.push(m[1]);
  } else {
    const aux = read(base + '.aux');
    if (aux == null || !/\\bibdata|\\citation/.test(aux)) return null;
    tool = 'bibtex';
    h.update(aux.split(/\r?\n/).filter((l) => /^\\(citation|bibstyle|bibdata)\{/.test(l)).join('\n'));
    for (const m of aux.matchAll(/^\\bibdata\{([^}]*)\}/gm)) for (const n of m[1].split(',')) { const t = n.trim(); if (t) files.push(/\.bib$/i.test(t) ? t : t + '.bib'); }
    for (const m of aux.matchAll(/^\\bibstyle\{([^}]*)\}/gm)) files.push(m[1].trim() + '.bst');
  }
  for (const f of files.sort()) {
    try { const s = fs.statSync(path.resolve(dir, f)); h.update(`|${f}:${s.size}:${Math.round(s.mtimeMs)}`); } catch { h.update('|' + f + ':-'); }
  }
  return { tool, sig: h.digest('hex') };
}
function auxState(dir, base) {
  const h = crypto.createHash('sha1');
  for (const ext of ['.aux', '.toc', '.lof', '.lot', '.out']) { try { h.update(fs.readFileSync(path.join(dir, base + ext))); } catch {} }
  return h.digest('hex');
}

async function compilePdf(root, mainRel, engineReq) {
  const mainAbs = inside(root, mainRel);
  const dir = path.dirname(mainAbs);
  const base = path.basename(mainAbs, path.extname(mainAbs));
  const src = await fsp.readFile(mainAbs, 'utf8');
  const magic = magicComments(src);
  const engine = ENGINES.includes(magic.program) ? magic.program : (ENGINES.includes(engineReq) ? engineReq : 'pdflatex');
  const enginePath = await whichCached(engine);
  if (!enginePath) return { ok: false, engine, log: `${engine} was not found on PATH.`, items: [{ type: 'error', message: `${engine} not found. Install MiKTeX or TeX Live.` }] };
  const isMiktex = /miktex/i.test(enginePath);
  const args = ['-interaction=nonstopmode', '-file-line-error', '-synctex=1'];
  if (isMiktex) args.unshift('-enable-installer');
  if (/minted/.test(src)) args.unshift('-shell-escape');
  const steps = [];
  const t0 = Date.now();
  let full = '';
  const pass = async (label) => {
    const r = await run(engine, [...args, path.basename(mainAbs)], { cwd: dir, timeout: 900000 }); // generous: the first XeLaTeX run may build the font cache for minutes
    full += `\n===== ${label} =====\n` + r.out;
    steps.push(label);
    return r;
  };
  let r = await pass(`${engine} (1)`);
  const readLog = () => { try { return fs.readFileSync(path.join(dir, base + '.log'), 'latin1'); } catch { return r.out; } };
  let log = readLog();
  const fatal = () => /^! |^.*?:\d+: /m.test(log) && !fs.existsSync(path.join(dir, base + '.pdf'));
  if (!fatal()) {
    // bibliography: BibTeX/Biber (and the extra LaTeX pass that follows) only run when the citations or the .bib files
    // changed since the last time they ran. Otherwise the existing .bbl is still right, which saves 2-3 passes.
    const bs = bibSignature(dir, base);
    const sigKey = mainAbs.toLowerCase();
    let bibRan = false;
    if (bs && !(bibSigs.get(sigKey) === bs.sig && fs.existsSync(path.join(dir, base + '.bbl')))) {
      const b = await run(bs.tool, [base], { cwd: dir });
      full += `\n===== ${bs.tool} =====\n` + b.out; steps.push(bs.tool); bibRan = true;
      if (b.code === 0) bibSigs.set(sigKey, bs.sig); else bibSigs.delete(sigKey);
    }
    if (bibRan) { r = await pass(`${engine} (2)`); log = readLog(); }
    // reruns while LaTeX asks for them; stop early when a pass leaves the .aux/.toc unchanged (it cannot converge further)
    let prevState = auxState(dir, base);
    for (let i = 0; i < 3 && /Rerun to get|Label\(s\) may have changed|Please rerun|rerun LaTeX|Table widths have changed|Please \(re\)run/i.test(log); i++) {
      r = await pass(`${engine} (${steps.filter((s) => s.startsWith(engine)).length + 1})`); log = readLog();
      const st = auxState(dir, base);
      if (st === prevState) break;
      prevState = st;
    }
  }
  const pdfAbs = path.join(dir, base + '.pdf');
  const mainDirRel = path.relative(root, dir).replace(/\\/g, '/');
  const items = parseLog(log, mainRel).map((x) => {
    if (x.file && !path.isAbsolute(x.file) && mainDirRel) x.file = path.posix.normalize(mainDirRel + '/' + x.file);
    return x;
  });
  const errors = items.filter((x) => x.type === 'error').length;
  let pdfMtime = 0;
  try { pdfMtime = fs.statSync(pdfAbs).mtimeMs; } catch {}
  return {
    ok: errors === 0 && pdfMtime >= t0 - 1000,
    engine, steps, seconds: ((Date.now() - t0) / 1000).toFixed(1),
    pdf: pdfMtime ? path.relative(root, pdfAbs).replace(/\\/g, '/') : null,
    pdfMtime, items, log: log || full, console: full,
  };
}

// ---------------------------------------------------------------- synctex
async function synctexForward(root, pdfRel, fileRel, line, col) {
  const pdfAbs = inside(root, pdfRel), fileAbs = inside(root, fileRel);
  const r = await run('synctex', ['view', '-i', `${line}:${col || 0}:${fileAbs}`, '-o', path.basename(pdfAbs)], { cwd: path.dirname(pdfAbs), timeout: 15000 });
  const page = r.out.match(/^Page:(\d+)/m), x = r.out.match(/^x:([\d.]+)/m), y = r.out.match(/^y:([\d.]+)/m), h = r.out.match(/^H:([\d.]+)/m);
  return page ? { page: +page[1], x: +x[1], y: +y[1], h: h ? +h[1] : 10 } : null;
}
async function synctexInverse(root, pdfRel, page, x, y) {
  const pdfAbs = inside(root, pdfRel);
  const r = await run('synctex', ['edit', '-o', `${page}:${x}:${y}:${path.basename(pdfAbs)}`], { cwd: path.dirname(pdfAbs), timeout: 15000 });
  const input = r.out.match(/^Input:(.+)$/m), line = r.out.match(/^Line:(\d+)/m);
  if (!input) return null;
  const abs = path.resolve(path.dirname(pdfAbs), input[1].trim());
  return { file: path.relative(root, abs).replace(/\\/g, '/'), line: +line[1] };
}

// ---------------------------------------------------------------- Claude (Claude Code CLI, headless)
const claudeRuns = new Map(); // runId -> child
function claudeSystemPrompt(root, libInfo, extras) {
  return [
    'You are running inside "Folio", a desktop editor for LaTeX, Markdown, Quarto (.qmd) and R Markdown (.Rmd) documents.',
    `The project folder is the current working directory: ${root}.`,
    'You can read and edit project files directly with your file tools; the editor reloads files you change automatically.',
    'When the user asks for changes to their document, make the edits in the files (do not just print the code) unless they ask for an explanation only.',
    'Keep edits minimal and focused; preserve the user\'s style, packages and formatting. Do not delete content unless asked.',
    'LaTeX is compiled with pdflatex/xelatex/lualatex (MiKTeX). You may run the engine yourself to verify, e.g. `pdflatex -interaction=nonstopmode -file-line-error main.tex`, but the app also compiles automatically.',
    'Quarto documents are rendered with `quarto render file.qmd --to pdf -M latex-tinytex:false` (use MiKTeX, not TinyTeX); R Markdown with `Rscript -e "rmarkdown::render(\'file.Rmd\')"`. R code chunks run in the user\'s R installation; you can test R code with Rscript.',
    'In Edit mode you have full permissions (every tool and any shell command, including network access): you can search the web, download papers and data (e.g. with curl or PowerShell Invoke-WebRequest) and save them in the project folder (for example a Literature or papers sub-folder), install R packages, and run scripts. Do not delete or overwrite the user\'s files unless asked.',
    'Keep chat replies concise. Use Markdown; put code in fenced blocks with the right language (latex, r, markdown, yaml).',
    LIB.promptFor(libInfo, extras),
  ].filter(Boolean).join('\n');
}
// Make sure the folder's papers/data are catalogued and converted to text (cached), telling the chat what is happening.
// extra reference folders of a project (e.g. Literature, Data, Results next to the Writing folder) that still exist
function extraDirsOf(root) {
  const list = (settings.projects[root] && settings.projects[root].extraDirs) || [];
  return list.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
}
async function prepareLibrary(res, root, emit) {
  let gone = false; res.on('close', () => { gone = true; });
  const extras = extraDirsOf(root);
  const info = await LIB.ensure(root, (text) => { if (!gone) emit({ type: 'app_status', text }); }, extras).catch((e) => { console.error('library:', e.message); return null; });
  return { info, gone, extras };
}
async function startClaude(res, body) {
  const { root, prompt, sessionId, model, mode, effort } = body;
  if (!root || !fs.existsSync(root)) return send(res, 400, { error: 'Open a project first.' });
  const runId = crypto.randomUUID();
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  const emit = (obj) => { try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch {} };
  emit({ type: 'app_run', runId, baseId: body.baseId || null });
  const lib = await prepareLibrary(res, root, emit);
  if (lib.gone) return;
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--append-system-prompt', claudeSystemPrompt(root, lib.info, lib.extras)];
  for (const d of lib.extras) args.push('--add-dir', d);   // let Claude read the extra folders too
  if (mode === 'ask') {
    args.push('--permission-mode', 'default', '--allowedTools', 'Read', 'Glob', 'Grep');
    args.push('--disallowedTools', 'Edit', 'Write', 'Bash', 'NotebookEdit');
  } else {
    // Edit mode = full power, like Claude Code in a terminal with every permission granted (owner's choice, 10 Nov 2026).
    // A headless `claude -p` cannot ask "allow this?", so anything not pre-approved would simply be refused
    // (e.g. downloading papers with curl). bypassPermissions lets it run any command, fetch and save files.
    args.push('--permission-mode', 'bypassPermissions');
  }
  if (model) args.push('--model', model);
  if (effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) args.push('--effort', effort);
  if (sessionId) args.push('--resume', sessionId);
  let child;
  try {
    child = spawn('claude', args, { cwd: root, windowsHide: true, env: Object.assign({}, process.env, { CLAUDE_CODE_ENTRYPOINT: 'folio' }) });
  } catch (e) { emit({ type: 'app_error', error: 'Could not start Claude Code CLI: ' + e.message }); return res.end(); }
  claudeRuns.set(runId, child);
  let buf = '', errBuf = '';
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { emit(JSON.parse(line)); } catch { emit({ type: 'app_text', text: line }); }
    }
  });
  child.stderr.on('data', (d) => { errBuf += d.toString('utf8'); });
  child.on('error', (e) => { emit({ type: 'app_error', error: 'Claude Code CLI failed to start: ' + e.message + '. Is `claude` installed and on PATH?' }); });
  child.on('close', (code) => {
    claudeRuns.delete(runId);
    if (body.snapLabel !== undefined) F.snapshot(root, `After Claude: “${body.snapLabel}”`);
    if (code && errBuf.trim()) emit({ type: 'app_error', error: errBuf.trim().slice(-2000) });
    emit({ type: 'app_done', code });
    res.end();
  });
  child.stdin.write(prompt);
  child.stdin.end();
  res.on('close', () => { if (claudeRuns.has(runId)) { killTree(child.pid); claudeRuns.delete(runId); } });
}

// ---------------------------------------------------------------- Codex (OpenAI Codex CLI, headless: `codex exec --json`)
// Codex prints JSON lines of its own kind; they are translated here into the Claude-style events the chat panel already understands.
async function codexLauncher() {
  const shim = await which('codex');                       // e.g. C:\Users\x\AppData\Roaming\npm\codex.cmd
  if (!shim) return null;
  const js = path.join(path.dirname(shim), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  return fs.existsSync(js) ? { cmd: process.execPath, pre: [js] } : { cmd: 'cmd.exe', pre: ['/d', '/s', '/c', 'codex'] };
}
// The models and reasoning-effort levels your Codex account offers (from `codex debug models`) plus your own defaults.
let codexModelsCache = null;
async function codexModels() {
  if (codexModelsCache && Date.now() - codexModelsCache.at < 10 * 60 * 1000) return codexModelsCache.data;
  const launcher = await codexLauncher();
  if (!launcher) throw new Error('The Codex CLI was not found.');
  const out = await new Promise((resolve, reject) => execFile(launcher.cmd, [...launcher.pre, 'debug', 'models'], { windowsHide: true, timeout: 30000, maxBuffer: 20 * 1024 * 1024 },
    (err, so) => err ? reject(new Error('Could not read the Codex model list: ' + err.message.slice(0, 200))) : resolve(so)));
  const j = JSON.parse(out);
  const models = (j.models || []).filter((m) => m.visibility === 'list' || m.visibility === undefined).map((m) => ({
    slug: m.slug, name: m.display_name || m.slug, description: m.description || '', defaultEffort: m.default_reasoning_level || 'medium',
    efforts: (m.supported_reasoning_levels || []).map((l) => ({ effort: l.effort, description: l.description || '' })),
  }));
  let cfg = '';
  try { cfg = fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(require('os').homedir(), '.codex'), 'config.toml'), 'utf8'); } catch {}
  const pick = (k) => ((cfg.match(new RegExp('^' + k + '\\s*=\\s*"([^"]+)"', 'm')) || [])[1]) || '';
  const data = { models, defaultModel: pick('model'), defaultEffort: pick('model_reasoning_effort') };
  codexModelsCache = { at: Date.now(), data };
  return data;
}
const prettyCmd =(c) => String(c || '').replace(/^"[^"]*(pwsh|powershell)\.exe"\s+(-\w+\s+)*-Command\s+/i, '').replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
async function startCodex(res, body) {
  const { root, prompt, sessionId, model, mode, effort } = body;
  if (!root || !fs.existsSync(root)) return send(res, 400, { error: 'Open a project first.' });
  const launcher = await codexLauncher();
  if (!launcher) return send(res, 400, { error: 'The Codex CLI was not found. Install it with:  npm install -g @openai/codex   then run  codex  once and sign in. (Or switch the assistant back to Claude.)' });
  const runId = crypto.randomUUID();
  const t0 = Date.now();
  const args = [...launcher.pre, 'exec'];
  if (sessionId) args.push('resume');
  args.push('--json', '--skip-git-repo-check', '-c', `sandbox_mode="${mode === 'ask' ? 'read-only' : 'danger-full-access'}"`);   // Edit = full access incl. network, like Claude
  if (model && /^[w.-:/]+$/.test(model)) args.push('-m', model);
  if (effort && /^[a-z]+$/.test(effort)) args.push('-c', `model_reasoning_effort="${effort}"`);
  if (sessionId) args.push(sessionId);
  args.push('-');
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  const emit = (obj) => { try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch {} };
  emit({ type: 'app_run', runId, baseId: body.baseId || null });
  const lib = await prepareLibrary(res, root, emit);
  if (lib.gone) return;
  let child;
  try { child = spawn(launcher.cmd, args, { cwd: root, windowsHide: true }); }
  catch (e) { emit({ type: 'app_error', error: 'Could not start the Codex CLI: ' + e.message }); return res.end(); }
  claudeRuns.set(runId, child);
  let buf = '', errBuf = '', threadId = sessionId || null, failed = null, idx = 0, usage = null;
  const toolUse = (id, name, input) => emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const toolDone = (id, isErr, content) => emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !!isErr, content: String(content || '').slice(0, 2000) }] } });
  const say = (text) => {
    const i = 1000 + idx++;
    emit({ type: 'stream_event', event: { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } } });
    emit({ type: 'stream_event', event: { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text } } });
    emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  };
  const handle = (ev) => {
    if (ev.type === 'thread.started') { threadId = ev.thread_id; emit({ type: 'system', subtype: 'init', session_id: threadId }); return; }
    // token use of the turn, passed on in the same shape as Claude's (Codex counts cached input inside input_tokens)
    if (ev.type === 'turn.completed' && ev.usage) {
      const u = ev.usage, cached = u.cached_input_tokens || 0;
      usage = { input_tokens: Math.max(0, (u.input_tokens || 0) - cached), cache_read_input_tokens: cached, cache_creation_input_tokens: 0,
        output_tokens: u.output_tokens || 0, output_tokens_details: { thinking_tokens: u.reasoning_output_tokens || 0 } };
      return;
    }
    if (ev.type === 'turn.failed') { failed = (ev.error && ev.error.message) || 'Codex failed'; return; }
    if (ev.type === 'error') { failed = failed || ev.message || 'Codex error'; return; }
    const it = ev.item; if (!it) return;
    if (it.type === 'command_execution') {
      if (ev.type === 'item.started') toolUse(it.id, 'Bash', { command: prettyCmd(it.command).slice(0, 200) });
      else if (ev.type === 'item.completed') toolDone(it.id, it.exit_code !== 0 && it.exit_code != null, it.aggregated_output);
    } else if (it.type === 'file_change' && ev.type === 'item.completed') {
      for (const [k, c] of (it.changes || []).entries()) { const id = it.id + '_' + k; toolUse(id, c.kind === 'add' ? 'Write' : 'Edit', { file_path: path.resolve(root, c.path) }); toolDone(id, false, 'ok'); }
    } else if (it.type === 'web_search' && ev.type === 'item.started') { toolUse(it.id, 'WebSearch', { query: it.query || '' }); }
    else if (it.type === 'web_search' && ev.type === 'item.completed') { toolDone(it.id, false, ''); }
    else if (it.type === 'agent_message' && ev.type === 'item.completed') {
      // Codex writes file links like [main.tex](/C:/…); show them as plain code instead
      say(String(it.text || '').replace(/\[([^\]]+)\]\((?!https?:)[^)]*\)/g, '`$1`'));
    }
  };
  child.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      try { handle(JSON.parse(line)); } catch {}
    }
  });
  child.stderr.on('data', (d) => { errBuf += d.toString('utf8'); });
  child.on('error', (e) => { emit({ type: 'app_error', error: 'Codex CLI failed to start: ' + e.message }); });
  child.on('close', async (code) => {
    claudeRuns.delete(runId);
    try {
      if (body.snapLabel !== undefined) {
        // Codex edits files through shell commands, so find what changed by comparing History snapshots
        const snap = await F.snapshot(root, `After Codex: “${body.snapLabel}”`);
        if (snap) {
          const hl = await F.historyList(root);
          const h = hl.find((x) => x.id === snap.id);
          for (const [k, f] of [...(h ? [...h.changed, ...h.added] : [])].entries()) {
            const id = 'chg_' + k; toolUse(id, 'Edit', { file_path: path.resolve(root, f) }); toolDone(id, false, 'ok');
          }
        }
      }
    } catch {}
    if (failed || (code && errBuf.trim())) emit({ type: 'app_error', error: (failed || errBuf.trim()).slice(-2000) });
    else emit({ type: 'result', subtype: 'success', is_error: false, session_id: threadId, duration_ms: Date.now() - t0, ...(usage ? { usage } : {}) });
    emit({ type: 'app_done', code });
    res.end();
  });
  child.stdin.write(claudeSystemPrompt(root, lib.info, lib.extras) + '\n\n' + prompt);
  child.stdin.end();
  res.on('close', () => { if (claudeRuns.has(runId)) { killTree(child.pid); claudeRuns.delete(runId); } });
}

// ---------------------------------------------------------------- lifetime
// The server quits shortly after the app window is closed.
// Each open window keeps an /api/alive event-stream open; when none remain for a while, quit.
// Sleep / hibernate: Windows can cut that connection while the laptop sleeps, although the window is still open. So the
// server never quits just because the connection dropped: it first checks that no Folio window exists any more, and a long
// gap between two checks (the computer was asleep) restarts the countdown. The window reconnects by itself after waking.
let liveCount = 0, everLive = false, lastLive = Date.now(), lastTick = Date.now(), checkingWindow = false;
function folioWindowOpen() {
  // a visible Edge/Chrome window started with Folio's own browser profile (…\LatexClaudeStudio\window)
  const ps = "$ids = @(Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*LatexClaudeStudio*' } | ForEach-Object { $_.ProcessId }); " +
    "if ($ids.Count -and (Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })) { 'open' } else { 'closed' }";
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000 },
    (err, out) => resolve(err ? true : /open/.test(String(out)))));   // if the check itself fails, stay (safer than quitting under an open window)
}
setInterval(async () => {
  const now = Date.now(), gap = now - lastTick; lastTick = now;
  if (gap > 30000) lastLive = now;   // the computer was asleep: give the window time to reconnect
  if (liveCount > 0 || process.env.LATEX_STUDIO_STAY) { lastLive = now; return; }
  const idle = now - lastLive;
  if (((everLive && idle > 15000) || (!everLive && idle > 120000)) && !checkingWindow) {
    checkingWindow = true;
    const open = everLive && await folioWindowOpen();
    checkingWindow = false;
    if (liveCount > 0) return;
    if (open) { lastLive = Date.now(); return; }   // the window is there, only its connection dropped: wait for it to reconnect
    for (const c of claudeRuns.values()) killTree(c.pid);
    process.exit(0);
  }
}, 5000);

// ---------------------------------------------------------------- routes
const F = makeFeatures({ inside, projectFiles, settings, saveSettings });
const LIB = require('./library')({ which, findPandoc, run });
const routes = {
  'GET /api/state': async () => ({ settings: { recent: settings.recent.filter((r) => fs.existsSync(r)), model: settings.model, engine: settings.engine, autoCompile: settings.autoCompile !== false, claudeAutoCompile: settings.claudeAutoCompile !== false, format: settings.format || 'pdf', spellOn: settings.spellOn !== false, spellLang: settings.spellLang || 'en-GB', spellWords: settings.spellWords || [], bibLibrary: settings.bibLibrary || null, liveCompile: !!settings.liveCompile, wordCitations: settings.wordCitations || 'auto', provider: settings.provider === 'codex' ? 'codex' : 'claude', codexModel: settings.codexModel || '', codexEffort: settings.codexEffort || '', claudeEffort: settings.claudeEffort || '' }, ...(await detectTools()), about: APP_INFO }),
  'GET /api/codex-models': async () => await codexModels(),
  'GET /api/ping': async () => ({ ok: true }),
  // Output (PDF / Word / both / HTML) is remembered per project; the global value is the default for projects that never chose
  'POST /api/project-format': async (b) => {
    if (!['pdf', 'docx', 'both', 'html'].includes(b.format)) throw new Error('Unknown output format');
    const root = path.resolve(b.root || '');
    if (b.root && fs.existsSync(root)) (settings.projects[root] || (settings.projects[root] = {})).format = b.format;
    settings.format = b.format; saveSettings(settings); return { ok: true };
  },
  'POST /api/settings': async (b) => { for (const k of ['model', 'engine', 'autoCompile', 'claudeAutoCompile', 'liveCompile', 'wordCitations', 'provider', 'codexModel', 'codexEffort', 'claudeEffort', 'format', 'spellOn', 'spellLang', 'spellWords']) if (k in b) settings[k] = b[k]; saveSettings(settings); return { ok: true }; },
  // In-app file browser (replaces native Windows dialogs, which could open hidden behind the app window)
  'POST /api/places': async () => {
    const home = require('os').homedir();
    const places = [];
    const add = (name, p) => { if (p && fs.existsSync(p) && !places.some((x) => x.path.toLowerCase() === p.toLowerCase())) places.push({ name, path: p }); };
    const shell = await shellFolders();
    add('Projects', await projectsDir());
    { const g = await googleDrive(); if (g.myDrive) add('Google Drive', g.myDrive); }
    add('Desktop', shell.Desktop || path.join(home, 'Desktop'));
    add('Documents', shell.Personal || path.join(home, 'Documents'));
    add('Downloads', shell['{374DE290-123F-4565-9164-39C4925E467B}'] || path.join(home, 'Downloads'));
    for (const sub of ['Desktop', 'Documents']) add('OneDrive › ' + sub, path.join(home, 'OneDrive', sub));
    add('Home', home);
    const drives = [];
    for (let c = 67; c <= 90; c++) { const d = String.fromCharCode(c) + ':\\'; try { fs.accessSync(d); drives.push({ name: d.slice(0, 2), path: d }); } catch {} }
    return { places, drives, recent: settings.recent.filter((r) => fs.existsSync(r)).map((r) => ({ name: path.basename(r), path: r })) };
  },
  'POST /api/browse': async (b) => {
    const dir = path.resolve(b.path || require('os').homedir());
    const ents = await fsp.readdir(dir, { withFileTypes: true });
    const SKIP = /^(\$|System Volume Information$|Recovery$|Config\.Msi$|desktop\.ini$|thumbs\.db$|ntuser)/i;
    const dirs = [], files = [];
    for (const e of ents) {
      if (e.name.startsWith('.') || SKIP.test(e.name) || e.isSymbolicLink()) continue;
      if (e.isDirectory()) dirs.push({ name: e.name });
      else if (e.isFile() && (b.exts ? new RegExp('\\.(' + String(b.exts).replace(/[^a-z0-9|]/gi, '') + ')$', 'i') : /\.(tex|ltx|qmd|rmd|md|markdown)$/i).test(e.name)) {
        let mtime = 0; try { mtime = fs.statSync(path.join(dir, e.name)).mtimeMs; } catch {}
        files.push({ name: e.name, mtime });
      }
    }
    const cmp = (a, c) => a.name.localeCompare(c.name, undefined, { numeric: true, sensitivity: 'base' });
    const parent = path.dirname(dir);
    return { path: dir, parent: parent === dir ? null : parent, sep: path.sep, dirs: dirs.sort(cmp), files: files.sort(cmp) };
  },
  'POST /api/mkdir': async (b) => {
    const name = String(b.name || '').trim();
    if (!name || /[<>:"/\\|?*]/.test(name)) throw new Error('Invalid folder name');
    const p = path.join(path.resolve(b.path), name);
    await fsp.mkdir(p);
    return { path: p };
  },
  'POST /api/open': async (b) => {
    let p = path.resolve(b.path);
    if (!fs.existsSync(p)) throw new Error('Not found: ' + p);
    let root = p, file = null;
    if (fs.statSync(p).isFile()) { root = path.dirname(p); file = path.basename(p); }
    if (file && file.toLowerCase().endsWith('.tex')) {
      const src = fs.readFileSync(p, 'utf8');
      const mc = magicComments(src);
      if (mc.root) { const r = path.resolve(root, mc.root); root = path.dirname(r); file = path.relative(root, p).replace(/\\/g, '/'); rememberProject(root, { main: path.basename(r) }); }
      else if (/^[^%\n]*\\documentclass/m.test(src)) rememberProject(root, { main: file });
    } else if (file && isDoc(file)) rememberProject(root, { main: file }); // Quarto / R Markdown / Markdown documents stand alone
    rememberProject(root);
    LIB.ensure(root, null, extraDirsOf(root)).catch(() => {}); // catalogue the folder in the background so the assistant has it ready
    const main = await guessMain(root);
    const proj = settings.projects[root] || {};
    F.snapshot(root, 'Project opened'); // a starting point in History (skipped if nothing changed)
    return { root, file: file || main, main, tree: await listTree(root), sessionId: proj.sessionId || null, format: proj.format || null,
      extraDirs: proj.extraDirs ? extraDirsOf(root) : null, suggestDirs: proj.extraDirs ? [] : await suggestExtraDirs(root) };
  },
  // folders the assistant may also read (Literature, Data, Results… next to the Writing folder)
  'POST /api/set-extra-dirs': async (b) => {
    const root = path.resolve(String(b.root || ''));
    if (!fs.existsSync(root)) throw new Error('Open a project first.');
    const out = [];
    for (const d0 of b.dirs || []) {
      const d = path.resolve(String(d0));
      let ok = false; try { ok = fs.statSync(d).isDirectory(); } catch {}
      if (!ok) throw new Error('Folder not found: ' + d);
      if (path.parse(d).root.toLowerCase() === d.toLowerCase()) throw new Error('Choose a folder, not a whole drive.');
      if (d.toLowerCase() === root.toLowerCase() || out.some((x) => x.toLowerCase() === d.toLowerCase())) continue;
      out.push(d);
    }
    rememberProject(root, { extraDirs: out });
    LIB.ensure(root, null, out).catch(() => {});
    return { ok: true, extraDirs: out };
  },
  'POST /api/tree': async (b) => ({ tree: await listTree(b.root) }),
  'POST /api/read': async (b) => {
    const abs = inside(b.root, b.path);
    const st = await fsp.stat(abs);
    if (st.size > 5e6) throw new Error('File too large to edit');
    return { content: await fsp.readFile(abs, 'utf8'), mtime: st.mtimeMs };
  },
  'POST /api/write': async (b) => {
    const abs = inside(b.root, b.path);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, b.content, 'utf8');
    return { ok: true, mtime: (await fsp.stat(abs)).mtimeMs };
  },
  'POST /api/stat': async (b) => {
    const out = {};
    for (const p of b.paths || []) { try { out[p] = (await fsp.stat(inside(b.root, p))).mtimeMs; } catch { out[p] = null; } }
    return { mtimes: out };
  },
  'POST /api/new-file': async (b) => {
    const abs = inside(b.root, b.path);
    if (fs.existsSync(abs)) throw new Error('A file with that name already exists.');
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    const low = b.path.toLowerCase(), title = path.basename(b.path).replace(/\.[^.]+$/, '');
    const docT = low.endsWith('.qmd') ? DOC_TEMPLATES.quarto : low.endsWith('.rmd') ? DOC_TEMPLATES.rmarkdown : low.endsWith('.md') ? DOC_TEMPLATES.markdown : null;
    const text = !b.template ? '' : low.endsWith('.tex') ? TEMPLATE : docT ? docT.text.replace('TITLE', title).replace(/^bibliography: references\.bib\r?\n/m, '') : '';
    await fsp.writeFile(abs, text, 'utf8');
    return { ok: true };
  },
  // ---- file operations from the Files list (right-click menu)
  'POST /api/rename-file': async (b) => {
    const from = inside(b.root, b.from), to = inside(b.root, b.to);
    if (!fs.existsSync(from)) throw new Error('That file no longer exists.');
    if (/[<>:"|?*]/.test(path.basename(to)) || !path.basename(to).trim()) throw new Error('That name has characters Windows does not allow (< > : " | ? *).');
    if (fs.existsSync(to) && from.toLowerCase() !== to.toLowerCase()) throw new Error('A file or folder with that name already exists.');
    await F.snapshot(b.root, 'Before renaming ' + path.basename(from));
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.rename(from, to);
    return { ok: true };
  },
  'POST /api/duplicate-file': async (b) => {
    const from = inside(b.root, b.path);
    if (!fs.statSync(from).isFile()) throw new Error('Only files can be duplicated.');
    const ext = path.extname(from), stem = path.basename(from, ext);
    const dest = uniquePath(path.dirname(from), `${stem} (copy)${ext}`);
    await fsp.copyFile(from, dest);
    return { path: path.relative(path.resolve(b.root), dest).split(path.sep).join('/') };
  },
  // delete = move to the Recycle Bin (so it can be brought back), after saving a History snapshot
  'POST /api/delete-file': async (b) => {
    const abs = inside(b.root, b.path);
    if (!fs.existsSync(abs)) throw new Error('That file no longer exists.');
    if (path.resolve(abs) === path.resolve(b.root)) throw new Error('The project folder itself cannot be deleted here.');
    await F.snapshot(b.root, 'Before deleting ' + path.basename(abs));
    const isDir = fs.statSync(abs).isDirectory();
    const ps = 'Add-Type -AssemblyName Microsoft.VisualBasic; $p=$env:FOLIO_DEL; ' +
      (isDir ? "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p,'OnlyErrorDialogs','SendToRecycleBin')"
             : "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p,'OnlyErrorDialogs','SendToRecycleBin')");
    await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { env: { ...process.env, FOLIO_DEL: abs }, windowsHide: true, timeout: 20000 }, (err, so, se) => err ? reject(new Error('Could not move it to the Recycle Bin: ' + (se || err.message).toString().slice(0, 200))) : resolve()));
    return { ok: true, recycled: true };
  },
  // open the project (its .Rproj if there is one) or a file in RStudio
  'POST /api/open-rstudio': async (b) => {
    const { rstudio } = await findTools(which);
    if (!rstudio) throw new Error('RStudio was not found.');
    let target = b.path ? inside(b.root, b.path) : b.root;
    try { const rp = (await fsp.readdir(b.root)).find((f) => /\.Rproj$/i.test(f)); if (rp && !b.fileOnly) target = path.join(b.root, rp); } catch {}
    spawn(rstudio, [target], { detached: true, stdio: 'ignore', cwd: b.root }).unref();
    return { ok: true, opened: target };
  },
  'POST /api/new-project': async (b) => {
    const dir = path.resolve(b.path);
    await fsp.mkdir(dir, { recursive: true });
    const main = path.join(dir, 'main.tex');
    if (!fs.existsSync(main)) await fsp.writeFile(main, TEMPLATE, 'utf8');
    rememberProject(dir, { main: 'main.tex' });
    return { ok: true, path: main };
  },
  // Start-page project list: every project opened before, plus project folders inside the projects folder.
  'POST /api/projects': async () => {
    const dir = await projectsDir();
    const hidden = new Set((settings.hiddenProjects || []).map((h) => h.toLowerCase()));
    const roots = settings.recent.filter((r) => fs.existsSync(r));
    try {
      for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const r = path.join(dir, e.name);
        if (hidden.has(r.toLowerCase()) || roots.some((x) => x.toLowerCase() === r.toLowerCase())) continue;
        try { if ((await fsp.readdir(r)).some((f) => /\.(tex|qmd|rmd|md)$/i.test(f))) roots.push(r); } catch {}
      }
    } catch {}
    const g = await googleDrive({ quick: true });   // only "where is My Drive" is needed here (skips the slow tasklist call)
    const projects = (await Promise.all(roots.map(projectInfo))).filter(Boolean);
    for (const p of projects) p.cloud = inFolder(p.path, g.myDrive);
    return { projects, projectsDir: dir };
  },
  'POST /api/create-project': async (b) => {
    const name = String(b.name || '').trim().replace(/[.\s]+$/, '');
    if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name)) throw new Error('A project name cannot contain < > : " / \\ | ? *');
    const base = await projectsDir();
    await fsp.mkdir(base, { recursive: true });
    let dir = path.join(base, name);
    for (let i = 2; fs.existsSync(dir); i++) dir = path.join(base, `${name} (${i})`);
    await fsp.mkdir(dir);
    const doc = DOC_TEMPLATES[b.template]; // quarto / rmarkdown / markdown
    const mainName = doc ? doc.file : 'main.tex';
    const text = doc ? doc.text.replace('TITLE', name.replace(/"/g, '\\"')) : (TEMPLATES[b.template] || TEMPLATES.blank).replace('TITLE', latexEscape(name));
    await fsp.writeFile(path.join(dir, mainName), text, 'utf8');
    if (['paper', 'elsevier', 'econwp', 'thesis'].includes(b.template) || doc) await fsp.writeFile(path.join(dir, 'references.bib'), PAPER_BIB, 'utf8');
    // research papers: folders for the pictures and the tables Stata / R write (\input{tables/...})
    if (['paper', 'elsevier', 'econwp', 'thesis'].includes(b.template)) for (const d of ['figures', 'tables']) await fsp.mkdir(path.join(dir, d), { recursive: true });
    rememberProject(dir, { main: mainName, created: Date.now() });
    return { ok: true, path: path.join(dir, mainName) };
  },
  'POST /api/forget-project': async (b) => {
    const r = String(b.path || '').toLowerCase();
    settings.recent = settings.recent.filter((x) => x.toLowerCase() !== r);
    settings.hiddenProjects = [...new Set([...(settings.hiddenProjects || []), b.path])];
    saveSettings(settings);
    return { ok: true };
  },
  // Start page: rename a project = rename its folder (settings, recent list and hidden list follow)
  'POST /api/rename-project': async (b) => {
    const src = path.resolve(String(b.path || ''));
    if (!await isKnownProject(src) || !fs.existsSync(src)) throw new Error('Project not found.');
    const name = String(b.name || '').trim().replace(/[.\s]+$/, '');
    if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name)) throw new Error('A project name cannot contain < > : " / \\ | ? *');
    const dest = path.join(path.dirname(src), name);
    if (dest.toLowerCase() === src.toLowerCase() && dest === src) return { ok: true, path: src };
    if (fs.existsSync(dest) && dest.toLowerCase() !== src.toLowerCase()) throw new Error('A folder named “' + name + '” already exists there.');
    try { await F.snapshot(src, 'Before renaming the project'); } catch {}
    try { await fsp.rename(src, dest); }
    catch (e) { throw new Error('Windows would not rename the folder (' + (e.code || e.message) + '). Close Word, the PDF viewer or any window using the project, then try again.'); }
    const same = (x) => x.toLowerCase() === src.toLowerCase();
    settings.recent = settings.recent.map((r) => same(r) ? dest : r);
    if (settings.projects[src]) { settings.projects[dest] = settings.projects[src]; delete settings.projects[src]; delete settings.projects[dest].sessionId; }
    if (settings.hiddenProjects) settings.hiddenProjects = settings.hiddenProjects.map((r) => same(r) ? dest : r);
    saveSettings(settings);
    return { ok: true, path: dest };
  },
  // Start page: delete a project = move its whole folder to the Recycle Bin
  'POST /api/delete-project': async (b) => {
    const src = path.resolve(String(b.path || ''));
    if (!await isKnownProject(src)) throw new Error('Project not found.');
    if (!fs.existsSync(src)) throw new Error('That folder no longer exists.');
    const ps = 'Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:FOLIO_DEL,\'OnlyErrorDialogs\',\'SendToRecycleBin\')';
    await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
      { env: { ...process.env, FOLIO_DEL: src }, windowsHide: true, timeout: 60000 }, (err, so, se) => err ? reject(new Error('Could not move the project to the Recycle Bin: ' + (se || err.message).toString().slice(0, 200))) : resolve()));
    const same = (x) => x.toLowerCase() === src.toLowerCase();
    settings.recent = settings.recent.filter((r) => !same(r));
    delete settings.projects[src];
    saveSettings(settings);
    return { ok: true };
  },
  'POST /api/gdrive': async () => {
    const g = await googleDrive();
    const dir = await projectsDir();
    return { installed: !!g.installed, running: g.running, myDrive: g.myDrive, projectsDir: dir, inDrive: inFolder(dir, g.myDrive) };
  },
  'POST /api/gdrive-start': async () => {
    const g = await googleDrive();
    if (!g.installed) throw new Error('Google Drive for desktop is not installed.');
    if (!g.running) spawn(g.installed, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
    // the drive letter appears a few seconds after start
    for (let i = 0; i < 20; i++) { const x = await googleDrive(); if (x.myDrive) return { ok: true, myDrive: x.myDrive }; await new Promise((r) => setTimeout(r, 1000)); }
    return { ok: true, myDrive: null };
  },
  'POST /api/gdrive-use': async () => {
    const g = await googleDrive();
    if (!g.myDrive) throw new Error('Google Drive is not available. Start Google Drive and sign in first.');
    const dir = projectsFolderIn(g.myDrive);
    await fsp.mkdir(dir, { recursive: true });
    settings.projectsDir = dir; saveSettings(settings);
    return { path: dir };
  },
  'POST /api/copy-project': async (b) => {
    const src = path.resolve(b.path);
    if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) throw new Error('Project folder not found');
    let destParent = await projectsDir();
    if (b.to === 'gdrive') {
      const g = await googleDrive();
      if (!g.myDrive) throw new Error('Google Drive is not available. Start Google Drive and sign in first.');
      destParent = inFolder(destParent, g.myDrive) ? destParent : projectsFolderIn(g.myDrive);
    }
    if (inFolder(destParent, src)) throw new Error('Cannot copy a project into itself.');
    await fsp.mkdir(destParent, { recursive: true });
    const dest = await copyProject(src, destParent);
    const old = settings.projects[src] || {};
    rememberProject(dest, { main: old.main, created: Date.now() });
    return { path: dest };
  },
  // save a copy of an output file (PDF, Word, HTML…) to Downloads or a chosen folder
  // every complete LaTeX document in the project (a .tex file with \documentclass), with its PDF if it has been compiled
  'POST /api/documents': async (b) => {
    const root = path.resolve(b.root);
    const docs = [];
    for (const rel of (await projectFiles(root)).filter((f) => /\.tex$/i.test(f)).slice(0, 400)) {
      let src; try { src = await fsp.readFile(path.join(root, rel), 'utf8'); } catch { continue; }
      if (!/^[^%\n]*\\documentclass/m.test(src)) continue;
      const pdf = rel.replace(/\.tex$/i, '.pdf');
      let pdfMtime = 0; try { pdfMtime = (await fsp.stat(path.join(root, pdf))).mtimeMs; } catch {}
      docs.push({ main: rel, pdf: pdfMtime ? pdf : null, pdfMtime });
    }
    docs.sort((a, c) => a.main.localeCompare(c.main, undefined, { numeric: true, sensitivity: 'base' }));
    return { docs };
  },
  // "Save PDF": the PDF goes to the project's save folder, by default the folder the document is in (where the compiled PDF
  // already is: then nothing needs copying). Another folder can be chosen once and is remembered for this project.
  'POST /api/save-pdf': async (b) => {
    const root = path.resolve(b.root);
    const src = inside(root, b.path);
    if (!fs.existsSync(src)) throw new Error('There is no PDF yet. Compile first.');
    const proj = settings.projects[root] || (settings.projects[root] = {});
    if (b.to !== undefined) {
      if (b.to && !fs.existsSync(b.to)) throw new Error('Folder not found: ' + b.to);
      proj.pdfSaveDir = b.to ? path.resolve(b.to) : null; saveSettings(settings);
    }
    const dir = proj.pdfSaveDir && fs.existsSync(proj.pdfSaveDir) ? proj.pdfSaveDir : path.dirname(src);
    const dest = path.join(dir, path.basename(src));
    if (path.resolve(dest).toLowerCase() === path.resolve(src).toLowerCase()) return { path: dest, dir, copied: false, custom: false };
    try { await fsp.copyFile(src, dest); }
    catch (e) { throw new Error(/EBUSY|EPERM|EACCES/.test(e.code || '') ? `${path.basename(dest)} is open in another program (for example a PDF viewer). Close it and save again.` : e.message); }
    return { path: dest, dir, copied: true, custom: true };
  },
  'POST /api/pdf-save-dir': async (b) => {
    const root = path.resolve(b.root);
    const d = (settings.projects[root] || {}).pdfSaveDir;
    return { dir: d && fs.existsSync(d) ? d : null };
  },
  'POST /api/export': async (b) => {
    const src = inside(b.root, b.path);
    if (!fs.existsSync(src)) throw new Error('File not found. Compile first.');
    const dir = b.to ? path.resolve(b.to) : await downloadsDir();
    if (!fs.existsSync(dir)) throw new Error('Folder not found: ' + dir);
    const dest = uniquePath(dir, path.basename(src));
    await fsp.copyFile(src, dest);
    return { path: dest };
  },
  'POST /api/export-zip': async (b) => {
    if (!b.root || !fs.existsSync(b.root)) throw new Error('Open a project first.');
    const dir = b.to ? path.resolve(b.to) : await downloadsDir();
    return await zipProject(b.root, dir);
  },
  // show an exported file in Explorer (only files that exist)
  'POST /api/reveal-file': async (b) => {
    const f = path.resolve(String(b.path || ''));
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Error('File not found');
    execFile('explorer.exe', ['/select,', f], () => {});
    return { ok: true };
  },
  'POST /api/open-url': async (b) => {
    if (!/^https:\/\/[\w.-]+(\/[\w\-./?=&%#]*)?$/.test(b.url || '')) throw new Error('Invalid URL');
    execFile('explorer.exe', [b.url], () => {});
    return { ok: true };
  },
  'POST /api/projects-dir': async (b) => {
    if (b.path) { if (!fs.existsSync(b.path)) throw new Error('Folder not found'); settings.projectsDir = path.resolve(b.path); saveSettings(settings); }
    return { path: await projectsDir() };
  },
  'POST /api/set-main': async (b) => { rememberProject(b.root, { main: b.main }); return { ok: true }; },
  'POST /api/session': async (b) => { rememberProject(b.root, { sessionId: b.sessionId || null }); return { ok: true }; },
  'POST /api/compile': async (b) => {
    if (running.get(b.root)) throw new Error('A compile is already running.');
    running.set(b.root, true);
    try {
      if (!b.live) F.snapshot(b.root, 'Compiled ' + path.basename(b.main || '')); // live (auto) compiles would flood History
      return await compile(b.root, b.main, b.engine, ['pdf', 'docx', 'both', 'html'].includes(b.format) ? b.format : 'pdf');
    } finally { running.delete(b.root); }
  },
  // ---- History (snapshots of the project's text files)
  'POST /api/history': async (b) => ({ list: await F.historyList(b.root) }),
  'POST /api/history-file': async (b) => ({ content: await F.historyFile(b.root, b.id, b.path) }),
  'POST /api/history-files': async (b) => ({ files: await F.historyFiles(b.root, b.id) }),
  'POST /api/history-restore': async (b) => F.historyRestore(b.root, b.id, b.path || null),
  'POST /api/snapshot': async (b) => ({ snap: await F.snapshot(b.root, b.label || 'Saved by you') }),
  // ---- search in all project files
  'POST /api/search': async (b) => F.search(b.root, b.q, b),
  'POST /api/replace': async (b) => F.replaceAll(b.root, b.q, b.repl == null ? '' : String(b.repl), b),
  // ---- bibliography library (.bib file kept up to date by Zotero/Better BibTeX) and Zotero itself
  'POST /api/bib-search': async (b) => F.bibSearch(b.q),
  'POST /api/bib-add': async (b) => F.bibAdd(b.root, b.main, b.key),
  'POST /api/bib-library': async (b) => {
    if ('path' in b) {
      if (b.path && (!fs.existsSync(b.path) || !/\.bib$/i.test(b.path))) throw new Error('Choose a .bib file.');
      settings.bibLibrary = b.path || null; saveSettings(settings);
    }
    const entries = settings.bibLibrary ? (await F.libraryEntries()).length : 0;
    return { path: settings.bibLibrary || null, entries, zotero: await F.zoteroStatus(), candidates: F.findLibraryCandidates([]) };
  },
  'POST /api/clean': async (b) => {
    const dir = path.dirname(inside(b.root, b.main)); const base = path.basename(b.main, path.extname(b.main));
    const exts = ['.aux', '.log', '.out', '.toc', '.lof', '.lot', '.fls', '.synctex.gz', '.bbl', '.blg', '.bcf', '.run.xml', '.nav', '.snm', '.vrb', '.xdv', '.idx', '.ind', '.ilg'];
    let n = 0;
    for (const e of exts) { try { await fsp.unlink(path.join(dir, base + e)); n++; } catch {} }
    return { removed: n };
  },
  'POST /api/synctex-forward': async (b) => ({ result: await synctexForward(b.root, b.pdf, b.file, b.line, b.col) }),
  'POST /api/synctex-inverse': async (b) => ({ result: await synctexInverse(b.root, b.pdf, b.page, b.x, b.y) }),
  'POST /api/claude-stop': async (b) => { const c = claudeRuns.get(b.runId); if (c) killTree(c.pid); return { ok: true }; },
  'POST /api/reveal': async (b) => { execFile('explorer.exe', ['/select,', inside(b.root, b.path || '.')], () => {}); return { ok: true }; },
  // open the user guide in the PC's own PDF viewer
  'POST /api/guide-external': async () => { const g = guidePath(); if (!g) throw new Error('The user guide was not found.'); execFile('cmd.exe', ['/c', 'start', '', g], { windowsHide: true }, () => {}); return { ok: true }; },
  'POST /api/open-external': async (b) => { execFile('cmd.exe', ['/c', 'start', '', inside(b.root, b.path)], { windowsHide: true }, () => {}); return { ok: true }; },
};
// The PDF user guide: installed in <app>\docs, or in installer\guide when running from the source folder
function guidePath() {
  return [path.join(APP_DIR, 'docs', 'Folio-User-Guide.pdf'), path.join(APP_DIR, 'installer', 'guide', 'Folio-User-Guide.pdf')].find((f) => fs.existsSync(f)) || null;
}
// Which programs are installed (TeX engines, Pandoc, Quarto, R, Claude Code, Codex). Looking them up takes about a second
// (one `where` call each), so the answer is kept in tools.json: the next start uses it at once (if every program it names
// still exists) and checks again in the background, so a newly installed program shows up from the start after.
const TOOLS_FILE = path.join(DATA_DIR, 'tools.json');
let toolsCache = null, toolsLookup = null;
function lookupTools() {
  if (toolsLookup) return toolsLookup;
  toolsLookup = (async () => {
    const names = [...ENGINES, 'bibtex', 'biber', 'synctex'];
    const [paths, pandoc, t, claude, codex] = await Promise.all([Promise.all(names.map(which)), findPandoc(), findTools(which), which('claude'), which('codex')]);
    const engines = {};
    names.forEach((n, i) => { engines[n] = paths[i]; });
    Object.assign(engines, { pandoc, quarto: t.quarto, r: t.rscript, rstudio: t.rstudio });
    const out = { engines, claude, codex };
    try { fs.writeFileSync(TOOLS_FILE, JSON.stringify(out, null, 2)); } catch {}
    return out;
  })().finally(() => { toolsLookup = null; });
  return toolsLookup;
}
function useTools(t) {
  toolsCache = t;
  for (const e of ENGINES) if (t.engines[e]) whichMemo.set(e, t.engines[e]);   // compiling can skip its own `where` call
  return t;
}
async function detectTools() {
  if (toolsCache) return toolsCache;
  try {
    const t = JSON.parse(fs.readFileSync(TOOLS_FILE, 'utf8'));
    const all = [...Object.values(t.engines || {}), t.claude, t.codex].filter(Boolean);
    if (t.engines && all.every((p) => fs.existsSync(p))) {
      useTools(t);
      lookupTools().then(useTools, () => {});   // refresh quietly for next time
      return t;
    }
  } catch {}
  return useTools(await lookupTools());
}
detectTools().catch(() => {});   // start looking while the window is still opening

function serveStatic(res, file, cache = 'no-cache') {
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', 'text/plain');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': cache });
    res.end(data);
  });
}
const server = http.createServer(async (req, res) => {
  // Block DNS-rebinding / cross-site access: only localhost hosts, and API calls need the session token.
  const host = (req.headers.host || '').split(':')[0];
  if (!['127.0.0.1', 'localhost'].includes(host)) return send(res, 403, 'Forbidden', 'text/plain');
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  if (p === '/' || p === '/index.html') {
    // Versioned asset URLs, so an upgraded app never runs stale cached CSS/JS from an older version.
    const v = ['style.css', 'app.js'].map((f) => { try { return Math.round(fs.statSync(path.join(APP_DIR, 'public', f)).mtimeMs); } catch { return 0; } }).join('-');
    const html = fs.readFileSync(path.join(APP_DIR, 'public', 'index.html'), 'utf8').replace('__TOKEN__', TOKEN)
      .replace('href="style.css"', `href="style.css?v=${v}"`).replace('src="app.js"', `src="app.js?v=${v}"`)
      // versioned icon URLs too: the app window caches its title-bar icon by URL (it kept showing the old "TeX" icon)
      .replace(/(href|src)="icon\.(svg|ico)"/g, (m0, a, ext) => { let iv = 0; try { iv = Math.round(fs.statSync(path.join(APP_DIR, 'public', 'icon.' + ext)).mtimeMs); } catch {} return `${a}="icon.${ext}?v=${iv}"`; });
    return send(res, 200, html, 'text/html; charset=utf-8');
  }
  if (p.startsWith('/view/')) {
    const [, , key, ...parts] = p.split('/');
    const root = viewKeys.get(key);
    if (!root) return send(res, 404, 'Not found', 'text/plain');
    let abs;
    try { abs = inside(root, decodeURIComponent(parts.join('/'))); } catch { return send(res, 403, 'Forbidden', 'text/plain'); }
    return fs.readFile(abs, (err, data) => {
      if (err) return send(res, 404, 'Not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store',
        'Content-Security-Policy': 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox' });
      res.end(data);
    });
  }
  if (p.startsWith('/vendor/monaco/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'node_modules', 'monaco-editor', 'min'), p.slice('/vendor/monaco/'.length)), 'max-age=86400');
  if (p.startsWith('/vendor/pdfjs/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'node_modules', 'pdfjs-dist'), p.slice('/vendor/pdfjs/'.length)), 'max-age=86400');
  // equation preview: KaTeX (maths typesetting in the browser)
  if (p.startsWith('/vendor/katex/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'node_modules', 'katex', 'dist'), p.slice('/vendor/katex/'.length)), 'max-age=86400');
  // spell checking: Typo.js and the English (US / UK) Hunspell dictionaries
  if (p.startsWith('/vendor/typo/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'node_modules', 'typo-js'), p.slice('/vendor/typo/'.length)), 'max-age=86400');
  if (p.startsWith('/vendor/dict/en-US/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'node_modules', 'dictionary-en'), p.slice('/vendor/dict/en-US/'.length)), 'max-age=86400');
  if (p.startsWith('/vendor/dict/en-GB/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'node_modules', 'dictionary-en-gb'), p.slice('/vendor/dict/en-GB/'.length)), 'max-age=86400');
  if (!p.startsWith('/api/')) return serveStatic(res, safeJoin(path.join(APP_DIR, 'public'), p.slice(1)));

  const token = req.headers['x-token'] || url.searchParams.get('token');
  if (token !== TOKEN) return send(res, 401, { error: 'bad token' });
  if (p === '/api/guide') {
    const g = guidePath();
    if (!g) return send(res, 404, { error: 'The user guide was not found.' });
    return fs.readFile(g, (err, data) => err ? send(res, 404, { error: 'The user guide could not be read.' }) : send(res, 200, data, 'application/pdf'));
  }
  if (p === '/api/pdf') {
    try {
      const abs = inside(url.searchParams.get('root'), url.searchParams.get('path'));
      return fs.readFile(abs, (err, data) => err ? send(res, 404, { error: 'no pdf' }) : send(res, 200, data, 'application/pdf'));
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/alive') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write(': hi\n\n'); liveCount++; everLive = true;
    const t = setInterval(() => res.write(': k\n\n'), 20000);
    req.on('close', () => { clearInterval(t); liveCount--; lastLive = Date.now(); });
    return;
  }
  if (p === '/api/claude' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      // History: keep the state before Claude edits files, so any change can be compared and undone later
      if (body.mode !== 'ask' && body.root && fs.existsSync(body.root)) {
        const ask = String(body.prompt || '').split('</editor_context>').pop().trim().replace(/\s+/g, ' ');
        body.snapLabel = ask.length > 60 ? ask.slice(0, 57) + '…' : ask;
        await F.snapshot(body.root, `Before ${body.provider === 'codex' ? 'Codex' : 'Claude'}: “${body.snapLabel}”`);
        // the newest snapshot now equals the files as they are before Claude starts: the UI compares against it for review
        try { const hl = await F.historyList(body.root); body.baseId = hl.length ? hl[0].id : null; } catch {}
      }
      return body.provider === 'codex' ? await startCodex(res, body) : await startClaude(res, body);
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (p === '/api/upload' && req.method === 'POST') {
    try { return send(res, 200, await saveUpload(req, url.searchParams.get('root'), url.searchParams.get('name'), url.searchParams.get('dir') || 'attachments')); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }
  const handler = routes[`${req.method} ${p}`];
  if (!handler) return send(res, 404, { error: 'unknown route' });
  try { send(res, 200, await handler(req.method === 'POST' ? await readBody(req) : {})); }
  catch (e) { send(res, 400, { error: e.message }); }
});
function safeJoin(base, rel) {
  const abs = path.resolve(base, decodeURIComponent(rel));
  return abs.startsWith(path.resolve(base)) ? abs : path.join(base, '__invalid__');
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log('Already running on port ' + PORT); process.exit(3); }
  throw e;
});
server.listen(PORT, '127.0.0.1', () => console.log(`Folio running at http://localhost:${PORT}`));
