# Folio

A writing studio for LaTeX, Markdown, Quarto and R Markdown, with Claude built in.

**Developed by Dr. Tariq Masood, Aligarh Muslim University, Aligarh.**

A desktop LaTeX editor that uses the TeX engines already installed on this PC (MiKTeX)
and the Claude Code CLI you're already signed in to. No API key is needed.

## Download
Windows 10/11. Get **Folio-Setup-1.2.2.exe** and the two PDF guides (*Installation Guide*, *User Guide*) from the
[Releases page](https://github.com/tariqmasood8/folio/releases/latest), then follow the Installation Guide.
- Needs [MiKTeX](https://miktex.org) for LaTeX. Optional: [Pandoc](https://pandoc.org) (Word output), Quarto / R, and
  [Claude Code](https://claude.com/claude-code) (paid Claude plan or Anthropic Console account) or the OpenAI Codex CLI for the assistant.
- The installer is not code-signed, so Windows SmartScreen may say "Windows protected your PC": click *More info* → *Run anyway*.
- Installs per user, without administrator rights. Free software under the MIT License.

## Start it
- Double-click **Folio** on the Desktop (or in the Start menu), or
- right-click any `.tex`, `.qmd`, `.Rmd` or `.md` file and choose **Open with Folio** (on Windows 11, look under *Show more options*), or
- drag a file onto `Folio.vbs`.

The window is a standalone Edge app window. Closing it also stops the background server.
Start-up is quick because Folio remembers which programs are installed (`tools.json`) and the screen size (`screen.json`) in its settings
folder, and checks them again in the background.

**Sleep / hibernate:** while the laptop sleeps, Windows may cut the window's connection to Folio's background server. The server no longer
quits when that happens: it only quits once no Folio window exists. After waking, the window reconnects by itself (a small "Reconnecting…"
banner shows if it takes a moment). A Claude reply that was running when the laptop went to sleep stops; send the message again.

## Start page (All projects)
The app opens on a list of all your projects, with a preview of each PDF's first page. You can search, sort by name or
last modified, and switch between list and grid view.
- **New ⌄** creates a project in one step. Choose *Blank project*, *Article*, *Research paper* (abstract, JEL codes,
  bibliography) or *Presentation* (Beamer), then type a name. Research templates come with `figures` and `tables` folders for your Stata/R output. New projects are saved in
  `Documents\Folio Projects` (click the folder path at the bottom left to change it).
- **Import ⌄** opens an existing `.tex` file or project folder from anywhere.
- The **⋯** button on a project can show it in its folder, **rename** it (this renames its folder), **export** it as a .zip
  (to Downloads or any folder), **delete** it (the whole folder goes to the Recycle Bin) or remove it from the list.
  Removing it from the list does not delete any files.
- **Google Drive:** with Google Drive for desktop installed and signed in, click *Save new projects in Google Drive* in
  the Google Drive box. Projects then sync to every computer signed in to the same Google account. Use **⋯ → Copy to
  Google Drive** for existing projects. Saved Claude chats stay on each computer.
- At the bottom left, one line says whether Folio found every program it uses (LaTeX, BibTeX/Biber, Pandoc, Quarto, R, RStudio,
  Claude Code, Codex); a missing one is named in red. Click the line for the full list.
- To come back to the start page from a project, click **All projects** at the top left (or use the project menu).
  Press **Esc** to return to the open project.

## Layout
A **menu bar** runs along the top: sidebar button, *All projects*, **File · Edit · Insert · View · Tools · Help**, the project name and a
**Settings** gear (one window with every setting). **View → Layout** switches between editor and PDF, editor only, PDF only, or the PDF
in a separate window (for a second screen). The moon button at the bottom left switches between the light theme (navy menu
bar, slate-blue panels, white editor and PDF pages) and the dark theme.

| Area | What it does |
|---|---|
| **Left sidebar** | Project switcher (recent projects, open file or folder, new project). **Files**: right-click a file and choose *Set as main file* for multi-file projects. **Chats**: your saved Claude conversations for this project, with *New chat* and *Delete all chats* buttons (Folio reopens the chat you had open, or a new empty chat if you had started one). The bin icon in the Claude panel clears the open chat. **Outline**: the sections of the open file; click one to jump to it. `Ctrl+\` hides the sidebar |
| **Middle: editor** | LaTeX highlighting, autocomplete for `\commands`, `\begin{…}`, `\ref{…}` (your labels) and `\cite{…}` (your .bib keys). Errors are underlined, and unclosed `{`, `\begin` and `$` are underlined while you type. Above the text: a **formatting toolbar** (heading style, bold, italic, maths, equation, symbols, reference, citation, figure, table, lists) and the cursor's place (file › section › subsection). A formula previews above itself while the cursor is in it |
| **Middle: Claude** (under the editor) | Chat that sees your open file, your selection and your compile errors. Choose **Edit** or **Ask** mode next to the input box; type **/model** (or click the model name beside it) to pick the model and effort. In Edit mode Claude changes files directly; changed lines are highlighted and **Ctrl+Z** undoes them. Drag the divider to resize, or collapse the conversation with the ⌄ button |
| **Right: PDF** | **Compile** button with a ⌄ menu (Compile all documents, engine, compile on save, delete auxiliary files). One **tab per PDF** above the viewer. The **errors/Logs** button shows problems; click one to jump to its line, or use **Fix with Claude**. **Save PDF** saves into your working folder. Select text in the PDF and **Ctrl+C** copies it; **double-click** jumps to the source; **Ctrl+J** (or the → arrow on the divider) jumps from the cursor to the PDF; the ← arrow goes back to the source. The floating bar has zoom (Fit width, Fit page, %), a page box to type a page number, and full screen. Problems are grouped (errors, warnings, layout) with a plain-English *What this means* |

## Shortcuts
`Ctrl+S` save (and compile if *Compile on save* is on) · `Ctrl+Enter` compile · `Ctrl+Shift+Enter` compile all documents · `Ctrl+L` ask Claude ·
`Ctrl+J` show in PDF · `Ctrl+P` print the PDF · `Ctrl+O` open file · `Ctrl+B` / `Ctrl+I` bold / italic · `Ctrl+/` comment line · `Ctrl+\` sidebar ·
`Ctrl+Shift+F` search (and replace) in all files · `Ctrl+Shift+C` insert citation · `Ctrl+V` cells from Excel/Word become a table · `F1` User Guide. In the message box: `/model`, `/effort`, `/usage`.

## Compiling
**Compile builds the file shown in the editor** (the tab you are on), so a project can hold several documents (`paper.tex`, `slides.tex`, …) and each
compiles on its own, and the PDF pane follows the tab you switch to. If the open file is only a part (a chapter pulled in with `\input`, a `.bib`, a `.sty`),
Folio compiles the file named in its `% !TEX root = main.tex` line, otherwise the project's **main file** (right-click → *Set as main file*).

**Several documents in one project:** *Compile all documents* in the Compile ⌄ menu (**Ctrl+Shift+Enter**) compiles every `.tex` file
that has `\documentclass`, one after the other. Each PDF gets its own **tab above the PDF** (a green dot = compiled without errors, red = errors:
open that tab, then *Logs*). Click a tab to switch; each tab keeps its scroll position, and × closes it. When a project opens, every document that
already has a PDF gets a tab.

**Speed:** BibTeX/Biber and the extra LaTeX passes after them only run when your citations or `.bib` files changed since the last run, and extra passes stop as
soon as the cross-references stop changing. An ordinary recompile is a single pass (for example 6.7 s → 2.9 s on a real paper), and a full clean build still
resolves everything. For quicker feedback while writing, turn on *Compile automatically while I type*.

The engine (pdfLaTeX / XeLaTeX / LuaLaTeX) comes from the Compile button's ⌄ menu, or from a magic comment
`% !TEX program = xelatex`. BibTeX/Biber and extra passes run automatically when they're needed. MiKTeX installs
missing packages on the fly.

## Choosing Claude or Codex
Under the editor there is an assistant box: **Claude** (Claude Code CLI) or **Codex** (OpenAI Codex CLI).
Your choice is remembered. Codex needs `npm install -g @openai/codex` and one sign-in (run `codex` once in a terminal).
There are no model or effort drop-downs. As in a terminal, type **/model** in the message box (or click the model name next to the assistant box):
it lists the models of the active assistant (for Codex, the ones your account offers, read from `codex debug models`; *Other…* accepts any model name),
then the effort levels that model supports (Claude: Low to Max, passed as `--effort`). **/effort** changes only the effort, and `/model opus` or `/effort high`
set them directly. *Default* uses your own Claude Code / Codex settings.

**Tokens used (as in the terminal):** while the assistant works, the panel header shows the time and the tokens written so far
(`12s · ↓ 1.2k tokens`). Under each reply a grey line shows how full the model's context is and the tokens written (`context 4% · 296 tokens
written`; point at it for details: tokens read, new vs. cached, thinking tokens, the price at API rates). The header shows the open chat
(`15% context · 41k written`); click it or type **/usage** for the chat summary, including the total tokens read (often millions, because
every step re-reads the conversation, mostly from cache) and your Claude plan's 5-hour and weekly limits (Folio also warns when Claude reports a limit is nearly used up). Codex reports
tokens but not plan limits. Edit/Ask, History snapshots, the review card
and the automatic reload all work the same. A chat continues with the assistant that started it; switching assistant
starts a fresh session (the visible conversation stays).

## Files panel: export, rename, delete
- The ⤓ button next to the project name exports the **whole project**: a .zip (to Downloads or any folder), the latest
  PDF / Word / HTML, or show the folder. Right-clicking empty space in the file list offers the same.
- Right-click a file (or folder): **Rename** (also F2 for the open file), **Duplicate**, **Export a copy** (Downloads or
  any folder), **Delete**, plus the existing Open, Set as main file, New file, Show in Explorer and Ask Claude.
- Delete moves the item to the **Recycle Bin** (and saves a History snapshot first). Renaming updates open tabs and the
  main file automatically.

## Automatic compile, reviewing Claude's edits, Word citations
- **Compile automatically while I type** (Compile ⌄ menu, off by default): Folio saves and recompiles about 3 seconds
  after you stop typing. The PDF keeps its scroll position. It only makes the PDF (Word export stays on the Compile
  button) and does not add History snapshots.
- **Review Claude's edits:** after Claude edits files, a card under its reply lists the changed files. *Review changes*
  opens a before/after view where you step through each change and choose **Undo this change**, **Undo all in this
  file** or **Keep & close**. *Undo all* on the card puts every file back as it was before that request, and *Keep all*
  dismisses the card.
- **Word citations** (Compile ⌄ menu, shown when Word output is on): *match the bibliography style* (default: the PDF's
  own reference list and citation format, see *Word (.docx) output*), author–year, or numbered [1].

## Writing tools
- **Paste from Excel or Word**: copied cells become a LaTeX table (booktabs rules if the document loads booktabs; special characters
  escaped; inside a `tabular` only the rows). Text from Word / Google Docs keeps bold, italics, lists and headings. The message offers
  *Paste as plain text instead*. The table button (or Insert → Table…) inserts an empty table of the size you pick.
- **Symbols**: Ω on the toolbar (Insert → Symbol…) opens a searchable palette of Greek letters, operators, relations, arrows and accents.
- **Replace in all files**: under the search box; asks first, changes only document files, and saves a History snapshot before and after.
- **Spell check** (Edit menu): possible mistakes get a blue underline. Right-click → *Spelling suggestions…* or
  **Ctrl+.** to fix, or *Add to dictionary*. English (UK) or (US). LaTeX commands, maths, code, labels and citations
  are ignored.
- **Word count**: the "… words" button above the editor counts the whole document (including `\input` files). Click
  it for abstract words, characters, pages, figures, tables, equations, footnotes and works cited. When text is
  selected it shows "selected of total".
- **History** (sidebar tab): Folio saves a snapshot of your text files when you open the project, compile, and
  before and after Claude edits; *Save a snapshot now* adds your own. Click a file to **compare** it with today's
  version, then *Restore this version*. *Restore all* goes back completely, and a restore can itself be undone.
- **Search in all files**: the magnifier in the sidebar, or **Ctrl+Shift+F**. Supports match case, whole word and
  regular expressions; click a result to jump to it.
- **Citations from your library**: **Ctrl+Shift+C** (or Tools → *Insert citation from library…*) searches your
  references and inserts `\citet{…}` / `[@…]`.
  - Sources: your project's .bib, a **library .bib file** (Zotero → File → Export Library → Better BibTeX, tick
    "Keep updated"), and **Zotero itself** while it's open (in Zotero, Settings → Advanced → tick "Allow other
    applications on this computer to communicate with Zotero").
  - Picking a reference that isn't in the project copies its entry into the project's .bib automatically.
  - `\cite{` and `@` autocompletion suggest library entries too.
- **Paste a picture into the document**: copy a screenshot or chart and press Ctrl+V in the editor (or drag an image
  in). It's saved in `figures/` and inserted as a figure (LaTeX) or image (Markdown/Quarto), with the caption ready
  to type.
- **Templates** (New ⌄ → Journal & academic): Elsevier article (elsarticle), Economics working paper (AER style, JEL),
  Thesis/dissertation, Response to referees, Cover letter to the editor.
- **Claude panel layout:** below the editor (drag its header to resize; the size is kept as a share of the window) or
  **in its own column** (the ⫽ button in the Claude header, or Tools → *Claude in its own column*); drag the column
  edge to set its width.

## The assistant reads your whole folder
Whatever is in the project folder is the assistant's working library: papers (PDF), Word files, data (CSV, Excel, Stata, R), and
images or graphs. Ask things like *"write a literature review from the papers in this folder"*, *"compare the results in my
tables"* or *"what does the chart in figures/ show?"*.
- When you open a folder, Folio makes a **catalogue** (`.latexstudio/library/INDEX.md`: every file, its pages and its opening
  words) and a **plain-text copy of every PDF and Word file** with page marks. The assistant reads the catalogue first, searches the
  texts, and reads the relevant papers (all of them for a review of "all papers"). It is told to name the file and page for each statement.
- It only converts new or changed files, so a folder of 100 papers takes a minute the first time and seconds after that. The chat
  shows "Reading … files in the folder" while it works.
- Scanned PDFs without a text layer are flagged in the catalogue; the assistant looks at them as images instead.
  Old `.doc` files should be saved as `.docx`. Excel/Stata/R files are read through R (Rscript).
- **Writing in one folder, sources in others:** open your *Writing* folder as the project (that is where compiling, History and the
  assistant's edits happen), and let the assistant also read the folders next to it, such as *Literature*, *Data* and *Results*.
  When you open a project, Folio offers to include the neighbouring folders. You can change it any time with the **📁 Reference folders** button under the editor (also in the project-name menu, the Files
  right-click menu and the + menu): add a folder such as *Literature* later, remove one, or add the folder above. The assistant treats these folders as read-only sources
  and cites them by full path; it only changes them if you explicitly ask.
- A big literature is slow and uses a lot of the model's allowance, so for 100 papers it helps to name a topic or a sub-folder.

## Giving files to Claude
Click 📎 in the message box (or **+ → Attach files or images…**), drag files onto the Claude panel, or paste a
screenshot with **Ctrl+V**. Attached files appear as chips above the message; × removes one.
- Files are saved in the project's `attachments` folder, so pictures can also go straight into your document
  (`\includegraphics{attachments/chart.png}`).
- Claude reads images, PDFs, text, CSV and Word files (Word files are converted to text automatically).

## Selecting text in the PDF
Drag over the PDF to select text and press **Ctrl+C** to copy it (for example a sentence to quote or a number from a table). Double-clicking
still jumps to the source line.

## Save PDF
**Save PDF** above the PDF saves the PDF shown into your working folder, i.e. the folder of its `.tex` file (where compiling already puts it), and
offers *Show in folder*. Right-click **Save PDF** to choose another folder for this project (remembered; later saves go there), to save all
open PDF tabs at once, or to go back to saving next to the `.tex` file.

## Downloading and printing
The ⤓ button above the PDF opens the download menu:
- **PDF, Word and HTML outputs:** download to your Downloads folder, save a copy anywhere, print (also **Ctrl+P**), or
  open in your PDF viewer, Word or web browser.
- **The whole project:** download it as a **.zip** (sources, figures and outputs, without LaTeX temp files), e.g. to
  send to a co-author.

## Markdown, Quarto and R Markdown
Open or create `.md`, `.qmd` (Quarto) or `.Rmd` (R Markdown) files just like `.tex` files. New projects can start from
a Quarto, R Markdown or Markdown template (**New ⌄**).
- **Compile** renders them with your own **Quarto** and **R** (R code chunks run in your R). Output can be **PDF**,
  **Word**, **PDF + Word** or **HTML**; HTML is shown in the right-hand pane.
- If an R code chunk fails, the error links to the chunk's line in your document.
- Typing `@` suggests citation keys from your `.bib` files and Quarto labels (`@fig-…`, `@tbl-…`, `@eq-…`). The
  Outline shows your `#` headings.
- The **RStudio** button opens the project in RStudio (its `.Rproj` if there is one).
- PDFs are made with MiKTeX (missing LaTeX packages install automatically), not with the older TinyTeX on this PC.

## Word (.docx) output
Open the **Compile ⌄** menu and choose **Output**: *PDF*, *Word (.docx)* or *PDF + Word*. The Compile button shows the
current choice (PDF / DOCX / PDF+DOCX). Each project remembers its own choice. The Word file is saved next to your main `.tex` file (e.g. `CV.docx`), and a bar
above the PDF lets you open it in Word or show it in its folder.

- The conversion uses **Pandoc** (already installed here; RStudio/Quarto also include it). It produces an *editable*
  Word document: real headings, lists, tables, images, Word equations, footnotes, and your reference list.
- Folio adds:
  - section, equation, figure and table numbers like the PDF (including appendix "A1" numbering; in a thesis or book with
    chapters, figures, tables and equations are numbered by chapter: Figure 2.1, Table 5.3, (3.4));
  - `\ref`, `\eqref`, `\autoref` and `\cref` turned into those numbers;
  - PDF/EPS figures converted to images Word can show;
  - **the same reference list and citations as the PDF**: your own `thebibliography`, or the list BibTeX made with your
    `\bibliographystyle` (the `.bbl` of the last PDF compile). Citations are written as natbib prints them, with your
    package options (round/square brackets, numbers, sort&compress), also for economics styles such as `aer` ("2007a,b");
    `\today` gives the same date as the PDF. Compile the PDF first, or choose *PDF + Word*.
    Without a PDF compile, after adding new citations, or with biblatex, the list is formatted from the `.bib` instead
    (Folio says so in the problems list);
  - **regression tables as real Word tables**: `\multicolumn` panel headings, `\cmidrule`, `\addlinespace`, `\resizebox`,
    threeparttable notes; stars become superscript text and `$-$` a minus sign. Tables with 7 or more columns get the
    full page width and a 9 pt (from 9 columns 8 pt) font;
  - text inside a figure after the picture (e.g. an "Alt text: ..." line a journal asks for) placed below the caption
    in small type; an "Alt text:" line also becomes the picture's own Word alt text;
  - TikZ/pgfplots drawings, and any table that still can't be converted, rendered with your own LaTeX as sharp images,
    keeping their captions;
  - table notes (*Notes:*, *Source:*, threeparttable notes) in small single-spaced type (Word style "Table Note");
  - **the PDF's page layout**: font size from `\documentclass` (10/11/12 pt), line spacing (`\onehalfspacing`, `\doublespacing`,
    `\setstretch`, `\linespread`; set so the lines are as far apart as in the PDF, e.g. 1.3 in Word for `\onehalfspacing`),
    indented paragraphs (`\parindent`, none after headings) or a gap between paragraphs (`parskip`), and margins/paper from `geometry`.
    A project's own `reference.docx` switches this off;
  - an academic Word style (Times New Roman, booktabs-like tables, A4).
  - **Beamer presentations** become a handout-style document: each slide's title is a heading, followed by its text, lists,
    blocks (bold title line) and equations. The title slide and an outline slide are left out (Word shows the title at the top),
    as are speaker notes; overlays (`\pause`, `<2->`, `\only`) are ignored, so every step of a slide is shown.
  - **framed boxes** (`tcolorbox`, your own `\newtcolorbox` boxes such as a "Tip" or "Note" box, `mdframed`, `framed`) become their
    title in bold followed by their text; `\endnote`s become Word footnotes; `enumitem` lists (incl. `\newlist`) and labels such as
    `label=(\alph*)` are kept; a `titlepage` keeps its text. Layout-only code (`\titleformat`, `\setlength`, running heads, a
    preamble that redefines `tabular` or `\parencite`) is ignored for Word, so it can no longer stop the export.
    Line-spacing and alignment environments (`doublespacing`, `singlespace`, `FlushRight`) keep their text, and so do
    decorative-font commands such as `\DeclareTextFontCommand{\textcalig}`.
  - a `.bib` entry Pandoc cannot read (for example `@Misc{,` without a citation key, which Biber skips) no longer stops the
    export: Folio leaves that entry out of the Word file and names it in the Logs panel. Your `.bib` file is not changed.
  Rendered images are cached in a hidden `.latexstudio` folder, so later exports are fast.
- To control fonts, heading styles and margins, put a `reference.docx` in the project folder. Its styles are used.
  (To make one: `pandoc -o reference.docx --print-default-data-file reference.docx`, then edit the styles in Word.)
- Limits: decorative layout (tcolorbox, custom page designs, icon fonts) is simplified. Equation numbers sit just after
  the equation rather than at the right margin. Heading spacing (`titlesec`) is Word's own.
- If a part that holds text cannot be converted (for example a box from a package Pandoc does not know), Folio says so in the
  Logs panel: *Some parts could not be converted and are missing from the Word file: \begin{…}*. Check those places in Word.
- Close the `.docx` in Word before recompiling, because Word locks the file. The app will remind you.

## Install / uninstall
- **Install:** run `Folio Installer\Folio-Setup-1.2.2.exe` (the folder also has the PDF guides: *Installation Guide* and the detailed *User Guide*; `Folio-Installer-1.2.2.zip` is the same, ready to send). It installs per-user to
  `%LOCALAPPDATA%\Programs\Folio` with no admin rights needed, and brings its own copy of Node.js.
- **Uninstall:** Settings → Apps → *Folio* → Uninstall, or Start menu → *Uninstall Folio*.
  It asks whether to also delete your settings and chat history. Your `.tex` documents are never touched.
- The installer warns if MiKTeX or the Claude Code CLI is missing.

## Building a new installer (for developers)
`powershell -ExecutionPolicy Bypass -File build-installer.ps1 -Version 1.2.2`
needs Inno Setup 6 (`winget install JRSoftware.InnoSetup`). Installing a newer version over an old one upgrades it in place.

## Pin Folio to the taskbar
Folio's window is a Microsoft Edge app window, so Windows would normally show (and pin) *Microsoft Edge*. Folio therefore gives its window its own identity a few seconds after
it opens (name **Folio**, the Folio icon, and a relaunch command), and the Desktop / Start-menu shortcuts share that identity. Right-click the Folio icon on the taskbar and choose
**Pin to taskbar** (or pin the Start-menu shortcut). If you pinned Edge by mistake, unpin it first.

## User guide inside Folio
The detailed **User Guide** (PDF) is installed with Folio (`docs\Folio-User-Guide.pdf`, plus a Start-menu shortcut). In Folio press **F1**, or choose
**User Guide** in the project-name menu or the Help menu, or click **User Guide** at the bottom left of the start page. It opens over the window,
rendered with pdf.js, with clickable contents and cross-references, a search box, zoom, a page box and an *Open in PDF viewer* button. **Esc** or **F1** closes it.

## About
Folio is developed by **Dr. Tariq Masood, Aligarh Muslim University, Aligarh**. The same credit appears in the app (start page,
bottom left, and **About Folio** in the project-name menu and the Help menu), in the installer (Settings → Apps → Publisher) and in both PDF guides.

## Licence
Folio is free software under the **MIT License** (see `LICENSE`), copyright (c) 2026 Dr. Tariq Masood, Aligarh Muslim University,
Aligarh. The open-source components it bundles (Monaco Editor, PDF.js, KaTeX, Typo.js and dictionaries, Node.js, two CSL styles) keep
their own licences: see `THIRD-PARTY-NOTICES.txt`. Both files are installed in the Folio folder.

## Source files
- `server.js`: local backend (bound to 127.0.0.1 only, token-protected)
- `docx.js`: Word export; `docs.js`: Markdown / Quarto / R Markdown; `features.js`: History, search, bibliography library
- `library.js`: folder catalogue and PDF/Word-to-text copies for the assistant
- `launch.js`, `Folio.vbs`: launcher
- `public/`: the UI (`index.html`, `app.js`, `style.css`, `spell-worker.js`; `pdfwin.html`/`pdfwin.js`: the PDF in a separate window)
- `installer/Folio.iss`: Inno Setup script; `build-installer.ps1` builds it; `installer/guide/`: the two PDF guides (LaTeX sources)
- `tools/`: `ui-test.mjs` (headless tests), `make-icon.ps1`, `make-reference-docx.ps1`, `folio-taskbar.ps1`
- Settings, the server log and two small caches (`tools.json`, `screen.json`) are in `%APPDATA%\LatexClaudeStudio`; chats are kept in the
  app window's own storage on this computer
