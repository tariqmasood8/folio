; Folio installer (Inno Setup 6). Built by build-installer.ps1.
; Folio was called "LaTeX Studio" before version 1.6. The AppId is unchanged, so Folio replaces it in Apps & Features;
; the old install folder, shortcuts and right-click entries are removed during installation.
#define AppName "Folio"
#define OldName "LaTeX Studio"
#ifndef AppVersion
  #define AppVersion "1.2.2"
#endif
#ifndef NodeExe
  #define NodeExe "C:\Program Files\nodejs\node.exe"
#endif
#define Src ".."
#define Launch "{app}\Folio.vbs"

[Setup]
AppId={{6E4C1F7A-3B1D-4C7E-9F55-2A8D0B6C9E31}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Dr. Tariq Masood, Aligarh Muslim University
AppCopyright=Copyright (C) 2026 Dr. Tariq Masood, Aligarh Muslim University, Aligarh
VersionInfoCompany=Dr. Tariq Masood, Aligarh Muslim University, Aligarh
VersionInfoDescription=Folio setup
VersionInfoVersion={#AppVersion}.0
AppComments=Writing studio for LaTeX, Markdown, Quarto and R Markdown, with PDF/Word/HTML output and Claude
DefaultDirName={autopf}\{#AppName}
; move upgrades from the old "LaTeX Studio" folder to the new one
UsePreviousAppDir=no
DefaultGroupName={#AppName}
UsePreviousGroup=no
DisableProgramGroupPage=yes
; per-user install by default (no admin prompt); the user can choose "all users" in the dialog
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#Src}\dist
OutputBaseFilename=Folio-Setup-{#AppVersion}
SetupIconFile={#Src}\public\icon.ico
UninstallDisplayIcon={app}\public\icon.ico
UninstallDisplayName={#AppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=no
ChangesAssociations=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &Desktop shortcut"; GroupDescription: "Shortcuts:"
Name: "contextmenu"; Description: "Add ""Open with Folio"" to the right-click menu of .tex, .qmd, .Rmd and .md files"; GroupDescription: "Integration:"

[InstallDelete]
; leftovers of the old name
Type: filesandordirs; Name: "{autopf}\{#OldName}"
Type: filesandordirs; Name: "{autoprograms}\{#OldName}"
Type: files; Name: "{autodesktop}\{#OldName}.lnk"

[Files]
Source: "{#Src}\server.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\docx.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\docs.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\features.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\library.js"; DestDir: "{app}"; Flags: ignoreversion
; spell checking: Typo.js and the English (US/UK) Hunspell dictionaries
Source: "{#Src}\node_modules\typo-js\typo.js"; DestDir: "{app}\node_modules\typo-js"; Flags: ignoreversion
Source: "{#Src}\node_modules\dictionary-en\index.aff"; DestDir: "{app}\node_modules\dictionary-en"; Flags: ignoreversion
Source: "{#Src}\node_modules\dictionary-en\index.dic"; DestDir: "{app}\node_modules\dictionary-en"; Flags: ignoreversion
Source: "{#Src}\node_modules\dictionary-en\license"; DestDir: "{app}\licenses"; DestName: "dictionary-en.txt"; Flags: ignoreversion
Source: "{#Src}\node_modules\dictionary-en-gb\index.aff"; DestDir: "{app}\node_modules\dictionary-en-gb"; Flags: ignoreversion
Source: "{#Src}\node_modules\dictionary-en-gb\index.dic"; DestDir: "{app}\node_modules\dictionary-en-gb"; Flags: ignoreversion
Source: "{#Src}\node_modules\dictionary-en-gb\license"; DestDir: "{app}\licenses"; DestName: "dictionary-en-gb.txt"; Flags: ignoreversion
Source: "{#Src}\assets\*"; DestDir: "{app}\assets"; Flags: ignoreversion recursesubdirs
Source: "{#Src}\launch.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\tools\folio-taskbar.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\Folio.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\installer\guide\Folio-User-Guide.pdf"; DestDir: "{app}\docs"; Flags: ignoreversion
Source: "{#Src}\README.md"; DestDir: "{app}"; Flags: ignoreversion isreadme
Source: "{#Src}\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "{#Src}\THIRD-PARTY-NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Src}\public\*"; DestDir: "{app}\public"; Flags: ignoreversion recursesubdirs
Source: "{#Src}\node_modules\monaco-editor\min\*"; DestDir: "{app}\node_modules\monaco-editor\min"; Flags: ignoreversion recursesubdirs
Source: "{#Src}\node_modules\monaco-editor\LICENSE"; DestDir: "{app}\licenses"; DestName: "monaco-editor.txt"; Flags: ignoreversion
Source: "{#Src}\node_modules\pdfjs-dist\build\pdf.min.mjs"; DestDir: "{app}\node_modules\pdfjs-dist\build"; Flags: ignoreversion
Source: "{#Src}\node_modules\pdfjs-dist\build\pdf.worker.min.mjs"; DestDir: "{app}\node_modules\pdfjs-dist\build"; Flags: ignoreversion
Source: "{#Src}\node_modules\pdfjs-dist\LICENSE"; DestDir: "{app}\licenses"; DestName: "pdfjs.txt"; Flags: ignoreversion
Source: "{#Src}\node_modules\katex\dist\katex.mjs"; DestDir: "{app}\node_modules\katex\dist"; Flags: ignoreversion
Source: "{#Src}\node_modules\katex\dist\katex.min.css"; DestDir: "{app}\node_modules\katex\dist"; Flags: ignoreversion
Source: "{#Src}\node_modules\katex\dist\fonts\*.woff2"; DestDir: "{app}\node_modules\katex\dist\fonts"; Flags: ignoreversion
Source: "{#Src}\node_modules\katex\LICENSE"; DestDir: "{app}\licenses"; DestName: "katex.txt"; Flags: ignoreversion
; private copy of Node.js so the app works even if Node is removed or upgraded
Source: "{#NodeExe}"; DestDir: "{app}"; DestName: "node.exe"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{sys}\wscript.exe"; Parameters: """{#Launch}"""; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"; AppUserModelID: "TariqMasood.Folio"; Comment: "Write LaTeX, Markdown, Quarto and R Markdown with Claude"
Name: "{group}\{#AppName} User Guide"; Filename: "{app}\docs\Folio-User-Guide.pdf"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{sys}\wscript.exe"; Parameters: """{#Launch}"""; WorkingDir: "{app}"; IconFilename: "{app}\public\icon.ico"; AppUserModelID: "TariqMasood.Folio"; Comment: "Write LaTeX, Markdown, Quarto and R Markdown with Claude"; Tasks: desktopicon

[Registry]
; remove the old "Open with LaTeX Studio" entries
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.tex\shell\LatexStudio"; Flags: deletekey dontcreatekey
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.qmd\shell\LatexStudio"; Flags: deletekey dontcreatekey
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.Rmd\shell\LatexStudio"; Flags: deletekey dontcreatekey
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.md\shell\LatexStudio"; Flags: deletekey dontcreatekey
; "Open with Folio" on .tex, .qmd, .Rmd and .md files
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.tex\shell\Folio"; ValueType: string; ValueName: ""; ValueData: "Open with Folio"; Flags: uninsdeletekey; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.tex\shell\Folio"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\public\icon.ico"; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.tex\shell\Folio\command"; ValueType: string; ValueName: ""; ValueData: """{sys}\wscript.exe"" ""{#Launch}"" ""%1"""; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.qmd\shell\Folio"; ValueType: string; ValueName: ""; ValueData: "Open with Folio"; Flags: uninsdeletekey; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.qmd\shell\Folio"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\public\icon.ico"; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.qmd\shell\Folio\command"; ValueType: string; ValueName: ""; ValueData: """{sys}\wscript.exe"" ""{#Launch}"" ""%1"""; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.Rmd\shell\Folio"; ValueType: string; ValueName: ""; ValueData: "Open with Folio"; Flags: uninsdeletekey; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.Rmd\shell\Folio"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\public\icon.ico"; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.Rmd\shell\Folio\command"; ValueType: string; ValueName: ""; ValueData: """{sys}\wscript.exe"" ""{#Launch}"" ""%1"""; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.md\shell\Folio"; ValueType: string; ValueName: ""; ValueData: "Open with Folio"; Flags: uninsdeletekey; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.md\shell\Folio"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\public\icon.ico"; Tasks: contextmenu
Root: HKA; Subkey: "Software\Classes\SystemFileAssociations\.md\shell\Folio\command"; ValueType: string; ValueName: ""; ValueData: """{sys}\wscript.exe"" ""{#Launch}"" ""%1"""; Tasks: contextmenu

[Run]
Filename: "{sys}\wscript.exe"; Parameters: """{#Launch}"""; Description: "Launch {#AppName}"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\public"
Type: filesandordirs; Name: "{app}\assets"

[Code]
// Stop a running copy (node.exe started from the install folder, or from the old "LaTeX Studio" folder)
// before upgrading/uninstalling.
procedure StopFrom(Dir: String);
var
  RC: Integer;
begin
  Exec('powershell.exe',
    '-NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name=''node.exe''\" | ' +
    'Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith(''' + Dir + ''', ''OrdinalIgnoreCase'') } | ' +
    'ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"',
    '', SW_HIDE, ewWaitUntilTerminated, RC);
end;
procedure StopRunningApp();
begin
  StopFrom(ExpandConstant('{app}'));
  StopFrom(ExpandConstant('{autopf}\{#OldName}'));
end;

function CommandExists(Cmd: String): Boolean;
var
  RC: Integer;
begin
  Result := Exec(ExpandConstant('{cmd}'), '/c where ' + Cmd + ' >nul 2>nul', '', SW_HIDE, ewWaitUntilTerminated, RC) and (RC = 0);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopRunningApp();
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Missing: String;
begin
  if CurStep = ssPostInstall then
  begin
    Missing := '';
    if not CommandExists('pdflatex') then
      Missing := Missing + '  • A TeX distribution (MiKTeX: https://miktex.org/download)' + #13#10;
    if not CommandExists('claude') then
      Missing := Missing + '  • Claude Code CLI (https://claude.com/claude-code), then run "claude" once to sign in' + #13#10;
    if (Missing <> '') and not WizardSilent() then
      MsgBox('Folio is installed, but these were not found on this computer:' + #13#10#13#10 + Missing + #13#10 +
        'Install them for compiling and the Claude assistant to work.', mbInformation, MB_OK);
  end;
end;

function InitializeUninstall(): Boolean;
begin
  StopRunningApp();
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent() then
  begin
    // the settings folder keeps its original internal name (LatexClaudeStudio)
    if MsgBox('Also delete your Folio settings, chat history and window data?' + #13#10 +
              '(Your documents are never touched.)', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\LatexClaudeStudio'), True, True, True);
      DelTree(ExpandConstant('{localappdata}\LatexClaudeStudio'), True, True, True);
    end;
  end;
end;
