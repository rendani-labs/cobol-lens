# COBOL Lens

[![Version](https://img.shields.io/visual-studio-marketplace/v/rendani-labs.cobol-lens?label=Marketplace&color=1e7e34)](https://marketplace.visualstudio.com/items?itemName=rendani-labs.cobol-lens)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/rendani-labs.cobol-lens?label=Installs)](https://marketplace.visualstudio.com/items?itemName=rendani-labs.cobol-lens)
[![Downloads](https://img.shields.io/visual-studio-marketplace/d/rendani-labs.cobol-lens?label=Downloads)](https://marketplace.visualstudio.com/items?itemName=rendani-labs.cobol-lens)
[![Rating](https://img.shields.io/visual-studio-marketplace/r/rendani-labs.cobol-lens?label=Rating)](https://marketplace.visualstudio.com/items?itemName=rendani-labs.cobol-lens&ssr=false#review-details)
[![Issues](https://img.shields.io/github/issues/rendani-labs/cobol-lens?label=Issues)](https://github.com/rendani-labs/cobol-lens/issues)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A lightweight VS Code extension for navigating COBOL copybooks and symbols -- no compiler or language server required.

This extension is tailored for the **Micro Focus / Rocket COBOL** dialect (Enterprise Developer / Visual COBOL).

## Features

### Getting Started

On first install (and any time from `Help > Welcome`) a **Getting Started walkthrough** gives a guided tour of the main features and highlights what COBOL Lens does without a compiler or language server. It opens automatically only once on the very first install (to the side, without stealing focus); you can disable this with `cobolLens.showWelcomeOnStartup`. You can reopen it from the Command Palette with `Welcome: Open Walkthrough...`.

### Syntax Highlighting

Built-in syntax highlighting for the Micro Focus / Rocket COBOL dialect, styled similarly to the Rocket COBOL extension. It works standalone (no other COBOL extension required) and covers DIVISION/SECTION headers, level numbers, PICTURE clauses, USAGE types, statements and verbs, conditionals, figurative constants, intrinsic functions, `COPY`/`REPLACING`, embedded `EXEC SQL`/`EXEC CICS` blocks, compiler directives, fixed-format (column 7) and inline `*>` comments, and numeric/string literals.

An optional **semantic coloring** layer additionally highlights variables, paragraphs/sections and copybooks using the extension's own symbol index. It can be toggled with `cobolLens.syntaxHighlighting.enabled` (default `on`); turning it off keeps the base highlighting, linter and navigation fully active.

<img src="media/images/syntax-highlighting.png" alt="COBOL source with syntax highlighting: DIVISION/SECTION headers, level numbers, PICTURE/USAGE/VALUE clauses, level-88 items, OCCURS INDEXED BY, COPY REPLACING, an embedded EXEC SQL block with host variables, and string/numeric literals" width="640">

### Navigation & IntelliSense

| Feature | Shortcut | Description |
|---------|----------|-------------|
| **Go to Definition** | `F12` / `Ctrl+Click` | Jump to copybook files, variable definitions, paragraphs, and sections |
| **Go to Called Program** | `F12` / `Ctrl+Click` | Jump from a `CALL 'PROGNAME'` (or a `CALL` through a data item with a known `VALUE`) to the called program's source file |
| **Peek Definition** | `Alt+F12` | Inline preview of definitions without leaving your current file |
| **Find All References** | `Shift+F12` | Locate every usage of a variable, paragraph, or section |
| **Highlight Occurrences** | Cursor on a symbol | Automatically highlight every occurrence of the symbol under the cursor in the current file (the definition is marked as a write). Optionally distinguish reads from writes with distinct, theme-independent colors -- see `cobolLens.documentHighlight.distinguishReadWrite` |
| **Signature Help** | Type `FUNCTION name(` | Parameter hints for common COBOL intrinsic functions, with the current argument highlighted (follows commas and nested calls) |
| **Rename Symbol** | `F2` | Rename a variable, paragraph, or section across the whole program (and optionally inside copybooks) |
| **Hover Information** | Mouse hover | See type, level, source file, definition line, and the size in bytes (for groups, the total area size = sum of sub-fields) for any symbol; for `88` items shows the parent field and its `VALUE`(s), and for a field lists its condition names |
| **Copybook Autocomplete** | Type `COPY ` | Auto-suggest copybook names from configured folders |
| **Code Completion** | Type / `Ctrl+Space` | Suggest variables, paragraphs/sections (prioritized after `PERFORM`/`GO TO`) and common COBOL keywords |
| **Go to Symbol in Workspace** | `Ctrl+T` | Fuzzy-search variables, paragraphs and sections across all COBOL files in the workspace |
| **Reference CodeLens** | Above paragraphs | Show how many times a paragraph or section is used; click to peek the references (off by default) |
| **Call Hierarchy** | `Ctrl+Alt+H` | Show incoming/outgoing `PERFORM` calls for a paragraph or section |
| **Format Document** | `Shift+Alt+F` | Reindent fixed-format code (Area A/B, 3-space hierarchy, `EVALUATE`/`WHEN` aligned, PIC/TO/VALUE aligned to col 45, col 72 overflow handling, trailing trim); also Format Selection (on by default) |
| **Format Document / Selection (commands)** | Context menu / Command Palette | `COBOL Lens: Format Document` and `COBOL Lens: Format Selection` run the formatter explicitly (Format Selection touches only the selected lines), regardless of the `cobolLens.format.enabled` toggle |
| **Toggle COBOL Comment** | `Ctrl+K Ctrl+/` (`oem_2` key; on an Italian keyboard this key is the one labelled with the u-grave accent) | Comment/uncomment the selected lines (or cursor line): `*` in column 7 for fixed format, inline `*>` for variable/free |
| **Trim Trailing Whitespace** | Context menu / Command Palette | `COBOL Lens: Trim Trailing Whitespace` removes trailing spaces/tabs from every line of the document; in fixed format, lines with an unclosed literal in the code area (columns 8-72) are skipped, since those trailing spaces belong to a value continued on the next line |
| **Field Inlay Hints** | Automatic | Show the byte position and size of each DATA DIVISION field at end of line (computed from PIC/USAGE/OCCURS; on by default) |
| **Record Layout** | Context menu / Command Palette | Show a panel with the byte start/end offset and size of every field in each DATA DIVISION record; `REDEFINES` overlaps (with the redefined field name) and `OCCURS ... DEPENDING ON` tables are highlighted (off by default) |
| **Copybook Dependencies** | Explorer view | A tree of the nested `COPY` dependencies of the active file; unresolved copybooks are flagged "not found" and recursive includes "recursion". Click to open a copybook; refresh from the view title |
| **Expand Copybooks (Preview)** | Context menu / Command Palette | Open a read-only preview with every `COPY` expanded inline, including nested copybooks and `COPY ... REPLACING` |
| **Code Snippets** | IntelliSense | Templates for IF/EVALUATE/PERFORM/CALL, parametric PIC clauses, FD/SELECT and a full program skeleton (on by default) |
| **Code Folding** | `Ctrl+Shift+[` | Collapse DIVISIONs, SECTIONs, paragraphs, and `EXEC SQL`/`EXEC CICS` blocks |
| **Outline View** | Sidebar | Browse the full structure of your program: variables, paragraphs, sections |
| **Missing Copybook Warning** | Automatic | Flags unresolved COPY statements in the Problems panel |
| **COPY ... REPLACING** | Automatic | Full support for `==OLD== BY ==NEW==` replacements |

Rich **hover** shows the type, level, source file, definition line and byte size (for a group, the total area size), and for `88` condition-names the parent field with its `VALUE`(s) -- and vice versa the list of `88` flags of a field:

<img src="media/images/hover-dimension-1.png" alt="Hover on a field showing its size in bytes and the list of its level-88 condition names with their values" width="420"> <img src="media/images/hover-dimension-2.png" alt="Hover on a level-88 item showing the parent field it qualifies and its VALUE" width="420">

**Signature Help** shows parameter hints for COBOL intrinsic functions as you type, with the active argument highlighted:

<img src="media/images/signature-help.png" alt="Signature help popup for FUNCTION MOD with the two arguments and the active one highlighted" width="520">

**Highlight Occurrences** can optionally tell reads from writes with distinct, theme-independent colors (blue = read, orange = write) -- enable `cobolLens.documentHighlight.distinguishReadWrite`:

<img src="media/images/read-write-highlight.png" alt="A data item highlighted with orange where it is written (SET, PERFORM VARYING) and blue where it is read (UNTIL condition and as a subscript)" width="620">

**Call Hierarchy** shows the incoming and outgoing `PERFORM` calls of a paragraph or section as an explorable tree:

<img src="media/images/call-hierarchy.png" alt="Call Hierarchy panel showing the callers of a paragraph as a branching tree up to the main paragraph" width="520">

The **Copybook Dependencies** view shows the nested `COPY` tree of the active file, flagging missing copybooks (`not found`) and recursive includes (`recursion`):

<img src="media/images/copybook-dependencies.png" alt="Copybook Dependencies tree view showing nested COPY statements, a missing copybook flagged 'not found' and a recursive one flagged 'recursion'" width="420">

**Expand Copybooks (Preview)** opens a read-only document with every `COPY` expanded inline, including nested copybooks and `COPY ... REPLACING`:

<img src="media/images/expand-copybooks.png" alt="Side-by-side of a program with COPY statements and the read-only preview with each COPY expanded inline between marker comments" width="820">

The **Record Layout** panel lists the byte start/end offset and size of every field, highlighting `REDEFINES` overlaps (with the redefined field name) and `OCCURS ... DEPENDING ON` tables:

<img src="media/images/record-layout.png" alt="Record Layout panel listing each field with byte offsets and size, with REDEFINES rows and an OCCURS DEPENDING ON table highlighted" width="820">

### Byte Sizes and the `IBMCOMP` Directive

> **⚠️ IMPORTANT -- set `cobolLens.binaryStorage` to match your compiler.**
> The size of binary items (`COMP`, `COMP-4`, `BINARY`, `COMP-5`) is **not** fixed in Micro Focus COBOL: it depends on the `IBMCOMP` compiler directive. COBOL Lens defaults to `ibmcomp` (2/4/8 bytes, IBM mainframe compatible), but the Micro Focus compiler default is `NOIBMCOMP` (minimum number of bytes). If the setting does not match how you compile, every size shown for binary fields (hover, inlay hints, Record Layout, `redefines-size`) is wrong.
>
> **How to check:** look for `IBMCOMP` / `NOIBMCOMP` in the directive list at the top of your compiler listing (`.lst`), or compile and run a program with `01 X PIC S9(2) COMP.` and `DISPLAY LENGTH OF X`: `2` means `ibmcomp`, `1` means `noibmcomp`.

How sizes are computed:

| USAGE | Bytes |
|-------|-------|
| `DISPLAY` (default) | 1 per PICTURE position; `S` (overpunch), `V` and `P` take no space; `SIGN ... SEPARATE` adds 1 |
| `NATIONAL`, `DISPLAY-1`, PICTURE with `N` or `G` | 2 per position |
| `COMP-3` / `PACKED-DECIMAL` | digits / 2 + 1 (rounded down) |
| `COMP-6` | digits / 2 (rounded up) |
| `COMP` / `COMP-4` / `BINARY` / `COMP-5` with `ibmcomp` | 1-4 digits: 2, 5-9: 4, 10-18: 8 |
| `COMP` / `COMP-4` / `BINARY` / `COMP-5` with `noibmcomp` | minimum bytes that hold the range. Signed: 1-2 digits: 1, 3-4: 2, 5-6: 3, 7-9: 4, 10-11: 5, 12-14: 6, 15-16: 7, 17-18: 8. Unsigned: same as `COMP-X` |
| `COMP-X` | `PIC X(n)`: n. `PIC 9(n)`: 1-2 digits: 1, 3-4: 2, 5-7: 3, 8-9: 4, 10-12: 5, 13-14: 6, 15-16: 7, 17-18: 8 |
| `COMP-1` / `FLOAT-SHORT` | 4 |
| `COMP-2` / `FLOAT-LONG` | 8 |
| `BINARY-CHAR` / `BINARY-SHORT` / `BINARY-LONG` / `BINARY-DOUBLE` | 1 / 2 / 4 / 8 |
| `INDEX`, `POINTER`, `PROCEDURE-POINTER`, `FUNCTION-POINTER` | 4 |

A `USAGE` written on a group applies to every subordinate field (e.g. `01 TOTALS COMP-3.` makes the `PIC S9(7)` fields below it packed). `OCCURS` multiplies the size, `REDEFINES` does not add to the group size, and `88`/`66` entries take no space.

### IF Block Visualization

When the cursor is on an `IF`, `ELSE`, or `END-IF` line, colored **keyword borders** highlight the matching block. **Scope bars** run along the left margin for every nesting level (up to 9 levels), making it easy to track complex nested conditions at a glance.

Can be controlled via `cobolLens.ifBlockHighlight.enabled` and `cobolLens.ifBlockHighlight.scopeBars`.

<img src="media/images/if-block-highlight.png" alt="Nested IF/ELSE/END-IF blocks with colored keyword borders and vertical scope bars on the left, one color per nesting level" width="560">

### Integrated Linter

A built-in COBOL linter with **54 configurable rules** that checks your code in real-time as you type (or on save). Every rule can be individually enabled/disabled and its severity set to `error`, `warning`, or `info`.

Categories of rules:

- **Structure** -- DIVISION order, END-IF/END-PERFORM matching, orphan scope delimiters
- **Formatting** -- column 72 limit, PIC alignment, level spacing, uppercase enforcement
- **Code quality** -- undefined/unused variables, undefined/unused paragraphs, duplicate definitions
- **Best practices** -- no GOTO, no AT END, no ELSE IF, REDEFINES size check, missing STOP RUN
- **File handling** -- missing FILE STATUS, COPY resolution, PERFORM THRU order

Diagnostics appear inline (squiggles) and in the Problems panel, each tagged with the rule name so you can tune it:

<img src="media/images/linter-problems-panel.png" alt="Editor with linter squiggles and the Problems panel listing several COBOL Lens diagnostics, each labelled with its rule name" width="820">

For example, the `odo-not-last` rule flags a table declared with `OCCURS ... DEPENDING ON` that is not the last item in its record (nothing with storage may follow it):

<img src="media/images/odo-not-last.png" alt="Linter diagnostic for the odo-not-last rule: a table with OCCURS DEPENDING ON is not the last item in its record; hover also shows the field size and inlay hints" width="820">

See [Linter Rules](#linter-rules) below for the full list.

### Quick Fixes

When the linter reports certain issues, a **light bulb** (Code Action) offers a one-click fix. Most fixes only add text or normalize case; a few realign a single keyword to its standard column by adjusting whitespace only (no content is deleted):

| Diagnostic | Quick Fix |
|------------|-----------|
| `end-structure` | Insert the matching `END-IF` / `END-PERFORM` / `END-EVALUATE` / `END-CALL`... on its own line, aligned to the opening statement, where the structure actually ends: before the closing period (which moves after it) or before the word that implicitly closes it (`END-IF`, `ELSE`, `WHEN`, next statement) |
| `missing-period` | Add the trailing period |
| `uppercase` | Convert the code to UPPERCASE (string literals are preserved) |
| `missing-stop-run` | Append a `GOBACK.` line |
| `missing-level` | Insert a level number (inferred from the previous data item) |
| `missing-file-status` | Add a `STATUS FS-<file>` clause to the `SELECT` (the variable is named after the file and must then be defined in WORKING-STORAGE) |
| `pic-alignment` | Realign the `PIC` keyword to column 45 (adjusts the spaces before it) |
| `move-to-alignment` | Realign the `TO` of a `MOVE` to column 45 (adjusts the spaces before it) |
| `select-col12` | Realign `SELECT` to column 12 (adjusts the leading indentation) |
| `assign-col29` | Realign the clause (`ASSIGN`/`ORGANIZATION`/`ACCESS`/`STATUS`/`RECORD KEY`) to column 29 |

Can be turned off with `cobolLens.codeActions.enabled` (default `on`).

### Code Completion

As you type (or with `Ctrl+Space`), IntelliSense suggests symbols from the current program and common COBOL keywords:

- **Variables** -- data item names defined in WORKING-STORAGE, LINKAGE, FILE SECTION, etc.
- **Paragraphs and sections** -- after `PERFORM`, `GO TO`, `THRU`/`THROUGH` only these are offered (and sorted first)
- **Keywords** -- a curated list of common COBOL verbs and clauses (`MOVE`, `EVALUATE`, `END-IF`, `PIC`, `OCCURS`...)

The existing `COPY ` copybook completion is unaffected. Controlled by `cobolLens.completion.enabled` (default `on`), with per-category toggles `cobolLens.completion.variables`, `cobolLens.completion.paragraphs` and `cobolLens.completion.keywords`.

### Editor Context Menu

The main COBOL Lens actions are grouped together in the editor **right-click menu**, in their own block below the built-in commands, so they are easy to find and tell apart (each keeps the `COBOL Lens:` prefix): **Show Record Layout**, **Expand Copybooks (Preview)**, **Toggle Comment**, **Format Selection** (shown only when text is selected), **Format Document** and **Trim Trailing Whitespace**. The same commands are also available from the Command Palette.

<img src="media/images/right-click-menu.png" alt="Editor right-click menu with the COBOL Lens commands grouped in a single block: Show Record Layout, Expand Copybooks (Preview), Toggle Comment and Format Document" width="560">

## Supported File Types

- `.CBL`, `.cbl` -- COBOL batch programs
- `.clt`, `.CLT` -- COBOL online programs
- Copybooks with any extension (configurable) or no extension at all

## How It Works

The extension parses your COBOL source files and recursively resolves `COPY` statements to build a complete symbol index. This includes:

- **Variables** -- All levels (01-49, 66, 77, 88) from both the program and included copybooks
- **Paragraphs** -- Procedure names in area A
- **Sections** -- Named sections in the PROCEDURE DIVISION
- **COPY ... REPLACING** -- Symbols from copybooks are renamed according to replacement pairs

No compilation is needed. No external tools. No network access. Everything runs locally in your editor.

## Installation

### From the Marketplace

Search for **COBOL Lens** in the Extensions view (`Ctrl+Shift+X`) and click Install.

### From VSIX file

1. Get the `.vsix` file
2. In VS Code: `Ctrl+Shift+P` > **Extensions: Install from VSIX...** > select the file
3. Reload VS Code

## Configuration

Add these settings to your workspace `.vscode/settings.json`:

```json
{
  "cobolLens.copyFolders": ["Copy"],
  "cobolLens.copyExtensions": ["", ".cpy", ".CPY", ".COPY", ".copy"],
  "cobolLens.ignoredCopybooks": ["DFHBMSCA", "DFHAID"]
}
```

| Setting | Default | Description |
|---------|---------|-------------|
| `cobolLens.copyFolders` | `["Copy", "Copy_DR", "Copy_Prod"]` | Folders to search for copybooks, in order: relative to the workspace root, absolute, or relative to the open file with `${fileDirname}` (e.g. `${fileDirname}/../Copy`) |
| `cobolLens.copyExtensions` | `["", ".cpy", ".CPY", ".COPY", ".copy"]` | File extensions to try when resolving copybook names |
| `cobolLens.ignoredCopybooks` | `["DFHBMSCA", "DFHAID"]` | Copybooks excluded from unresolved COPY diagnostics |
| `cobolLens.language` | `"auto"` | Language of linter diagnostic messages: `auto` (follow VS Code), `it`, or `en` |
| `cobolLens.ifBlockHighlight.enabled` | `true` | Highlight IF/ELSE/END-IF blocks with per-nesting-level colors |
| `cobolLens.ifBlockHighlight.scopeBars` | `true` | Show colored side bars to visualize the scope of each IF block |
| `cobolLens.codeActions.enabled` | `true` | Enable Quick Fixes (light bulb) for linter diagnostics |
| `cobolLens.rename.enabled` | `true` | Enable symbol rename (F2) for variables, paragraphs and sections |
| `cobolLens.rename.includeCopybooks` | `false` | Also rename inside copybook files (shared across programs -- use with care) |
| `cobolLens.completion.enabled` | `true` | Enable code completion (IntelliSense) for COBOL symbols and keywords |
| `cobolLens.completion.variables` | `true` | Suggest variable (data item) names from the current program |
| `cobolLens.completion.paragraphs` | `true` | Suggest paragraph and section names (prioritized after PERFORM / GO TO) |
| `cobolLens.completion.keywords` | `true` | Suggest common COBOL verbs and keywords |
| `cobolLens.workspaceSymbols.enabled` | `true` | Enable Go to Symbol in Workspace (Ctrl+T) across all COBOL files |
| `cobolLens.codeLens.enabled` | `false` | Show reference-count CodeLens above paragraphs and sections |
| `cobolLens.callHierarchy.enabled` | `true` | Enable Call Hierarchy (PERFORM/GO TO) for paragraphs and sections |
| `cobolLens.documentHighlight.enabled` | `true` | Highlight every occurrence of the symbol under the cursor in the current file |
| `cobolLens.documentHighlight.distinguishReadWrite` | `false` | Use distinct built-in colors (blue = read, orange = write) to tell reads from writes when highlighting occurrences, independently of the color theme; replaces the standard occurrence highlight when on |
| `cobolLens.signatureHelp.enabled` | `true` | Show parameter hints for COBOL intrinsic functions while typing FUNCTION calls |
| `cobolLens.programFolders` | `["", "src", "Source", ...]` | Folders (relative to the workspace root) searched to resolve programs called via `CALL` |
| `cobolLens.programExtensions` | `[".CBL", ".cbl", ...]` | Extensions to try when resolving called programs |
| `cobolLens.format.enabled` | `true` | Enable the fixed-format formatter (Format Document / Format Selection) |
| `cobolLens.inlayHints.enabled` | `true` | Show inlay hints with byte position and size of DATA DIVISION fields |
| `cobolLens.inlayHints.display` | `inline` | Where to show field position/size: `inline` (inlay hints) or `hover` (symbol tooltip, less intrusive) |
| `cobolLens.recordLayout.enabled` | `false` | Enable the "Show Record Layout" command (byte offsets/size of each record field) |
| **`cobolLens.binaryStorage`** | `"ibmcomp"` | **Must match your compiler's `IBMCOMP` directive.** Byte size model for `COMP`/`COMP-4`/`BINARY`/`COMP-5`: `ibmcomp` (2/4/8 bytes) or `noibmcomp` (Micro Focus default, minimum bytes). See [Byte Sizes and the `IBMCOMP` Directive](#byte-sizes-and-the-ibmcomp-directive) |
| `cobolLens.snippets.enabled` | `true` | Provide COBOL code snippets (IF/EVALUATE/PERFORM, parametric PIC, program skeleton) |
| `cobolLens.linter.enabled` | `true` | Enable/disable the integrated linter |
| `cobolLens.linter.onType` | `true` | Lint in real-time while typing (if false, only on save) |
| `cobolLens.linter.delay` | `500` | Delay in ms before linting after a change (100-5000) |

## Linter Rules

Each rule has `.enabled` (boolean) and `.severity` (`"error"`, `"warning"`, or `"info"`) settings under `cobolLens.linter.rules.<rule-name>`. The **Default** column shows whether the rule is enabled out of the box (`on`) or disabled and opt-in (`off`).

| Rule | Default | Severity | Description |
|------|---------|----------|-------------|
| `col72` | on | error | Code must not exceed column 72 |
| `no-goto` | on | warning | Advises against GO TO -- prefer PERFORM and IF/EVALUATE for clearer control flow |
| `no-at-end` | off | error | No AT END / NOT AT END -- use FILE STATUS with EVALUATE |
| `no-level-77-78` | off | error | No level 77/78 in WORKING-STORAGE |
| `uppercase` | off | warning | COBOL code must be uppercase |
| `division-separator` | off | warning | A separator line is required before each DIVISION/SECTION |
| `pic-alignment` | off | warning | PIC clause must start at position 45 |
| `select-col12` | off | warning | SELECT in FILE-CONTROL must start at column 12 |
| `assign-col29` | off | warning | ASSIGN TO, ORGANIZATION, etc. must start at column 29 |
| `ws-levels` | off | warning | WORKING-STORAGE levels must be 01, 05, 10, 15... or 66, 88 |
| `paragraph-naming` | off | warning | Paragraphs must follow naming convention (I0001-/E0001-/F0001-/V0000-/S0000-); SECTION headers are not checked |
| `no-else-if` | off | warning | No ELSE IF -- nest IF inside ELSE instead |
| `move-to-alignment` | off | warning | In MOVE...TO, the word TO must start at position 45 |
| `ws-level-spacing` | off | warning | Exactly 1 space between level number and variable name |
| `end-structure` | on | warning | Every IF/PERFORM/EVALUATE/SEARCH must have its END- counterpart; also a CALL/UNSTRING with ON EXCEPTION/ON OVERFLOW inside an IF, EVALUATE, SEARCH, inline PERFORM or the handler of another statement |
| `end-structure-strict` | off | warning | Every CALL/UNSTRING must be closed by END-CALL/END-UNSTRING instead of a period, the next statement or the end of the containing structure (optional structured style) |
| `string-delimited` | on | warning | STRING must have a DELIMITED BY clause before INTO |
| `undefined-variable` | on | error | Variables used must be defined in program or copybooks |
| `undefined-paragraph` | on | error | Every PERFORM must reference a defined paragraph |
| `unused-paragraph` | on | warning | Flags paragraphs that are never reached: no PERFORM, THRU range, GO TO or fall-through from the previous paragraph (independent of naming conventions such as -EX) |
| `unused-variable` | on | warning | Flags variables defined in WORKING-STORAGE but never used |
| `duplicate-variable` | on | error | No duplicate variable definitions |
| `missing-period` | on | error | Variable definitions must end with a period |
| `pic-missing` | on | error | Elementary variables must have a PIC clause |
| `mismatched-copy` | on | error | COPY statements must reference existing files |
| `perform-thru-order` | on | error | In PERFORM X THRU Y, Y must be defined after X |
| `section-order` | on | error | DIVISIONs must be in the mandatory order |
| `empty-paragraph` | on | warning | Flags paragraphs containing only EXIT/CONTINUE (exit paragraphs ending in -EX/-EXIT/-FINE/-END/-X, starting with EX-, or used as a PERFORM ... THRU target are excluded) |
| `consecutive-perform-spacing` | off | warning | A blank line is required between consecutive PERFORMs |
| `missing-file-status` | on | warning | Every SELECT must have a STATUS clause |
| `missing-stop-run` | on | warning | Program must contain STOP RUN or GOBACK |
| `and-or-if` | on | error | Flags spurious IF after AND/OR in compound conditions |
| `redefines-size` | on | error | REDEFINES must have the same size as the original item |
| `invalid-column-7` | on | error | Column 7 must contain only valid indicator characters |
| `unsubscripted-occurs` | on | error | Variables with OCCURS must be used with a subscript |
| `orphan-scope-delimiter` | on | error | END-IF/END-PERFORM/END-EVALUATE without opening statement |
| `variable-name-length` | on | error | Variable names must not exceed 30 characters (Micro Focus limit) |
| `missing-level` | on | error | Variable in DATA DIVISION declared without a level number |
| `chars-after-period` | on | error | Non-whitespace content after a statement period |
| `compute-multiline-asterisk` | on | warning | Multi-line COMPUTE where a line ends with `*` (breaks CICS precompiler) |
| `alphanumeric-in-compute` | on | error | Alphanumeric variable used in COMPUTE/ADD/SUBTRACT/MULTIPLY/DIVIDE |
| `move-alphanumeric-to-numeric` | on | error / warning | Alphanumeric value moved into a numeric variable: error for a literal or figurative constant (`.severity`), warning for a variable (`.variableSeverity`). `FUNCTION NUMVAL` and variables already tested with `NUMERIC` are excluded |
| `duplicate-paragraph` | on | error | Two paragraphs with the same name in the same section (makes PERFORM ambiguous) |
| `alter-statement` | on | warning | Use of ALTER (rewrites a GO TO target at runtime, hard to maintain) |
| `next-sentence` | on | warning | Use of NEXT SENTENCE (deprecated and fragile; use CONTINUE) |
| `evaluate-without-when-other` | on | warning | EVALUATE closed by END-EVALUATE without a WHEN OTHER default branch |
| `perform-varying-without-until` | on | warning | PERFORM VARYING without an UNTIL clause (risk of an infinite loop) |
| `level-88-without-parent` | on | error | Level 88 condition-name not subordinate to any parent data item |
| `move-truncation` | on | warning | MOVE into a destination with a smaller PIC (silent truncation); pure alphanumeric or numeric elementary items only |
| `odo-not-last` | on | error | A table with OCCURS DEPENDING ON must be the last item in its record (nothing with storage may follow it) |
| `consecutive-periods` | on | error | Two consecutive periods with no COBOL statement between them (e.g. `END-IF..`) |
| `program-id-filename` | on | error | The name after PROGRAM-ID must match the file name |
| `perform-range-exit` | on | error | A GO TO inside the range of a PERFORM jumps outside the range (e.g. forgotten THRU), so control never returns after the PERFORM; jumps to paragraphs that end the program are ignored |
| `perform-thru-mismatch` | on | warning | A paragraph performed without THRU that is performed with THRU elsewhere (probably a forgotten THRU) |

## Compatibility

- **VS Code** 1.75.0 or later
- **COBOL dialect**: Micro Focus / Rocket COBOL (fixed and variable format)
- **Platform**: Windows, Linux, macOS
- **Dependencies**: None

## Known Limitations

- Fixed and variable source formats are fully supported. Free-format COBOL (`$SET SOURCEFORMAT(FREE)`) is recognized by the linter but not by navigation: symbols, hover, and Go to Definition assume the fixed/variable column layout (sequence area in columns 1-6, indicator in column 7, code from column 8)
- The linter is not a compiler -- it catches common issues but does not validate full COBOL semantics
- Copybook resolution requires the files to be present locally in the workspace
- Byte sizes assume a 32-bit layout for `POINTER`/`INDEX` items (4 bytes) and do not add the slack bytes that `SYNCHRONIZED` may insert for alignment

## Feedback and Community

This extension grows with feedback from real COBOL developers. Your input is welcome.

- **Found a bug?** Open a [bug report](https://github.com/rendani-labs/cobol-lens/issues/new?labels=bug) and include a minimal COBOL snippet, the expected vs actual behavior, and your source format (fixed/variable).
- **Have an idea or a new linter rule in mind?** Open a [feature request](https://github.com/rendani-labs/cobol-lens/issues/new?labels=enhancement).
- **Questions, tips, or general discussion?** Use [GitHub Discussions](https://github.com/rendani-labs/cobol-lens/discussions).
- **Enjoying the extension?** A [rating or review](https://marketplace.visualstudio.com/items?itemName=rendani-labs.cobol-lens&ssr=false#review-details) on the Marketplace helps others discover it.

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to report issues effectively and propose changes.

## License

MIT
