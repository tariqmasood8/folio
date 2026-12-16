// Folio: Markdown (.md), Quarto (.qmd) and R Markdown (.Rmd) documents.
//  - .qmd / .md: rendered with Quarto (runs R/Python code chunks). PDFs use the TeX on PATH (MiKTeX), not TinyTeX:
//    `-M latex-tinytex:false`. An outdated TinyTeX can't install packages, while MiKTeX installs them on the fly.
//  - .Rmd: rendered with rmarkdown::render() in the user's R, the same as RStudio's Knit button.
//  - .md without Quarto: plain Pandoc.
'use strict';
const fs = require('fs');
const path = require('path');

const DOC_RE = /\.(qmd|rmd|md|markdown)$/i;
const isDoc = (p) => DOC_RE.test(p || '');

let toolCache = null;
async function findTools(which) {
  if (toolCache) return toolCache;
  const pf = process.env.ProgramFiles || 'C:\\Program Files', la = process.env.LOCALAPPDATA || '';
  const first = (list) => list.find((c) => c && fs.existsSync(c)) || null;
  // `where` may list quarto.cmd before quarto.exe; Node can't spawn .cmd/.bat directly, so prefer the .exe
  const exe = (p) => (p && /\.(cmd|bat)$/i.test(p) && fs.existsSync(p.replace(/\.(cmd|bat)$/i, '.exe')) ? p.replace(/\.(cmd|bat)$/i, '.exe') : p && /\.(cmd|bat)$/i.test(p) ? null : p);
  const quarto = first([exe(await which('quarto')), path.join(pf, 'Quarto', 'bin', 'quarto.exe'), path.join(la, 'Programs', 'Quarto', 'bin', 'quarto.exe'),
    path.join(pf, 'RStudio', 'resources', 'app', 'bin', 'quarto', 'bin', 'quarto.exe')]);
  // newest R under Program Files (R is often not on PATH)
  let rscript = exe(await which('Rscript'));
  if (!rscript) {
    for (const base of [path.join(pf, 'R'), path.join(la, 'Programs', 'R')]) {
      try {
        const vers = fs.readdirSync(base).filter((d) => /^R-\d/.test(d)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const v of vers) { const x = path.join(base, v, 'bin', 'Rscript.exe'); if (fs.existsSync(x)) { rscript = x; break; } }
      } catch {}
      if (rscript) break;
    }
  }
  const rstudio = first([path.join(pf, 'RStudio', 'rstudio.exe'), path.join(pf, 'RStudio', 'bin', 'rstudio.exe'), path.join(la, 'Programs', 'RStudio', 'rstudio.exe')]);
  return (toolCache = { quarto, rscript, rstudio });
}

// the YAML front matter (very small reader: we only need a few keys)
function frontMatter(src) {
  const m = src.match(/^\uFEFF?---\s*\r?\n([\s\S]*?)\r?\n(---|\.\.\.)\s*(\r?\n|$)/);
  return m ? m[1] : '';
}
// output format names listed under `output:` in an R Markdown header, e.g. bookdown::pdf_document2
function rmdOutputs(yaml) {
  const out = [];
  const m = yaml.match(/^output[ \t]*:[ \t]*(.*)$/m);
  if (!m) return out;
  if (m[1].trim()) { out.push(m[1].trim().replace(/['"]/g, '')); return out; }
  const after = yaml.slice(m.index + m[0].length).split(/\r?\n/);
  let indent = null; // only keys at the first indentation level are format names
  for (const line of after) {
    if (/^\S/.test(line)) break;
    const k = line.match(/^(\s+)([A-Za-z][\w.]*(?:::[\w.]+)?)[ \t]*:/); // e.g. pdf_document, bookdown::pdf_document2
    if (!k) continue;
    if (indent === null) indent = k[1].length;
    if (k[1].length === indent) out.push(k[2]);
  }
  return out;
}

// knitr / R / Quarto / Pandoc messages -> problem items with line numbers in the source document
function parseRenderOutput(out, fileRel, srcName) {
  const items = [];
  const lines = out.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    // knitr: "Quitting from lines 12-15 [label] (file.qmd)" or "Quitting from file.qmd:12-15 [label]"
    let m = L.match(/Quitting from lines (\d+)-?(\d+)?/) || L.match(/Quitting from [^:]+:(\d+)-?(\d+)?/);
    if (m) {
      let msg = '';
      for (let j = i + 1; j < Math.min(lines.length, i + 12); j++) {
        const t = lines[j].trim();
        if (!t || /^~+$|^-+$/.test(t) || /^Backtrace:|^Execution halted|^\s*▆/.test(t)) { if (msg) break; continue; }
        msg += (msg ? ' ' : '') + t.replace(/^Caused by error.*?:/, '');
        if (msg.length > 300) break;
      }
      const prev = lines.slice(Math.max(0, i - 6), i).reverse().find((t) => /^Error|^! /.test(t.trim()));
      items.push({ type: 'error', file: fileRel, line: Number(m[1]), message: 'R code chunk failed: ' + (msg || (prev || '').trim() || 'see the log') });
      continue;
    }
    if (/^ERROR:/.test(L)) { items.push({ type: 'error', file: fileRel, line: null, message: L.replace(/^ERROR:\s*/, '') + (lines[i + 1] && /^\s+\S/.test(lines[i + 1]) ? ' ' + lines[i + 1].trim() : '') }); continue; }
    if (/^Error in |^Error: /.test(L) && !items.some((x) => x.message.includes(L.trim().slice(0, 40)))) { items.push({ type: 'error', file: fileRel, line: null, message: L.trim() + (lines[i + 1] && /^\s+\S/.test(lines[i + 1]) ? ' ' + lines[i + 1].trim() : '') }); continue; }
    m = L.match(/^! (.*)$/);
    if (m && !/Emergency stop|==> Fatal error/.test(m[1])) { items.push({ type: 'error', file: fileRel, line: null, message: 'LaTeX: ' + m[1] }); continue; }
    m = L.match(/^\[WARNING\]\s*(.*)$/) || L.match(/^WARN(?:ING)?:\s*(.*)$/);
    if (m && !/Deprecated|highlight-style/i.test(m[1])) items.push({ type: 'warning', file: fileRel, line: null, message: m[1] });
    m = L.match(/^Warning message|^Warning in (.*)$/);
    if (m && lines[i + 1]) items.push({ type: 'warning', file: fileRel, line: null, message: 'R: ' + (m[1] ? m[1] + ' ' : '') + lines[i + 1].trim() });
  }
  // newer R prints errors as "! message" like LaTeX does: drop those copies of an R chunk error
  const rMsgs = items.filter((x) => x.line).map((x) => x.message);
  return items.filter((x) => !(x.message.startsWith('LaTeX: ') && rMsgs.some((r) => r.includes(x.message.slice(7).trim()))));
}

// format: 'pdf' | 'docx' | 'html'
async function renderOnce(o, format) {
  const { mainAbs, run, tools } = o;
  const dir = path.dirname(mainAbs), name = path.basename(mainAbs);
  const ext = path.extname(name).toLowerCase();
  const src = fs.readFileSync(mainAbs, 'utf8');
  const yaml = frontMatter(src);
  let cmd, args, engine;
  if (ext === '.rmd' && tools.rscript) {
    engine = 'R Markdown';
    const outs = rmdOutputs(yaml);
    const want = { pdf: /pdf|latex|beamer/i, docx: /word|docx/i, html: /html/i }[format];
    const fmt = outs.find((x) => want.test(x)) || { pdf: 'pdf_document', docx: 'word_document', html: 'html_document' }[format];
    const opts = [];
    if (format === 'docx' && o.refDoc && !/reference_docx/.test(yaml)) opts.push(`reference_docx = ${JSON.stringify(o.refDoc.replace(/\\/g, '/'))}`);
    const code = `rmarkdown::render(${JSON.stringify(name)}, output_format = ${JSON.stringify(fmt)}${opts.length ? `, output_options = list(${opts.join(', ')})` : ''}, encoding = "UTF-8")`;
    // a script file avoids Windows command-line quoting problems with Rscript -e
    const script = path.join(dir, '.latexstudio', 'render.R');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    // Use the TeX on PATH (MiKTeX, which installs missing packages itself) instead of switching to TinyTeX, whose
    // package installer stops working once its TeX Live year is out of date. Only affects renders started here.
    const pre = 'options(tinytex.tlmgr.path = "")\n';
    fs.writeFileSync(script, pre + code + '\n', 'utf8');
    cmd = tools.rscript; args = ['--no-save', '--no-restore', script];
  } else if (tools.quarto) {
    engine = 'Quarto';
    args = ['render', name, '--to', format];
    if (format === 'pdf') args.push('-M', 'latex-tinytex:false');
    if (format === 'docx' && o.refDoc && !/reference-doc/.test(yaml)) args.push('--reference-doc', o.refDoc);
    cmd = tools.quarto;
  } else if (ext === '.md' || ext === '.markdown') {
    engine = 'Pandoc';
    const out = name.replace(/\.[^.]+$/, '.' + format);
    args = [name, '-s', '-o', out, '--citeproc', '--resource-path=.'];
    if (format === 'pdf') args.push('--pdf-engine=' + (o.engine === 'pdflatex' ? 'xelatex' : o.engine || 'xelatex'));
    if (format === 'docx' && o.refDoc) args.push('--reference-doc=' + o.refDoc);
    if (format === 'html') args.push('--embed-resources', '--mathjax');
    cmd = o.pandoc;
    if (!cmd) return { ok: false, engine, items: [{ type: 'error', message: 'Pandoc was not found.' }], log: '' };
  } else {
    const what = ext === '.rmd' ? 'R (Rscript) was not found. Install R from https://cran.r-project.org/' : 'Quarto was not found. Install it from https://quarto.org/docs/get-started/';
    return { ok: false, engine: ext === '.rmd' ? 'R Markdown' : 'Quarto', items: [{ type: 'error', message: what }], log: what };
  }
  const t0 = Date.now();
  // Quarto/knitr need R on PATH even when it isn't installed there
  const env = Object.assign({}, process.env);
  const pathKey = Object.keys(env).find((k) => /^path$/i.test(k)) || 'PATH'; // Windows names it "Path"
  if (tools.rscript) env[pathKey] = path.dirname(tools.rscript) + path.delimiter + (env[pathKey] || '');
  const r = await run(cmd, args, { cwd: dir, timeout: 1800000, env });
  const out = r.out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  // where did the output go? ("Output created: x.pdf")
  const created = [...out.matchAll(/Output created:\s*(.+?)\s*$/gm)].map((m) => m[1]).pop();
  let file = created ? path.resolve(dir, created) : path.join(dir, name.replace(/\.[^.]+$/, '.' + format));
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch {}
  const fresh = mtime >= t0 - 2000;
  const items = parseRenderOutput(out, o.mainRel, name);
  if (!fresh && !items.some((x) => x.type === 'error')) {
    // LaTeX failures leave a .log next to the document
    const log = path.join(dir, name.replace(/\.[^.]+$/, '.log'));
    let tex = '';
    try { if (fs.statSync(log).mtimeMs >= t0 - 2000) tex = fs.readFileSync(log, 'latin1'); } catch {}
    for (const m of tex.matchAll(/^! (.*)$/gm)) if (!/Emergency stop|Fatal error/.test(m[1])) items.push({ type: 'error', file: o.mainRel, line: null, message: 'LaTeX: ' + m[1] });
    if (!items.some((x) => x.type === 'error')) {
      const locked = /permission denied|being used|resource busy|withBinaryFile/i.test(out);
      items.push({ type: 'error', file: o.mainRel, line: null, message: locked ? `${path.basename(file)} is open in another program (Word?). Close it and compile again.` : `${engine} did not produce the ${format.toUpperCase()} file. See the log.` });
    }
  }
  return {
    ok: fresh && !items.some((x) => x.type === 'error'), engine, items, file: fresh || mtime ? file : null, mtime,
    log: `${path.basename(cmd)} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}\n\n${out.trim()}`,
  };
}

async function renderDoc(o) {
  // o: { root, mainRel, mainAbs, format: pdf|docx|both|html, run, which, pandoc, refDoc, engine }
  const tools = await findTools(o.which);
  const formats = o.format === 'both' ? ['pdf', 'docx'] : [o.format === 'html' || o.format === 'docx' ? o.format : 'pdf'];
  const res = { ok: true, engine: null, steps: [], items: [], log: '', pdf: null, pdfMtime: 0 };
  const rel = (f) => path.relative(o.root, f).replace(/\\/g, '/');
  for (const f of formats) {
    const r = await renderOnce({ ...o, tools }, f);
    res.engine = r.engine; res.steps.push(`${r.engine} → ${f.toUpperCase()}`);
    res.items.push(...r.items); res.ok = res.ok && r.ok;
    res.log += (res.log ? '\n\n' : '') + `===== ${r.engine} (${f}) =====\n` + r.log;
    if (r.file && r.mtime) {
      if (f === 'pdf') { res.pdf = rel(r.file); res.pdfMtime = r.mtime; }
      if (f === 'docx') { res.docx = rel(r.file); res.docxMtime = r.mtime; }
      if (f === 'html') { res.html = rel(r.file); res.htmlMtime = r.mtime; }
    }
  }
  return res;
}

const DOC_TEMPLATES = {
  quarto: { file: 'main.qmd', text: `---
title: "TITLE"
author: "Your Name"
date: today
format:
  pdf:
    number-sections: true
  docx: default
  html:
    toc: true
bibliography: references.bib
---

## Introduction

Write here. Cite like this [@example2024]. Refer to @fig-example and @tbl-example.

\`\`\`{r}
#| label: fig-example
#| fig-cap: "An example figure"
#| echo: false
plot(cars, pch = 19, col = "steelblue")
\`\`\`

\`\`\`{r}
#| label: tbl-example
#| tbl-cap: "An example regression"
#| echo: false
m <- lm(dist ~ speed, data = cars)
knitr::kable(round(summary(m)$coefficients, 3))
\`\`\`

The estimated slope is \`r round(coef(m)[2], 2)\`.

$$
y_i = \\beta_0 + \\beta_1 x_i + \\varepsilon_i
$$ {#eq-model}

## References
` },
  rmarkdown: { file: 'main.Rmd', text: `---
title: "TITLE"
author: "Your Name"
date: "\`r Sys.Date()\`"
output:
  pdf_document:
    number_sections: true
  word_document: default
  html_document:
    toc: true
bibliography: references.bib
---

\`\`\`{r setup, include=FALSE}
knitr::opts_chunk$set(echo = FALSE, message = FALSE, warning = FALSE)
\`\`\`

# Introduction

Write here. Cite like this [@example2024].

\`\`\`{r example-plot, fig.cap="An example figure"}
plot(cars, pch = 19, col = "steelblue")
\`\`\`

\`\`\`{r}
m <- lm(dist ~ speed, data = cars)
knitr::kable(round(summary(m)$coefficients, 3), caption = "An example regression")
\`\`\`

The estimated slope is \`r round(coef(m)[2], 2)\`.

# References
` },
  markdown: { file: 'main.md', text: `---
title: "TITLE"
author: "Your Name"
bibliography: references.bib
---

# Introduction

Write in **Markdown**. Equations work too: $E = mc^2$, and cite like this [@example2024].

# References
` },
};

module.exports = { isDoc, renderDoc, findTools, DOC_TEMPLATES, frontMatter };
