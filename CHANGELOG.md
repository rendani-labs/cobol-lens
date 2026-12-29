# Changelog

## [1.35.1] - 2026-12-29

### Fixed
- Open files are now checked again when `cobolLens.copyFolders`, `copyExtensions`, `ignoredCopybooks`, `sourceFormat` or `language` change. Previously a copybook could still be reported as not found, even though hover and Go to Definition already resolved it, until the program was edited.
- A copybook reported as not found and created afterwards is now recognized when you switch back to the program, without editing it.
- `unsubscripted-occurs` no longer reports the keys of a table `SORT` written on more than one line: they do not take a subscript.
- Level 77 and 78 items are no longer taken for fields of the group that precedes them. `unsubscripted-occurs` no longer reports a level 77 item declared after a table. `unused-variable` now reports level 77 items that are never used, and groups that are never used but are followed by a level 77 item in use: they were missed before, so older programs may show a few more warnings.
- `pic-missing` no longer reports a group whose level 88 condition names come before its fields.

## [1.35.0] - 2026-12-29

### Added
- `cobolLens.copyFolders` and `cobolLens.programFolders` now accept absolute paths and the `${fileDirname}` variable (the folder of the program being analyzed), besides paths relative to the workspace root. Folders are searched in order, so `["${fileDirname}/../Copy", "C:/sources/copy"]` prefers the copybook next to the program and falls back to the shared one. It applies to the linter, Go to Definition, hover, links, completion, Copybook Dependencies, record layout and expanded view. Nested copybooks are resolved starting from the program.

### Changed
- `move-alphanumeric-to-numeric` is now a warning by default when the source is a variable: it is valid COBOL, risky only if the content is not numeric. Literals and figurative constants (`MOVE SPACES TO WS-NUM`) are still errors. The new setting `cobolLens.linter.rules.move-alphanumeric-to-numeric.variableSeverity` controls variables; `.severity` now applies to literals and figurative constants only.
- `move-alphanumeric-to-numeric` no longer reports a variable already tested with `NUMERIC`: inside `IF X NUMERIC` (also combined with `AND`), in the `ELSE` of `IF X NOT NUMERIC`, or after an `IF X NOT NUMERIC` that leaves with `GO TO`, `GOBACK`, `EXIT PERFORM`, `EXIT PARAGRAPH`, ... It is still reported when the test is on a different operand (another subscript, `X(1:4)`), when it is weakened by an `OR`, when the field may have changed in between, or when the test is in another paragraph.
- `string-delimited` is now a warning by default (it was an error): some compilers, including Micro Focus, accept `STRING` without `DELIMITED BY`.

### Fixed
- `undefined-variable` no longer reports `YYYYMMDD` in `ACCEPT ... FROM DATE YYYYMMDD` and `YYYYDDD` in `ACCEPT ... FROM DAY YYYYDDD`.
- `undefined-variable` no longer reports the keywords `EXAMINE`, `POSITIONING`, `END-ACCEPT`, `PREVIOUS` and `DATASET` (in `EXEC CICS`), nor the CICS constants (`DFHENTER`, `DFHBMASB`, ...) when the program includes `DFHAID` or `DFHBMSCA` and the copybook is not in the configured folders. Without the `COPY` they are still reported.
- `EJECT` is now recognized as a compiler directive like `SKIP1`: no more false `undefined-variable` and `missing-level` reports. `EJECT` and `SKIP1/2/3` lines are ignored by all rules, so they no longer hide a data item without level number on the next line, nor an unreachable paragraph after a `GO TO`.
- `empty-paragraph` no longer reports a paragraph that contains only a one-word statement such as `GOBACK.`, which was taken for a paragraph name.
- `COPY ... REPLACING ==(TAG)== BY ==...==`: names with a placeholder in parentheses are now resolved, both by the linter and by navigation. Previously only `:TAG:` was supported.
- Paragraphs and sections starting in columns 9-11 are now recognized: Area A goes from column 8 to 11, but the linter only accepted column 8 and reported them as undefined.

## [1.34.0] - 2026-11-12

### Added
- New rule `end-structure-strict` (off by default, warning): a `CALL` or `UNSTRING` without `END-CALL`/`END-UNSTRING`, closed by a period, by the next statement or by the end of the containing structure. Turn it on for a fully structured style. The Quick Fix that inserts the `END-` keyword also works for this rule.

### Changed
- `end-structure` no longer reports `CALL` and `UNSTRING` without `END-CALL`/`END-UNSTRING`: they are optional in COBOL and a plain `CALL 'PGM' USING X.` is perfectly valid. These checks moved to `end-structure-strict`. `IF`, `EVALUATE`, `PERFORM` (inline) and `SEARCH` are still reported. Exception: a `CALL ... ON EXCEPTION` / `UNSTRING ... ON OVERFLOW` without `END-CALL`/`END-UNSTRING` inside an `IF`, `EVALUATE`, `SEARCH`, inline `PERFORM` or the handler of another statement (`AT END`, `INVALID KEY`, `ON SIZE ERROR`, ...) is still reported by `end-structure`. In `WHEN`, inline `PERFORM` and handlers the standard accepts only imperative statements there; inside an `IF` the following statements of the branch silently become part of the `ON EXCEPTION`/`ON OVERFLOW` clause until `ELSE`/`END-IF` or the period.
- `end-structure` now reads the procedure word by word in source order: a structure closed implicitly by the containing structure (`END-IF`, `ELSE`, `WHEN`) or by the alternative phrase of a handler (`NOT AT END`, `NOT ON EXCEPTION`, `NOT INVALID KEY`, ...) is reported as such, and the diagnosis no longer depends on how the code is split across lines (including `PERFORM 2` / `TIMES` on two lines and `PERFORM` followed by its body on the same line).
- `paragraph-naming` no longer checks `SECTION` headers (in any letter case): the naming convention applies to paragraphs only.

### Fixed
- The `end-structure` Quick Fix inserted `END-CALL` after the `END-IF` of the containing `IF`, outside the block. It now inserts the `END-` keyword where the structure actually ends: before the closing period or before the word that closes it implicitly (including `NOT AT END` and the other alternative handler phrases). With two structures of the same type on one line, it now fixes the reported one, and the diagnostic underlines the opening keyword.
- A nested statement closed by its own `END-` keyword (e.g. `READ ... END-READ` inside the `AT END` of another `READ`) no longer closes the outer statement's scope.
- `EXIT PERFORM` was taken as the start of an inline `PERFORM`, causing false `end-structure` reports.
- `undefined-paragraph`: `PERFORM WS-N` with `TIMES` on the next line took the counter `WS-N` for a paragraph name.
- A decimal point (`PIC ZZ9.99`, `1.5`) was taken as the end of the sentence. Effects: `missing-period` missed a data item without the final period when its PIC had a decimal point; `alphanumeric-in-compute`, `move-truncation`, `move-alphanumeric-to-numeric`, `compute-multiline-asterisk`, `string-delimited` and `missing-level` stopped reading the statement at the decimal point. Only a period followed by a space or the end of the line now ends a sentence.
- `string-delimited` no longer reports a `STRING` whose literal contains the word `INTO` (e.g. `STRING 'INTO' DELIMITED BY SIZE ...`).

## [1.33.3] - 2026-10-28

### Fixed
- `and-or-if` no longer reports an `IF` that follows a line ending with a literal after `OR`/`AND` (e.g. `WHEN WS-CODICE EQUAL '02'` / `OR '04'` / `IF ...`). Literals were removed before the check, so the line looked like it ended with `OR`.

## [1.33.2] - 2026-10-26

### Fixed
- `unsubscripted-occurs` no longer reports a table name that appears only inside a string literal (e.g. `MOVE 'CODE NOT IN ELEANA' TO ...`). Literals are now masked before the search, and the diagnostic range points at the real reference.

## [1.33.1] - 2026-10-06

### Changed
- "Get Started" walkthrough (shown on first install) reviewed: the first step is now the `cobolLens.binaryStorage` setting (with a button to open it), a new "Format your code" step covers the formatter, Trim Trailing Whitespace and Toggle Comment, and the other steps now mention Go to Called Program, copybooks linked to their program, `COMP-X`/IBMCOMP-aware sizes, real paragraph reachability and the `programFolders`/`format.*` settings.

## [1.33.0] - 2026-10-06

### Added
- "What's new" panel: a second walkthrough (`cobolLens.whatsNew`) that opens by itself **once**, the first time the extension starts after an update that crosses a release with important changes (never on a fresh install, where the welcome walkthrough is shown instead). This release's panel covers the `cobolLens.binaryStorage` setting (with a button to open it), copybooks linked to their program and the `COPY ... REPLACING` / linter fixes. New setting `cobolLens.showWhatsNewOnUpdate` (default `true`) turns the automatic opening off; the panel can always be reopened from `Help > Welcome`.

### Changed
- Copybooks opened in the editor no longer light up as "Christmas trees". `unused-variable` used to judge a copybook on its own text, so every field was reported as unused even when the including program used it. Now:
  - A copybook opened **from a program** (F12 / Ctrl+click on the `COPY` name, the "Open copybook" hover link, or the Copybook Dependencies tree) is linked to that program: `unused-variable` checks whether the program uses the field, including fields renamed by `COPY ... REPLACING` and usage inside procedure copybooks. The link lasts until the copybook tab is closed; the copybook is re-linted when the program changes.
  - A copybook opened **by hand** (no program context) no longer reports `unused-variable`, `undefined-variable`, `undefined-paragraph` or `unused-paragraph` (they need the whole program). All other rules stay active.
  - Whole programs are unaffected.
  - If the program includes the same copybook several times (e.g. with different `REPLACING`), only the inclusion you navigated from is considered; if that is not known (e.g. opened from a nested copybook, or the program was edited by adding/removing lines since), any inclusion counts.
  - The hover on a symbol inside a copybook now ends with the origin: "Copybook opened from: PROGRAM (line N)" or "Copybook opened manually: no program context".

### Fixed
- F12 on a **field or paragraph** defined in a copybook (not only on the `COPY` name) now also links the opened copybook to the program and to the specific `COPY` statement that produced the symbol.
- Hover / F12 on placeholder names such as `:PFX:-CODICE` inside a copybook did nothing: the `:` was not part of the word under the cursor. `:TAG:` names are now recognized (a DB2 host variable with indicator, `:HV:IND`, is still read as before).
- Go to Definition / hover / references on fields coming from a copybook with `REPLACING` (e.g. `CLI-CODICE` from `:PFX:-CODICE` via `==:PFX:== BY ==CLI==`) reported "No definition found". Three causes: (1) the data-item regex did not accept names starting with `:` (`:PFX:-CODICE`), so those fields were never indexed; (2) a copybook included several times in the same program was parsed only the first time, so the names produced by the later `REPLACING` clauses did not exist; (3) when one `REPLACING` had several partial-word pairs (`==:PFX:== BY ==FOR== ==-OLD== BY ====`), only the first pair was applied to a name (`FOR-STATO-OLD` instead of `FOR-STATO`); now each pair acts on its own occurrence, left to right. The linter's COPY handling shares this routine, so it is fixed there too. Side effect: field sizes in the hover now also count fields named `:TAG:-...`.

## [1.32.1] - 2026-10-05

### Changed
- Performance: the linter is about 20% faster on large sources (14,677 lines: ~880 ms -> ~700 ms). Every rule re-read the same lines through `isSkippable` / `getCodeContent` (~86 calls per line per run); the results are now cached for the duration of a single run. The cache exists only inside a run, is keyed on the line text and the source format (it is emptied if the format changes) and is always discarded when the run ends, even if a rule throws. Diagnostics are unchanged (verified bit-for-bit on all test sources in fixed, variable and free format).

## [1.32.0] - 2026-10-02

### Added
- New rule `string-delimited` (error): `STRING` must have a `DELIMITED BY` clause before `INTO`. This check existed before but used the `end-structure` rule id, so it could not be enabled/disabled or have its severity set independently.

### Fixed
- `missing-stop-run` did not recognize `EXIT PROGRAM`: every classic subprogram (no `STOP RUN`/`GOBACK`, only `EXIT PROGRAM`) was reported as missing a program terminator.
- `duplicate-variable` reported an error on the same field name defined under two different groups (e.g. `CAMPO` under `GRP-A` and under `GRP-B`), even though COBOL can tell them apart via qualification (`CAMPO OF GRP-A`). Two definitions with a different immediate parent group are no longer reported; the same name repeated under the *same* parent (or two top-level items with no group) is still a real duplicate.
- `unused-variable` reported the original field as unused when only its `REDEFINES` view was used (or vice versa): they share the same storage, so using one counts as using the other.
- `unsubscripted-occurs`: a field subordinate to an `OCCURS` table (e.g. `WS-ITEM-VAL` under `05 WS-ITEM OCCURS 10`) was never checked on its own, only the table name was; referencing it without an index now correctly triggers the rule. A qualified reference with the subscript after the qualifier (`WS-ELEM OF WS-OUTER-GRP (1)`) was incorrectly reported as unsubscripted; the subscript is now looked for after any `OF <name>` qualifier chain, not only right after the field name.
- Several rules used an unprotected "level number + name" regex that also matched a purely numeric continuation line (e.g. a multi-line `VALUE` list of an `88` ending in `13 17.`), misreading it as a new data item: `parseDataItems`, `collectOccursNames`, `checkWsLevels`, `checkWsLevelSpacing`, `checkNoLevel7778`, `checkLevel88WithoutParent` and `detectCopybook` now all require a letter in the name (same guard already used by `isDataItemStart`), so these spurious "levels" are no longer reported.
- `includes('DIVISION')` also matched inside unrelated names such as `WS-DIVISIONE`: `division-separator` could treat an ordinary data item as a `DIVISION`/`SECTION` header, and `missing-period` would skip its check right after such a line, hiding a real missing period. Both now use a word-boundary match.
- `pic-alignment` / `move-to-alignment` used a fixed column 45 instead of the formatter's configurable `cobolLens.format.pictureColumn`; `pic-alignment` also did not recognize the `PICTURE` keyword (only `PIC`).
- `empty-paragraph` now also treats a paragraph that is the target of a `GO TO` as an intentional empty landing point (same treatment already given to `PERFORM ... THRU` targets), in addition to the existing name-based exemptions (`-EX`/`-EXIT`/`-FINE`/`-END`/`-X`/`EX-`).

### Removed
- Dead code: unused `conditionalLines` set in `checkDuplicateVariable`.

## [1.31.2] - 2026-10-02

### Fixed
- `LOCAL-STORAGE SECTION` fields were not collected as defined data items, causing false `undefined-variable` reports on every reference to them.
- `SCREEN SECTION` / `REPORT SECTION` entries inherited the flags of whatever section came before them in the file (typically `WORKING-STORAGE`): a screen field without a `PIC` clause (e.g. `05 X LINE 2 COL 5 USING WS-X`) was reported by `pic-missing`, and a `USING WS-X` clause did not count as a use of `WS-X` for `unused-variable`.
- `EXEC DLI ... END-EXEC` blocks were not skipped like `EXEC SQL` / `EXEC CICS`: `DLI` call verbs (`GU`, ...), `PCB` and segment names were reported as `undefined-variable`.
- `no-goto`, `no-at-end`, `no-else-if` and `and-or-if` matched keywords inside string literals: `DISPLAY "GO TO THE SHOP"`, `DISPLAY "AT END OF THE DAY"`, `DISPLAY "ELSE IF YOU CAN"` and `DISPLAY "A AND OR IF B"` were reported as if they were real statements.
- `section-order` reported the second `IDENTIFICATION DIVISION` of a multi-program source file (after `END PROGRAM`) as out of order. `AnalysisContext` now resets its state on `END PROGRAM` too.

## [1.31.1] - 2026-10-02

### Fixed
- Nested COPY: fields defined in a copybook included by another copybook were reported as `undefined-variable` and ignored by the type/size rules (`move-alphanumeric-to-numeric`, `alphanumeric-in-compute`, `move-truncation`, `unsubscripted-occurs`, `duplicate-variable`). Nested copybooks are now followed (recursion-safe); the `REPLACING` of the outer COPY applies to the nested ones too.
- `COPY ... REPLACING` was applied to parts of names: `==WS-A== BY ==WS-B==` turned `WS-AB` into `WS-BB`. Replacement now works on whole words like the compiler. `LEADING` / `TRAILING` replace the start / end of a word; operands that are not a complete word (`:TAG:`, `-OLD`, `LEAF-`) are still replaced inside names. Data items named with a tag (`05 :TAG:-FIELD`) are recognized in copybooks.
- `COPY ... REPLACING X BY Y` (operands without `==`) and literal operands were ignored.
- `COPY "NAME"` / `COPY 'NAME'`: the copybook was not loaded (its fields were `undefined-variable`) and a missing one was not reported by `mismatched-copy`. A COPY after a period on the same line is now checked by `mismatched-copy` too.
- A COPY in the PROCEDURE DIVISION with `OF` / `IN` library or `REPLACING` operands: the library name and the operands were reported as `undefined-variable`.
- Expand Copybooks preview: `REPLACING` of a whole word no longer changes longer names that contain it.

## [1.31.0] - 2026-10-02

### Added
- New rule `perform-range-exit` (error): a `GO TO` inside the range executed by a `PERFORM` (the paragraph, the `THRU` range or the whole SECTION) that jumps outside that range, e.g. `PERFORM A UNTIL ...` where `A` contains `GO TO A-EXIT` but the `THRU A-EXIT` was forgotten. Control never returns after the PERFORM. Jumps to paragraphs that end the program (`STOP RUN`, `GOBACK`, `EXIT PROGRAM`, `EXEC CICS RETURN`, also through a chain of `GO TO`) are intentional and are not reported. Works on program structure only, not on paragraph names.
- New rule `perform-thru-mismatch` (warning): a paragraph performed without `THRU` that is performed with `THRU` elsewhere in the program.

### Changed
- `unused-paragraph` now uses real reachability instead of "never called by a PERFORM": a paragraph is reached by `PERFORM`, by being inside a `PERFORM ... THRU` range or a performed SECTION, by `GO TO` / `ALTER ... PROCEED TO` from reachable code, or by fall-through from the previous paragraph when that one does not end with an unconditional `GO TO` / `STOP RUN` / `GOBACK` / `EXIT PROGRAM`. Fall-through inside a PERFORM range stops at the end of the range. The blanket exemption of paragraphs ending in `-EX` is gone: an exit paragraph that nothing reaches (e.g. the `THRU` was forgotten) is now reported, whatever its name. Old "cascade" programs driven by fall-through and `GO TO` no longer get false reports.

### Fixed
- `PERFORM X THRU` at the end of a line with the `THRU` target on the next line was not recognized: the target was reported as unused and `perform-thru-order` never checked it.
- `perform-thru-order` ignored exit paragraphs written on one line with their statement (e.g. `EX-ELAB. EXIT.`).

## [1.30.1] - 2026-10-02

### Fixed
- `end-structure`: an out-of-line `PERFORM paragraph UNTIL ...` / `VARYING ...` / `n TIMES` was reported as "closed by a period instead of END-PERFORM" (an out-of-line PERFORM has no END-PERFORM).
- `end-structure`: `IF`, `EVALUATE` and `PERFORM` inside a hyphenated name (e.g. `WS-IF-FLAG`, paragraph `V0001-SOLO-IF`) were taken as the start of a structure.
- `end-structure` / `orphan-scope-delimiter`: a decimal point in a numeric literal (e.g. `COMPUTE X = Y * 1.05`) closed all open scopes, so the following `END-IF` was reported as orphan.
- `orphan-scope-delimiter`: an inline `PERFORM` on its own line followed by statements (no `UNTIL`/`VARYING`/`TIMES`) reported its `END-PERFORM` as orphan. Several scope openers/terminators on the same line are now all counted.
- `undefined-paragraph`: `PERFORM` / `GO TO` of a SECTION name was reported as an undefined paragraph. Sections are now valid targets (also in procedure copybooks and for `undefined-variable`).
- `unused-paragraph`: paragraphs inside a SECTION that is performed (or inside the first section, the entry point) were reported as never called; they run by fall-through.
- `unused-paragraph`: a `PERFORM` not at the start of the line (e.g. `IF X PERFORM P1 END-IF`, `ELSE PERFORM P2`) and the target of `PERFORM ... THROUGH` were not recognized.
- `perform-thru-order`: `THROUGH` was ignored, and a `THRU` on the line after the `PERFORM` was never checked. SECTION ranges are checked too.
- `PERFORM WS-N TIMES`: the counter `WS-N` is no longer taken as a paragraph name.

## [1.30.0] - 2026-10-02

> **ACTION REQUIRED -- check the new `cobolLens.binaryStorage` setting.**
> The byte size of binary items (`COMP`, `COMP-4`, `BINARY`, `COMP-5`) depends on the Micro Focus `IBMCOMP` compiler directive, and until now COBOL Lens always assumed `IBMCOMP` (2/4/8 bytes). The default stays `ibmcomp`, so nothing changes if you compile with `IBMCOMP`. **If you compile without it (`NOIBMCOMP`, the Micro Focus compiler default), set `"cobolLens.binaryStorage": "noibmcomp"`**, otherwise sizes of binary fields in hover, inlay hints, Record Layout and `redefines-size` are wrong (e.g. `PIC S9(2) COMP` is 1 byte, not 2). To find out which one you use, look for `IBMCOMP` in your compiler listing (`.lst`) or run `DISPLAY LENGTH OF` on a `PIC S9(2) COMP` field. See "Byte Sizes and the IBMCOMP Directive" in the README.

### Added
- New setting `cobolLens.binaryStorage` (`ibmcomp` | `noibmcomp`, default `ibmcomp`): selects the storage model for `COMP`/`COMP-4`/`BINARY`/`COMP-5`. With `noibmcomp` a binary item takes the minimum number of bytes that can hold its range (signed: 1-2 digits -> 1 byte, 3-4 -> 2, 5-6 -> 3, 7-9 -> 4, 10-11 -> 5, 12-14 -> 6, 15-16 -> 7, 17-18 -> 8; unsigned: as `COMP-X`).
- `FLOAT-SHORT` (4 bytes) and `FLOAT-LONG` (8 bytes) usages: sizes are computed (they were 0) and the words are recognized by the parser, the linter (`pic-missing`) and the formatter.
- Binary items (`COMP`/`COMP-4`/`COMP-5`) with an alphanumeric PICTURE (`PIC X(n)`, a Micro Focus extension) now take n bytes.
- README: new "Byte Sizes and the IBMCOMP Directive" section with the full table of sizes per USAGE.

### Fixed
- Byte sizes were wrong when a `VALUE` literal (or an inline `*>` comment) contained a USAGE keyword: `PIC X(30) VALUE "POINTER NON VALIDO"` was sized 4 bytes (as a `POINTER`), `PIC X(20) VALUE 'INDEX ERRATO'` 4 bytes, `PIC X(20) VALUE "TIPO BINARY"` 2 bytes. Literals and comments are now ignored when detecting USAGE and PICTURE.
- A USAGE written on a group was not applied to its subordinate fields: in `01 TOTALS COMP-3.` with `05 A PIC S9(7).` and `05 B PIC S9(3).` the fields were sized as DISPLAY (7 + 3 = 10 bytes instead of 4 + 2 = 6). Group USAGE is now inherited, as COBOL requires. A group with `USAGE POINTER` (or another fixed-size usage) is also no longer mistaken for a single 4-byte field.
- The `P` scaling symbol was counted as a digit for `COMP-3`/`COMP`/`COMP-X`/`COMP-6`, so e.g. `PIC 9(3)PP COMP-3` was sized 3 bytes instead of 2. `P` takes no storage in any usage.
- All of the above apply to hover, inlay hints, Record Layout and the `redefines-size` rule, which share the same size engine (e.g. no more false `redefines-size` on a `REDEFINES` of a group with group-level `COMP-3`).

## [1.29.3] - 2026-09-16

### Fixed
- `unused-variable` (and a few other rules sharing the same data-item detection: `duplicate-variable`, `variable-name-length`, the internal helpers behind `move-alphanumeric-to-numeric`/`alphanumeric-in-compute`/`move-truncation`): a condition-name (`88`) `VALUES` clause continued on several lines, with the values and the terminating period each on their own line, produced fake data items named after the second number of the continuation line (e.g. a bogus `unused-variable` on `'15'`). Same root cause as the `missing-period`/`pic-missing` fix in 1.29.2, now applied consistently everywhere a data item's start is detected.
- `unused-variable`: a condition-name (`88`) was never reported as unused, even when the condition it names is never tested (`IF`/`WHEN`/`SET ... TO TRUE`), as long as its parent field happened to be referenced elsewhere (for example a `MOVE` into the parent). Referencing the parent field does not mean a specific named condition on it is ever tested, so `88` entries are now checked independently: they are flagged when never referenced by name, regardless of whether the parent field is used.

## [1.29.2] - 2026-09-16

### Fixed
- `missing-period` and `pic-missing`: a condition-name (`88`) `VALUES` clause continued on several lines, with the list of values and the terminating period each on their own line (e.g. `88 X VALUES` / `5 15 19 35 39 55` / `.`), was misread as a new data item. The line of values (numbers separated by spaces) looked like a valid "level number" line, so it triggered a false `missing-period` on the `88` entry and a false `pic-missing` on a fake item named after the second number (e.g. `Variable '15' has no PIC clause`). Both rules now require a data item name to contain at least one letter (as COBOL requires for user-defined words) before treating a line as the start of a new entry, so a line made only of numbers is correctly treated as a continuation.

## [1.29.1] - 2026-09-16

### Fixed
- `undefined-variable`: a `SECTION` header (e.g. `INIZIO SECTION.`) was reported as an undefined variable. The check that skips paragraph headers (`NAME.`) did not also skip section headers (`NAME SECTION.`), so the section name was tokenized and treated as a variable reference. Section headers are now skipped as well.

## [1.29.0] - 2026-09-16

### Added
- Byte size computation now handles the remaining COBOL usages: `COMP-6` (unsigned packed decimal, ceil(digits / 2)), `BINARY-CHAR` (1 byte), `BINARY-SHORT` (2), `BINARY-LONG` (4), `BINARY-DOUBLE` (8), `PROCEDURE-POINTER` and `FUNCTION-POINTER` (4), and national/DBCS data (`USAGE NATIONAL`, `USAGE DISPLAY-1` or a PICTURE containing `N` or `G`) at 2 bytes per position. These usages are also recognized as reserved words by the parser, the linter and the formatter.

### Fixed
- `COMP-X` was not recognized as a usage at all and was silently treated as `DISPLAY`, so sizes were wrong everywhere they are shown (hover, inlay hints, Record Layout) and the `redefines-size` rule produced false positives. For example `03 FLD-B REDEFINES FLD-A PIC 9(2) COMP-X` over a `PIC X(1)` field was reported as "1 bytes vs 2 bytes" while both are 1 byte. `COMP-X` is now computed correctly: with `PIC X(n)` it takes n bytes, with `PIC 9(n)` it takes the smallest number of bytes that can hold n decimal digits (1-2 digits -> 1 byte, 3-4 -> 2, 5-7 -> 3, 8-9 -> 4, 10-12 -> 5, 13-14 -> 6, 15-16 -> 7, 17-18 -> 8).
- `redefines-size` had its own duplicated size engine, which is why it could disagree with the sizes shown by hover and Record Layout. It now delegates to the same engine, so all size computations stay consistent. As a side effect the rule also honors `SIGN ... SEPARATE` (one extra byte), which it previously ignored.

## [1.28.2] - 2026-09-11

### Fixed
- `chars-after-period`: content written after a period on the same line is no longer reported when it is valid COBOL. The period that closes a paragraph header of the ENVIRONMENT DIVISION (`SOURCE-COMPUTER`, `OBJECT-COMPUTER`, `SPECIAL-NAMES`, `REPOSITORY`, `FILE-CONTROL`, `I-O-CONTROL`) or a DIVISION/SECTION header is not a sentence terminator, so entries such as `SPECIAL-NAMES. DECIMAL-POINT IS COMMA` are valid. A new entry started on the same line after a real terminator period is also accepted: a data description entry or `FD`/`SD`/`RD`/`CD` in the DATA DIVISION, a new statement in the PROCEDURE DIVISION, a `SELECT` or a paragraph header in the ENVIRONMENT DIVISION. Truly spurious content after a period is still reported.
- `undefined-variable`: mnemonic names defined in the `SPECIAL-NAMES` paragraph (for example `C01 IS CANALE1`) are now collected as defined symbols, so referencing them in the PROCEDURE DIVISION (`WRITE ... AFTER ADVANCING CANALE1`, `DISPLAY ... UPON CANALE1`) no longer produces a false positive. Alphabet names and class names declared in the same paragraph are collected as well.
- Syntax highlighting and linter: the standard system names of `SPECIAL-NAMES` (`C01`-`C12`, `S01`-`S05`, `CSP`, `TOP-OF-PAGE`, `CONSOLE`, `SYSIN`, `SYSIPT`, `SYSOUT`, `SYSLST`, `SYSLIST`, `SYSPUNCH`, `SYSPCH`, `SYSERR`, `ARGUMENT-NUMBER`, `ARGUMENT-VALUE`) are now recognized as reserved words and colored as keywords instead of plain identifiers.

## [1.28.1] - 2026-09-11

### Fixed
- `undefined-variable`: `SKIP1`, `SKIP2` and `SKIP3` (reserved words of the `WRITE ... AFTER/BEFORE ADVANCING` clause, used to skip 1/2/3 lines when printing) were reported as undefined variables. They are now recognized as reserved words and also syntax-highlighted as keywords instead of plain identifiers.

## [1.28.0] - 2026-09-08

### Added
- New linter rule `program-id-filename` (enabled, severity `error`): flags a `PROGRAM-ID` name that does not match the file name (without extension). Compares case-insensitively.

### Fixed
- Syntax highlighting: reserved words (e.g. `TEST`) were incorrectly colored as keywords when immediately followed by an underscore inside a longer identifier (e.g. `TEST_CRISTIAN` in `PROGRAM-ID. TEST_CRISTIAN.`), because the word-boundary check did not treat underscore as an identifier character. The grammar now treats underscore as part of an identifier everywhere, so such names are colored consistently as a single identifier.

## [1.27.4] - 2026-09-02

### Fixed
- `unused-variable`: a group item (a REDEFINES or a plain group) at any level, not just level 01, whose sub-fields are referenced in the PROCEDURE DIVISION is no longer flagged as unused. Previously this was only handled for level 01 groups, so a nested REDEFINES (for example a level 05/10 REDEFINES with its own sub-fields) was reported as unused even though its members were actively used, which could mislead someone into deleting it and breaking the record layout.
- `unused-variable`: conversely, a level 01 group whose sub-fields are all individually flagged as unused was never flagged itself (the group header was unconditionally exempt). It is now reported too when none of its members are referenced anywhere.

## [1.27.3] - 2026-08-31

### Fixed
- `unused-variable`: a data item referenced only in the `DEPENDING ON` clause of an `OCCURS` table (elsewhere in the DATA DIVISION) was reported as unused when it did not also appear in the PROCEDURE DIVISION. It now counts as used, since it governs the actual number of table entries.

## [1.27.2] - 2026-08-28

### Fixed
- `JSON GENERATE` / `JSON PARSE` / `XML GENERATE` / `XML PARSE` (IBM Enterprise COBOL syntax, available on Micro Focus / Rocket with `dialect(entcobol)`) are now recognised by the linter. Previously every keyword of the statement was treated as a data name, producing a series of false positives:
  - `undefined-variable` on `JSON`, `XML`, `END-JSON`, `END-XML`, `PARSE`, on the `NAME OF` phrase and on the special registers `JSON-CODE`, `JSON-STATUS`, `XML-CODE`, `XML-EVENT`, `XML-TEXT`, `XML-NTEXT`, `XML-NAMESPACE`, `XML-SCHEMA` and related.
  - `unsubscripted-occurs` on a table name used inside the `NAME OF` phrase: there the identifier designates the field definition and, per the language specification, cannot be subscripted or reference-modified.
  - The context-sensitive words `NAME`, `SUPPRESS`, `DETAIL`, `ATTRIBUTES`, `ENCODING`, `VALIDATING` are only ignored inside the JSON/XML statement, so they remain valid user data names anywhere else.
- `undefined-variable`: the program name in `END PROGRAM program-name.` was reported as an undefined variable.

## [1.27.1] - 2026-08-26

### Fixed
- `alphanumeric-in-compute`: no more false positives when an alphanumeric variable is passed to an intrinsic function that returns a number, for example `COMPUTE WS-N = FUNCTION LENGTH(FUNCTION TRIM(LK-TEXT))`. Arguments of `LENGTH`, `BYTE-LENGTH`, `LENGTH-AN`, `STORED-CHAR-LENGTH`, `NUMVAL`, `NUMVAL-C`, `NUMVAL-F`, `ORD`, `ULENGTH`, `UPOS`, `UWIDTH` and of the `LENGTH OF` special register are now exempt. Nested function calls are handled with balanced-parenthesis scanning, so the previous `NUMVAL` exemption also works when the argument contains other functions.
- `string-delimited` (reported under `end-structure`): the `BY` of `DELIMITED BY` is an optional noise word, so `STRING ... DELIMITED SIZE ... INTO ...` is valid COBOL and is no longer flagged as "missing DELIMITED BY before the INTO clause". The check now accepts both `DELIMITED BY SIZE` and `DELIMITED SIZE` (and the same for a delimiter identifier/literal).
- Typed (prefixed) literals such as the hexadecimal `X'E2E3CFD3'` -- and likewise `N'..'`, `NX'..'`, `Z'..'`, `G'..'`, `U'..'`, `B'..'`, `H'..'`, `O'..'`, with either quote style -- are now stripped together with their prefix letter when the linter removes string literals from a line. Previously only the quoted part was removed, leaving a bare `X` that `undefined-variable` reported as an undefined variable (and that could confuse the other literal-aware rules).
- `alphanumeric-in-compute`: two consecutive arithmetic statements with no terminating period (for example a `COMPUTE` spanning several lines immediately followed by another `COMPUTE`) were merged into a single logical statement, so a name used in the second one was reported on the first one's line. A new `COMPUTE`/`ADD`/`SUBTRACT`/`MULTIPLY`/`DIVIDE` now closes the previous arithmetic statement, and the diagnostic is anchored to the physical line where the name actually appears instead of the first line of the statement.

## [1.27.0] - 2026-08-12

### Added
- New command `COBOL Lens: Trim Trailing Whitespace`, available in the editor context menu and the Command Palette: removes trailing spaces/tabs from every line of the document. In fixed format, lines with an unclosed string literal in the code area (columns 8-72) are skipped, since their trailing spaces are part of a literal value continued on the next line.

## [1.26.0] - 2026-08-10

### Added
- New linter rule `consecutive-periods`: flags two consecutive periods with no COBOL statement between them (e.g. `END-IF..`), which the Micro Focus compiler rejects with `1101-E No COBOL statement between periods.`. Detects both the same-line case (periods separated only by spaces) and the case where a lone period starts a new line right after a statement that was already terminated. Configurable via `cobolLens.linter.rules.consecutive-periods.enabled` / `.severity` (default: error).

## [1.25.11] - 2026-08-10

### Fixed
- `missing-period`: now also detects a user identifier starting in Area A (columns 8-11) right after a statement with no closing period. This is the same ambiguity flagged by the Micro Focus compiler as message `1069-E` ("Identifier in area A assumed procedure name. Period missing before it."): the compiler assumes the misplaced identifier is a new implicit paragraph name, which then corrupts the parsing of all the following code (often causing a long cascade of downstream errors). Reserved words (e.g. `IF`, `MOVE`) and legitimate paragraph/section headers are excluded, since those are already handled separately.

## [1.25.10] - 2026-08-07

### Fixed
- `unused-paragraph`: a paragraph reached only via `GO TO` (no `PERFORM`) was wrongly flagged as "defined but never called". Both `unused-paragraph` and `undefined-paragraph` now also track `GO TO` targets (including the multi-target `GO TO ... DEPENDING ON` form), not just `PERFORM`/`PERFORM ... THRU`.

### Changed
- `move-truncation`: the diagnostic message now states the `PICTURE` of both fields and the unit being compared, instead of two bare numbers whose meaning changed with the field category. For alphanumeric moves it reports characters and how many trailing ones are cut; for numeric moves it reports integer digits and makes explicit that the loss happens on the most significant digits after decimal point alignment (so a `PIC S9(15) COMP-3` moved into a `PIC S9(11)V99` no longer looks like it is being compared against the field's 13-byte physical size).

## [1.25.9] - 2026-08-07

### Fixed
- `redefines-size`: fixed false positives on numeric-edited PICTUREs. The clause was truncated at the first comma, so `PIC 99,99` was read as `PIC 99` (2 bytes instead of 5), and insertion characters (`,` `.` `/` `0` `+` `-` `*` `$` `CR` `DB`) were not counted at all in the size computation. Sizes are now computed with the same engine used by Show Record Layout, so a `REDEFINES` over fields with edited PICTUREs is no longer reported as mismatched.
- `move-truncation`: the same PICTURE truncation made an edited field like `PIC 99,99` look like a plain numeric `PIC 99`, which could produce wrong truncation warnings. Edited PICTUREs are now correctly classified and skipped by the rule.

## [1.25.8] - 2026-08-06

### Fixed
- Format Document: `SEARCH ALL`/`SEARCH` with `AT END` and `WHEN` clauses is now indented correctly instead of collapsing every line (`AT END`, `WHEN`, `END-SEARCH`, and the statements inside each branch) to the same column with spurious blank lines in between. `AT END` and `WHEN` now indent one level under `SEARCH`, the statements of each branch indent one level further, and `END-SEARCH` aligns back with `SEARCH`. Blank-line insertion (Stage 2) no longer treats `AT END` as a new statement, so no blank lines are inserted inside the `SEARCH` block.

## [1.25.7] - 2026-08-06

### Fixed
- `duplicate-variable`: fixed a `ReferenceError: copyStmtLines is not defined` that crashed the whole extension activation (not just the linter) when a variable name was defined in two or more different copybooks with the same name. This is more likely to happen on large real-world programs with many `COPY` statements, where it silently left every COBOL Lens feature (linter, navigation, hover, etc.) disabled for the workspace with no visible error. `updateDiagnostics` now also wraps the linter call in a try/catch and logs any future failure to the console instead of failing silently.

## [1.25.6] - 2026-08-05

### Fixed
- `undefined-variable`: no longer flags COBOL/CICS constructs that are not program variables: the `EXHIBIT [CHANGED] NAMED`, `READY TRACE` and `RESET TRACE` debugging statements; the `CURRENT-DATE` special register; the CICS EIB fields (`EIBRCODE`, `EIBRESP`, `EIBTIME`, etc., full field set); and the condition name argument of `DFHRESP(...)`/`DFHVALUE(...)` (e.g. `DFHRESP(NORMAL)`, `DFHVALUE(NOTFND)`). These keywords/registers are now also syntax-highlighted as reserved words instead of plain identifiers.
- `chars-after-period`: `ID DIVISION.` (the standard abbreviation for `IDENTIFICATION DIVISION.`) is now recognized as a valid division header, so lines like `PROGRAM-ID.`/`AUTHOR.` right after it are no longer flagged as invalid content after the period terminator. The same alias is now understood by the Go to Definition / symbol parser.

## [1.25.5] - 2026-08-05

### Fixed
- IF block scope bar: the vertical guide no longer has a gap on blank/short lines inside the block. It is now anchored at column 0 (always valid) and positioned with a `left: <col>ch` CSS offset instead of anchoring directly at the IF's column, which does not exist on lines shorter than that column.

## [1.25.4] - 2026-07-30

### Fixed
- `pic-missing`: level 78 items (constants defined with `VALUE`, e.g. `78 MAX-ELETAB VALUE 100.`) are no longer reported as missing a PIC clause. A level 78 is a constant and never carries a PIC. The rule now also skips COBOL 2002 `CONSTANT` items. This aligns the check with the standard cases that legitimately omit PIC (levels 66/78/88, group items, `USAGE INDEX`/`POINTER`, `COMP-1`/`COMP-2`).

## [1.25.3] - 2026-07-30

### Fixed
- Formatter: the `INTO` clause of a `STRING`/`UNSTRING` is now right-aligned to end at the same column as `STRING` even when the source operands span several continuation lines before `INTO`. Previously the operand continuation lines reset the right-align anchor, so `INTO` was aligned under the first operand instead of under `STRING`.

## [1.25.2] - 2026-07-22

### Fixed
- Formatter: in a compound `IF` condition the opening parenthesis of the first parenthesized sub-condition is no longer dropped. For example `IF (A NOT = SPACE AND LOW-VALUE)` is now reformatted keeping the leading parenthesis (`IF(A NOT = SPACE AND` / `LOW-VALUE)`), with the operands still aligned and the layout idempotent.

## [1.25.1] - 2026-07-22

### Fixed
- `undefined-variable`: variables defined in a copybook that is included with an inline `COPY` on the same line as a data item (for example `01 COMM-AREA-08. COPY PGCYCOMS.`) are no longer reported as undefined. The linter previously only detected `COPY` statements anchored at the start of the line, so the copybook symbols were not loaded; it now also recognizes a `COPY` that follows a period on the same line. String literals are stripped before the search so a `VALUE` containing the word `COPY` does not produce a false copybook reference.

## [1.25.0] - 2026-07-21

### Changed
- Formatter: a compound `IF` condition (one that contains `AND`/`OR`) is now reformatted into an aligned multi-line layout: each sub-condition on its own line with the operands aligned just after `IF`, `AND` placed at the end of the line and `OR` at the start of the next line, the opening parenthesis hanging one column to the left of the operand, and the comparison operators (`=`/`EQUAL`) and their values column-aligned within the same `IF`. This applies both to conditions already split across several lines (they are re-aligned) and to a compound condition written on a single line (it is split). Simple `IF` conditions, and `IF`s that carry an inline statement, are left untouched; the body stays indented inside the `IF` and the layout is idempotent.

## [1.24.0] - 2026-07-21

### Changed
- Formatter: a `PERFORM ... VARYING ... UNTIL ...` condition is now laid out with `UNTIL`/`OR`/`AND` each on its own line, right-aligned to end at the same column as `VARYING`. This applies both when the condition is written on a single line (it is split) and when it is already on multiple lines (it is re-aligned); a compound clause such as `OR (a AND b)` is broken so the inner `AND` also goes on its own line. The open parenthesis is attached to the keyword so the operands stay column-aligned, and a condition that overflows column 72 is recovered and reflowed. The layout is idempotent.

## [1.23.0] - 2026-07-21

### Changed
- Formatter: the `UNTIL`/`AND`/`OR` continuation lines of a `PERFORM ... VARYING` are now right-aligned to end at the same column as `VARYING` even when `VARYING` is on its own line (after a `PERFORM ... THRU` split across lines). Previously the right-alignment only applied when `PERFORM` and `VARYING` were on the same line.
- Formatter: the `INTO` clause of a `STRING`/`UNSTRING` placed on the next line is now right-aligned to end at the same column as `STRING`/`UNSTRING`, matching the `VARYING`/`UNTIL` style.
- Formatter structural spacing (`cobolLens.format.blankLines`): a blank line between two adjacent statements with a different verb (or a block verb) is now inserted also inside blocks (for example inside an `IF`), not only at the base column. The adjacency is now tracked per indentation level; consecutive statements with the same non-block verb still stay grouped.

## [1.22.1] - 2026-07-21

### Fixed
- Semantic highlighting: the characters of a `PICTURE` clause (for example the `X` in `PIC X(03)`) are no longer colored as a variable when they happen to match the name of a program symbol (such as a data item literally named `X`). The semantic layer now masks the picture string after `PIC`/`PICTURE`, so those characters keep the grammar color (numeric) instead of the variable color. Line length (and therefore token columns) is preserved.

## [1.22.0] - 2026-07-21

### Changed
- Formatter: when a statement is continued on the next physical line (the line has no leading verb and the previous line did not end with a period), the continuation operands are now aligned under the first operand of the opening line instead of falling back to the base column. For example an `INITIALIZE` whose operand list spills onto the next line keeps the operands aligned under the first one.
- Formatter: a `MOVE`/`ADD` split across physical lines is now rejoined onto a single line with the `TO` clause aligned to the picture column (45) when it fits within column 72. When it does not fit, it stays on two lines with the `TO` aligned to column 45. The continuation line that is emptied is left blank (the line-by-line edit model does not remove lines).

## [1.21.0] - 2026-07-21

### Changed
- Formatter structural spacing (`cobolLens.format.blankLines` / `cobolLens.format.sectionSeparators`): blank lines and separators are now inserted between blocks even when the statements do not end with a period. A line at base column that starts with a known COBOL verb now opens a new sentence (in COBOL a new verb begins a new statement even if the previous line had no terminating period), while block delimiters (`ELSE`, `WHEN`, `END-...`) do not. Previously a multi-line statement without a period kept the "sentence" open and suppressed all the blank lines/separators for the rest of the paragraph.
- Formatter structural spacing now also applies when formatting a SELECTION, not just the whole document. Format Selection formats the whole document internally (to get the correct block/adjacency context) and replaces only the selected block with its spaced version; blank lines/separators before the selection or right after its last line are not added, only those internal to the block. Format Document and Format Selection now behave the same way.
- Formatter: internal whitespace in PROCEDURE statements is now collapsed to a single space (for example `INITIALIZE   AREA` becomes `INITIALIZE AREA`), preserving spaces inside string literals. For `MOVE`/`ADD`, the `TO` alignment to the picture column keeps priority when enabled.

## [1.20.3] - 2026-07-21

### Fixed
- Linter `chars-after-period`: a `COPY` statement written on the same line after a data item's terminating period (for example `01 COMM-AREA-08.  COPY MEMBER.`) is no longer flagged as invalid content. This is valid COBOL -- the period closes the group entry and the copybook brings in the subordinate fields -- so the `COPY` after the period is not spurious. Genuine spurious content after a real sentence-terminating period is still reported.

## [1.20.2] - 2026-07-20

### Fixed
- Formatter, data items with a `VALUE` clause written on a separate continuation line: the item is now treated as a single logical entry. Previously each physical line was formatted on its own, so a `VALUE` clause on the following line was left isolated at the picture column (and could even run past column 72 when the literal was long). The formatter now rejoins the clause with its data item, keeps the clause keyword next to the `PICTURE` (`PIC X(42) VALUE`), and wraps only the long literal onto the next line under the variable name, so the result stays within column 72 and looks like a normal split item. The change is idempotent (a re-format is a no-op, because the wrapped literal line starts with a quote and is preserved) and falls back to the previous line-by-line behavior when a clean rejoin is not representable without removing lines.

## [1.20.1] - 2026-07-20

### Fixed
- Formatter idempotency (issue #1): re-formatting an already-formatted file is now a true no-op. A data item whose `VALUE` literal was wrapped onto a continuation line (either a closed literal placed under the variable name / at the picture column, or a long literal split across fixed-format continuation lines with a hyphen in column 7) was being shifted on a second pass, because the wrapped literal line was re-indented by the generic data-continuation logic. The formatter now recognizes that, in COBOL, no valid data item or statement can begin with a quotation mark: any line whose code starts with a quote is the continuation of a literal from the previous line and is left untouched, and lines inside a still-open literal are preserved as well. This keeps the layout stable across repeated formatting. Added a dedicated idempotency regression test covering copybook-only layouts, deep nesting, level-88 lists, `REDEFINES`/`OCCURS`/`OCCURS DEPENDING ON`, and data lines near/over column 72, for both the plain formatter and the structural-spacing (Stage 2) formatter.

## [1.20.0] - 2026-07-20

### Changed
- The fixed-format formatter is now enabled by default (`cobolLens.format.enabled` default changed from `false` to `true`), so `Format Document` (`Shift+Alt+F`) and format-on-save use the COBOL Lens formatter out of the box. The dedicated `COBOL Lens: Format Document` / `Format Selection` commands already worked regardless of this setting. Set `cobolLens.format.enabled` to `false` to opt out. Formatting still applies only to fixed-format source.
- Editor context menu (right-click): all COBOL Lens commands are now grouped together in a single contiguous block (separated from the built-in entries), instead of being scattered among them. The block lists `COBOL Lens: Show Record Layout`, `COBOL Lens: Expand Copybooks (Preview)`, `COBOL Lens: Toggle Comment`, `COBOL Lens: Format Selection` and `COBOL Lens: Format Document`, each keeping the `COBOL Lens:` prefix so they are easy to tell apart from the native commands.

### Fixed
- Inlay hints (field position/size): when a data item's `VALUE` literal overflows past column 72, the `pos N, M byte(s)` hint is now anchored at the end of the whole line instead of at column 72, so the label no longer appears in the middle of the literal value. Normal lines (code within column 72, with or without a sequence area in columns 73+) are unchanged.

## [1.19.1] - 2026-07-17

### Fixed
- Linter `missing-level`: an isolated literal on its own line after a completed data item (the previous line ends with a period) in `WORKING-STORAGE`/`LINKAGE`/`FILE SECTION` is now flagged as an invalid data entry (a level number is missing). Previously the rule only caught lines that start with a name; a stray literal such as `'ABC'.` was silently ignored. A valid multi-line `VALUE` continuation (where the previous line has no period) is still not flagged.

## [1.19.0] - 2026-07-17

### Added
- Formatter, IDENTIFICATION DIVISION: the value of each paragraph (`PROGRAM-ID`, `AUTHOR`, `DATE-WRITTEN`, ...) is now aligned to column 22 (one space after `DATE-WRITTEN.`), so the values line up.
- Formatter, FILE-CONTROL: `SELECT` entries are now laid out in the standard style. `SELECT` and the file name stay in Area B (column 12), each clause keyword (`ASSIGN TO`, `ORGANIZATION`, `ACCESS`, `RECORD KEY`, `ALTERNATE RECORD KEY`, `STATUS`, `RESERVE`, ...) is aligned to column 29 and its value to column 42, and the optional `IS`/`MODE` noise words are dropped. Unrecognized clauses are left untouched (no token is ever lost).
- Formatter structural spacing (`cobolLens.format.blankLines`): a blank line is now inserted before each `FD`/`SD` entry in the FILE SECTION except the first, and before each `SELECT` entry in FILE-CONTROL except the first, to separate the file descriptions and the file-control blocks.

## [1.18.0] - 2026-07-17

### Added
- Formatter: an inline `PERFORM <para> THRU <para>` written on a single line is now split so the `THRU` moves to the next line, indented one step below the `PERFORM` (matching the standard style), when `cobolLens.format.indentThru` is on.

### Changed
- Formatter structural spacing (`cobolLens.format.blankLines`): the blank-line rule between statements is now clearer. A blank line separates two consecutive statements unless they start with the same non-block verb (so consecutive `MOVE`/`DISPLAY`/... stay grouped, while different verbs or block statements `IF`/`EVALUATE`/`PERFORM`/`SET`/`SEARCH` are separated). A blank line is also inserted after the `PROCEDURE DIVISION` header (before the first statement). Debug lines (a `D` in column 7) are now handled at their real code column.

### Fixed
- Formatter separators/blank lines: a finalization paragraph whose name ends in `-FINE` (for example `F0000-FINE`) is no longer mistaken for an exit paragraph. Only paragraphs ending in `-EX`, `-EXIT` or `-USCITA` are treated as exit paragraphs (they get a blank line); all other main paragraphs correctly receive the `*----` separator and the blank line after their header.

## [1.17.0] - 2026-07-17

### Added
- Formatter, long literal continuation: when a `VALUE` literal is too long to fit on one line even starting at the variable name column, it is now split across multiple lines using fixed-format continuation (a hyphen in column 7 and a quotation mark in Area B). The literal content is preserved exactly (intermediate lines are filled through column 72 and the fragments concatenate back to the original). Only simple single literals are split (no embedded quotes, nothing after the closing quote); anything else is left on one best-effort line rather than risk altering the value. In the rare boundary case where the content would exactly fill the lines and leave an empty closing fragment, the literal is left intact instead of being split.

## [1.16.0] - 2026-07-17

### Changed
- Formatter, data item overflow: the `PIC` clause now stays anchored at the configured picture column (45 by default) even when a long `VALUE` literal would push the line past column 72. When the whole item no longer fits on one line, the `VALUE` literal is wrapped to the next line: it starts at the picture column (under the `P` of `PIC`) when it fits there, otherwise it starts at the variable name column (which leaves more room). The formatter also recovers a literal whose tail had spilled past column 72 into the identification area (detected via an unterminated string literal in columns 8-72), so re-formatting such a line produces valid fixed-format code instead of leaving code in the identification area.

## [1.15.0] - 2026-07-17

### Added
- Formatter, structural spacing (opt-in, whole-document only). Two new settings add the visual structure typical of the target style without ever touching a line of code: `cobolLens.format.sectionSeparators` inserts a comment separator line (`*----`) before each DIVISION (except IDENTIFICATION), before the WORKING-STORAGE/LINKAGE/FILE sections and before each main PROCEDURE paragraph (exit paragraphs such as `-EX`/`-EXIT` get a blank line instead of a separator); `cobolLens.format.blankLines` inserts blank lines in the PROCEDURE DIVISION to separate logical blocks (after a main paragraph header, before an exit paragraph, and between two consecutive base-level statements when at least one is `IF`/`EVALUATE`/`PERFORM`/`SET`/`SEARCH`, while consecutive `MOVE`/`ADD`/... stay grouped). Both are off by default.
- Both features are insert-only and idempotent (existing separators and blank lines are never duplicated) and are protected by a safety invariant: before applying them the formatter verifies that the sequence of real code lines is unchanged; if anything would differ it falls back to the plain (Stage 1) formatting, so code can never be corrupted. Structural spacing is applied only when formatting the whole document (not a selection).

## [1.14.0] - 2026-07-17

### Added
- Configurable fixed-format formatter. Four new settings let you tailor the layout without giving up the sensible defaults: `cobolLens.format.pictureColumn` (column where the `PIC`/`VALUE` clause is aligned, default 45), `cobolLens.format.indentStep` (spaces per indentation level for both data nesting and PROCEDURE blocks, default 3), `cobolLens.format.alignMoveTo` (align the `TO` of `MOVE`/`ADD` to the PIC column, default on), and `cobolLens.format.indentThru` (indent a `THRU`/`THROUGH` continuation one level below its `PERFORM`, default on).
- Procedure copybooks: a copybook made of statements only (no `DIVISION` headers) is now detected and formatted as PROCEDURE code (Area B plus block indentation), instead of being treated as a data record. Detection scans the first non-comment lines for a leading COBOL verb. Data copybooks keep their previous behavior.

### Changed
- The `SET` statement is now always kept tight (single spaces): its `TO` is no longer pushed to the PIC column, while `MOVE`/`ADD` alignment stays configurable via `cobolLens.format.alignMoveTo`.

## [1.13.0] - 2026-07-17

### Added
- Getting Started walkthrough: new "Master your copybooks" step that showcases the Copybook Dependencies tree and the Expand Copybooks (Preview) command, including nested `COPY` and `COPY ... REPLACING`, all without a compiler.

### Changed
- Aligned the linter rule count to 48 across the extension description, the walkthrough and the localized strings (the README was already updated in 1.12.0). The extension ships 48 configurable rules.

## [1.12.1] - 2026-07-16

### Fixed
- Linter on copybooks opened directly: data-oriented rules (such as `missing-period` and `pic-missing`) now run when a data copybook is the active file. Previously these rules never fired on a standalone copybook because they only activated inside a recognized `WORKING-STORAGE`/`LINKAGE`/`FILE SECTION`, which a copybook fragment does not contain; missing final periods on data items (for example the fields of a record layout) were therefore not reported. A data copybook (a fragment with no `DIVISION`/`SECTION` headers whose first code line is a level-number entry) is now treated as a data-section context. Procedure copybooks are unaffected and keep their previous behavior (no false positives).

## [1.12.0] - 2026-07-15

### Added
- Copybook Dependencies view: a new "COBOL Copybook Dependencies" tree in the Explorer shows the nested `COPY` dependency tree of the active COBOL file. Copybooks are resolved through the same folders/extensions used elsewhere; nested copies are expanded recursively, unresolved copybooks are flagged as "not found", and recursive includes are marked "recursion" without looping. Click an item to open the copybook; a refresh button in the view title rebuilds the tree (it also refreshes automatically when you switch or save files).
- Record Layout, advanced Data Division: `OCCURS ... DEPENDING ON` tables are now recognized and shown with a `OCCURS m TO n DEPENDING ON obj` note and a distinct highlight; `REDEFINES` rows are highlighted and now show which field they redefine (`REDEFINES target`), making overlapping storage easy to spot.
- New linter rule `odo-not-last`: a table described with `OCCURS DEPENDING ON` must be the last item in its record (nothing with storage may follow it, only its own subordinates). Configurable via `cobolLens.linter.rules.odo-not-last.enabled` / `.severity` (default: error).
- Highlight Occurrences can now distinguish read from write (opt-in, off by default). When you place the cursor on a data item, occurrences where the item is a write target are shown with a distinct built-in color (orange) and reads/subscripts with another (blue), independently of the color theme -- no manual color setup needed. Recognized writes: `MOVE ... TO`, `COMPUTE`, `SET`, `ADD`/`SUBTRACT`/`MULTIPLY`/`DIVIDE` with `TO`/`FROM`/`BY`/`INTO`/`GIVING`/`REMAINDER`, `INITIALIZE`, `ACCEPT`, `STRING`/`UNSTRING ... INTO`, `INSPECT ... TALLYING`, `PERFORM VARYING`, `READ`/`RETURN ... INTO`; everything else (including subscripts) stays a read. Enable it with the setting `cobolLens.documentHighlight.distinguishReadWrite` set to `true` (Settings UI: search "COBOL Lens read write", or add `"cobolLens.documentHighlight.distinguishReadWrite": true` to settings.json). When on, it replaces the standard occurrence highlight for COBOL files.

### Fixed
- Editor context menu: the `Show Record Layout` entry now shows the `COBOL Lens:` prefix (`COBOL Lens: Show Record Layout`), consistent with the other COBOL Lens context-menu commands. The `COBOL Lens:` prefix is now part of the command title instead of the command `category` (which VS Code shows only in the Command Palette, not in the context menu).

## [1.11.1] - 2026-07-15

### Fixed
- Editor context menu: the `Expand Copybooks (Preview)` entry now shows the `COBOL Lens:` prefix (`COBOL Lens: Expand Copybooks (Preview)`), so it is easy to tell apart from the built-in right-click commands. The `COBOL Lens:` prefix is now part of the command title instead of the command `category` (which VS Code shows only in the Command Palette, not in the context menu).

## [1.11.0] - 2026-07-15

### Added
- Hover for condition names (`88` level): hovering a level-88 item now shows the parent data item it qualifies and its `VALUE`(s), including value lists and `THRU` ranges. Conversely, hovering a data item that owns condition names lists them with their values, so you can see all the `88` flags of a field at a glance.
- Expand Copybooks (Preview): new command `COBOL Lens: Expand Copybooks (Preview)` (Command Palette and editor context menu) that opens a read-only virtual document with every `COPY` expanded inline, including nested copybooks and `COPY ... REPLACING` (pseudo-text substitution). Unresolved or recursive copies are left in place with a note, and code that precedes a `COPY` on the same line is preserved. No compiler required.
- Embedded SQL/CICS support: `EXEC SQL`/`EXEC CICS`/`EXEC DLI ... END-EXEC` blocks that span multiple lines are now foldable, and hovering a host variable (a name prefixed with `:`) shows a "Host variable" note in addition to the resolved COBOL field. Go to Definition, Find All References and Highlight Occurrences already work on host variables (the leading `:` is not part of the name).

### Fixed
- Field size calculation (hover, inlay hints, Record Layout): a `USAGE` keyword that appeared only as part of a data name (for example `WS-ANNO-COMP`, `WS-BINARY-FLAG`, `WS-INDEX-KEY`) was wrongly interpreted as the actual usage, giving incorrect byte sizes (e.g. `PIC 9(004)` counted as 2 bytes instead of 4). Usage keywords (`COMP`, `COMP-1..5`, `COMPUTATIONAL*`, `BINARY`, `PACKED-DECIMAL`, `INDEX`, `POINTER`) are now recognized only when they are standalone tokens, not when they are a hyphenated part of an item name. This also corrects the size of groups and `REDEFINES` areas that contain such fields.

## [1.10.0] - 2026-07-14

### Added
- Program-to-program navigation on `CALL` statements: Go to Definition (`F12` / `Ctrl+Click`) and clickable links now resolve the called program to its source file in the workspace. Both literal calls (`CALL 'PROGNAME'` / `CALL "PROGNAME"`) and indirect calls through a data item are supported; for an indirect call the target variable is resolved to its `VALUE` literal when available. Comment lines and `END-CALL` are ignored, and an unresolved `CALL variable` still falls back to jumping to the variable definition.
- Two new settings control the lookup, mirroring the copybook resolution:
  - `cobolLens.programFolders`: folders (relative to the workspace root) to search for called programs (empty string = workspace root).
  - `cobolLens.programExtensions`: extensions to try when resolving called programs (empty string = no extension).
- Signature Help now recognizes the full set of COBOL intrinsic functions (over 90), covering the ISO 2014/2023 standard and Micro Focus / Rocket extensions: formatted date/time (`FORMATTED-DATE`, `FORMATTED-DATETIME`, `FORMATTED-TIME`, `FORMATTED-CURRENT-DATE`, `INTEGER-OF-FORMATTED-DATE`, `SECONDS-FROM-FORMATTED-TIME`, `SECONDS-PAST-MIDNIGHT`), financial (`ANNUITY`, `PRESENT-VALUE`), statistics (`STANDARD-DEVIATION`, `VARIANCE`, `MIDRANGE`), math constants (`PI`, `E`), sign/parts (`SIGN`, `FRACTION-PART`, `HIGHEST-ALGEBRAIC`, `LOWEST-ALGEBRAIC`), exception (`EXCEPTION-FILE`, `EXCEPTION-LOCATION`, `EXCEPTION-STATEMENT`, `EXCEPTION-STATUS`), validation (`TEST-NUMVAL`, `TEST-NUMVAL-C`, `TEST-NUMVAL-F`, `TEST-DATE-YYYYMMDD`, `TEST-DAY-YYYYDDD`, `TEST-FORMATTED-DATETIME`), locale (`LOCALE-COMPARE`, `LOCALE-DATE`, `LOCALE-TIME`, `LOCALE-TIME-FROM-SECONDS`), national/Unicode (`NATIONAL-OF`, `DISPLAY-OF`, `CHAR-NATIONAL`, `ULENGTH`, `UPOS`, `USUBSTR`, `UVALID`, `UWIDTH`, `USUPPLEMENTARY`), and more (`CONCATENATE`, `SUBSTITUTE`, `BYTE-LENGTH`, `STORED-CHAR-LENGTH`, `NUMVAL-F`, `COMBINED-DATETIME`, `STANDARD-COMPARE`, `BOOLEAN-OF-INTEGER`, `INTEGER-OF-BOOLEAN`).

### Fixed
- Formatter on copybooks: a copybook that contains only a data layout (level numbers `01/05/...` without the `DATA DIVISION` header) is now indented hierarchically with the `PIC` clauses aligned, instead of being flattened to Area A with misplaced `PIC` columns. Any line that starts with a level number (or `FD/SD/RD/CD`, or continues an open data clause) is now treated as a data item even outside an explicit `DATA DIVISION`.

## [1.9.0] - 2026-07-13

### Added
- Document Highlight: placing the cursor on a symbol (variable, paragraph or section) now highlights every occurrence of that name in the current file. The definition, when it is in the same file, is marked as a write occurrence. Comments and string literals are ignored. Controlled by the new `cobolLens.documentHighlight.enabled` setting (on by default).
- Signature Help for COBOL intrinsic functions: while typing a `FUNCTION name(...)` call the editor shows the parameter hints for the function, with the current argument highlighted (it follows the commas, handles nested calls, and ignores commas inside string literals). Covers a curated set of common Micro Focus / Rocket intrinsic functions (`LENGTH`, `NUMVAL`, `NUMVAL-C`, `MOD`, `REM`, `MAX`, `MIN`, `SUM`, `MEAN`, `MEDIAN`, `SQRT`, `ABS`, `INTEGER`, `TRIM`, `UPPER-CASE`, `LOWER-CASE`, `REVERSE`, date/time and trigonometric functions, and more). Controlled by the new `cobolLens.signatureHelp.enabled` setting (on by default).

### Fixed
- Syntax highlighting: date literals (e.g. `2026-07-14`) after `DATE-WRITTEN`, `DATE-COMPILED` and similar IDENTIFICATION DIVISION headers are now highlighted with the same color as the `PROGRAM-ID` value instead of appearing in plain white.

## [1.8.0] - 2026-07-13

### Added
- Seven new semantic linter rules (all configurable via `cobolLens.linter.rules.<rule>.enabled` / `.severity`):
  - `duplicate-paragraph` (error): two paragraphs with the same name in the same section, which makes `PERFORM` ambiguous. Scope is reset at each `SECTION` boundary, so the same name in different sections is allowed.
  - `alter-statement` (warning): use of the `ALTER` statement, which rewrites a `GO TO` target at runtime and makes control flow unpredictable.
  - `next-sentence` (warning): use of `NEXT SENTENCE`, deprecated and fragile; use `CONTINUE` instead.
  - `evaluate-without-when-other` (warning): an `EVALUATE` closed by `END-EVALUATE` that has no `WHEN OTHER` default branch. Nested `EVALUATE` blocks are handled; `EVALUATE` closed by a period is not flagged to avoid false positives.
  - `perform-varying-without-until` (warning): a `PERFORM VARYING` with no `UNTIL` clause (risk of an infinite loop). The `UNTIL` is also detected on continuation lines.
  - `level-88-without-parent` (error): a level `88` condition-name that is not subordinate to any parent data item.
  - `move-truncation` (warning): a `MOVE` into a destination with a smaller `PIC` (silent truncation). Conservative: it compares only pure alphanumeric or pure numeric elementary items (no editing symbols, no `OCCURS`, no subscripts/reference modification), and copybook fields are included.
- The integrated linter now ships 47 rules (was 40).

## [1.7.0] - 2026-06-25

### Added
- Inline suppression comments for linter diagnostics. Inside a COBOL comment (either a full-line comment with `*`/`/` in column 7, or an inline `*>` comment) you can now write directives to silence specific rules:
  - `cobol-lens-disable-next-line [rules...]` suppresses the given rules on the next code line.
  - `cobol-lens-disable-line [rules...]` suppresses the given rules on the current line (useful with an inline `*>`).
  - `cobol-lens-disable [rules...]` suppresses from that point onward.
  - `cobol-lens-enable [rules...]` re-enables from that point onward.
  With no rule ids the directive applies to ALL rules. A `--` separator introduces an optional free-text reason that is ignored. Example: `      * cobol-lens-disable-next-line no-goto -- legacy jump`.
- Two new Quick Fixes on every COBOL Lens diagnostic: "Suppress '<rule>' on this line" (inserts a `cobol-lens-disable-next-line` comment above the flagged line) and "Suppress '<rule>' in the entire file" (inserts a `cobol-lens-disable` comment at the top of the file).
- New setting `cobolLens.linter.suppressions.enabled` (default `true`) to turn the inline suppression comments and the related Quick Fixes on or off.

## [1.6.0] - 2026-06-25

### Changed
- Double-clicking a COBOL identifier now selects the whole hyphenated name (e.g. `EX-VAL-CAMPO-DECOD`) instead of stopping at a single segment like `CAMPO`. This is achieved by removing the hyphen `-` from `editor.wordSeparators` for the `cobol` language (set as a default in the extension), so word selection, Ctrl+F "find selection" and double-click highlight treat hyphenated COBOL names as a single word.

## [1.5.4] - 2026-06-24

### Fixed
- `empty-paragraph`: paragraphs that contain only `EXIT`/`CONTINUE` are no longer flagged when they are the target of a `PERFORM ... THRU <name>` (or `THROUGH`), since such a paragraph is the intentional terminator of a perform range. The name-based exclusion now also covers the common `EX-` prefix convention (in addition to the `-EX`, `-EXIT`, `-FINE`, `-END`, `-X` suffixes). This makes the rule less aggressive on legacy code that uses THRU ranges.

## [1.5.3] - 2026-06-24

### Added
- New command `COBOL Lens: Toggle Comment` (default keybinding `Ctrl+K Ctrl+/`, the `oem_2` key, which on an Italian keyboard is the u-grave key, in the COBOL editor) that comments/uncomments the selected lines (or the cursor line). In fixed format it sets/clears the `*` in column 7; in variable/free format it adds/removes the inline `*>` comment. If every non-blank target line is already commented it uncomments, otherwise it comments. Works on multi-line selections.
- New commands `COBOL Lens: Format Document` and `COBOL Lens: Format Selection`, available from the editor context menu and the Command Palette (the titles include the `COBOL Lens:` prefix so they are easy to tell apart from the built-in ones in the right-click menu). Unlike VS Code's built-in "Format Document With...", "Format Selection" formats only the selected lines. These dedicated commands also run regardless of the `cobolLens.format.enabled` toggle (they are explicit user actions), while still applying only to fixed-format source.

### Changed
- Formatter: in an `EVALUATE`, the `WHEN` branches are now aligned to the same column as `EVALUATE` (instead of being indented one level under it); the statements inside each `WHEN` branch are indented 3 spaces. `END-EVALUATE` stays aligned with `EVALUATE`.
- Linter rule `no-goto` is now a `warning` instead of an `error`, and its message is now advisory: it suggests avoiding `GO TO` (which makes the control flow harder to follow and maintain) in favor of `PERFORM` and `IF`/`EVALUATE`, rather than stating it is forbidden. This avoids flooding legacy programs (where `GO TO` is common) with blocking errors.
- Linter rule `empty-paragraph`: exit-only paragraphs are now recognized by more naming conventions. In addition to `-EX`, names ending in `-EXIT`, `-FINE`, `-END` or `-X` that contain only `EXIT`/`CONTINUE` are no longer flagged, since they are intentional exit paragraphs.

### Fixed
- `undefined-variable`: index names declared in an `OCCURS ... INDEXED BY` clause are no longer reported as undefined. Both the single-index form and multiple indexes (`INDEXED BY IDX-1 IDX-2`) are recognized, whether the clause is on the same line as the level item or on a continuation line. The same index names are now also indexed by the parser, so Go to Definition, hover, Find All References and Rename work on them.
- `chars-after-period`: a paragraph header followed by a statement on the same line (the common `EX-ELABORA. EXIT.` idiom) is no longer flagged. The period that closes the paragraph name is not a sentence terminator, so the statement after it is valid; genuine spurious content after a real sentence-terminating period is still reported.

## [1.5.2] - 2026-06-24

### Changed
- Linter rule `uppercase` (COBOL code must be uppercase) is now disabled by default (`cobolLens.linter.rules.uppercase.enabled` default changed from `true` to `false`). Enable it explicitly if you want the uppercase check.

## [1.5.1] - 2026-06-24

### Changed
- Syntax highlighting: compiler directives (`$SET ...`, `>>` free-format directives) are now colored blue instead of purple. The TextMate scope changed from `keyword.control.directive.cobol` to `keyword.other.directive.cobol` so default dark themes render them blue.

### Fixed
- Syntax highlighting: the `FD` file description indicator is now colored like a keyword (purple) instead of as a plain identifier, consistent with the `SD`/`RD`/`CD` indicators which were already highlighted. A dedicated `file-description` grammar rule now covers all four level indicators (`FD`, `SD`, `RD`, `CD`).

## [1.5.0] - 2026-06-23

### Added
- Getting Started walkthrough. On first install (and from `Help > Welcome`) the extension now shows a "Get Started with COBOL Lens" walkthrough with a guided overview of the main features: why it is standalone (no compiler, no language server, no network), symbol and copybook navigation (including nested `COPY ... REPLACING`), the byte layout tools computed without a compiler (hover size, inlay hints, Record Layout panel), the 40-rule real-time linter with Quick Fixes, the IF/ELSE/END-IF block visualization with scope bars, code completion and snippets, and how to configure copybook folders and source format. The walkthrough is purely declarative and the layout step links straight to the `COBOL Lens: Show Record Layout` command. The walkthrough opens automatically only once, the very first time the extension is installed (it is opened to the side, without stealing focus, and never shown again); this one-time auto-open can be disabled with the new setting `cobolLens.showWelcomeOnStartup` (default `true`).

## [1.4.0] - 2026-06-23

### Added
- Syntax highlighting tailored for the Micro Focus / Rocket COBOL dialect. The extension now ships its own TextMate grammar so colors work standalone, without requiring any other COBOL extension. Coverage includes: DIVISION/SECTION headers, paragraph and section names, data level numbers (01-49, 66, 77, 78, 88), PICTURE strings (including edited and `S9(n)V9(n)` forms), USAGE types (`COMP`/`COMP-1..5`/`COMP-X`/`BINARY`/`PACKED-DECIMAL`/`POINTER`/`NATIONAL`...), statements/verbs, control flow and all `END-*` scope terminators, conditional operators, data/environment clauses, intrinsic `FUNCTION` calls, figurative constants, object-oriented headers (`CLASS-ID`/`METHOD-ID`...), `COPY`/`REPLACING`, embedded `EXEC SQL`/`EXEC CICS`/`EXEC DLI` blocks, compiler directives (`$SET`, `>>`), fixed-format comments (column 7) and debug lines (`D` in column 7), inline `*>` comments, the identification area (columns 73+ rendered as comment), numeric and string literals (including `X"..."`/`N"..."` and doubled-quote escapes). A broad reserved-word list colors the long tail of MF/Rocket keywords.
- New setting `cobolLens.syntaxHighlighting.enabled` (default `true`) to enable/disable an additional semantic coloring layer that highlights variables, paragraphs/sections and copybooks using the extension's symbol index. The base TextMate highlighting always stays active; the linter and navigation features are unaffected by this toggle.
- Quick Fixes (light bulb / Code Actions) for selected linter diagnostics. Most fixes only add text or normalize case (`end-structure` inserts the matching `END-IF`/`END-PERFORM`/`END-EVALUATE`/`END-CALL`... on its own line, aligned to the opening statement, moving the closing period after it; `missing-period` adds the trailing period; `uppercase` converts the code to UPPERCASE while preserving string literals; `missing-stop-run` appends a `GOBACK.` line; `missing-level` inserts a level number inferred from the previous data item; `missing-file-status` adds a `STATUS FS-<file>` clause to the `SELECT` sentence (on its own line, before the period; the status variable is named after the file and must then be defined in WORKING-STORAGE)). A few column-alignment fixes realign a single keyword by adjusting whitespace only, without deleting content: `pic-alignment` moves `PIC` to column 45, `move-to-alignment` moves the `TO` of a `MOVE` to column 45, `select-col12` realigns `SELECT` to column 12, and `assign-col29` realigns the `ASSIGN`/`ORGANIZATION`/`ACCESS`/`STATUS`/`RECORD KEY` clause to column 29. Controlled by the new setting `cobolLens.codeActions.enabled` (default `true`).
- Symbol rename (`F2`) for variables, paragraphs and sections. All whole-word occurrences in the current program are renamed at once, skipping comments and string literals; the new name is validated as a COBOL identifier (letters/digits/hyphens, max 30 chars, not a reserved word). By default symbols defined in a copybook are not renamed inside the (shared) copybook file; enable `cobolLens.rename.includeCopybooks` to also rename them there. Controlled by the new setting `cobolLens.rename.enabled` (default `true`).
- Code completion (IntelliSense) for COBOL symbols and keywords, built on the extension's symbol index. It suggests data item (variable) names and paragraph/section names defined in the current program, plus a curated list of common COBOL verbs and keywords. After `PERFORM`, `GO TO`, `THRU`/`THROUGH` only paragraph and section names are offered (variables and keywords are suppressed) and they are sorted first. The existing `COPY` copybook completion is preserved. Controlled by the new setting `cobolLens.completion.enabled` (default `true`), with per-category sub-toggles `cobolLens.completion.variables`, `cobolLens.completion.paragraphs` and `cobolLens.completion.keywords` (all default `true`).
- Workspace symbol search (`Ctrl+T`, "Go to Symbol in Workspace"). Variables, paragraphs and sections defined across every COBOL file in the workspace can be searched with fuzzy matching; selecting a result jumps to its definition. Only symbols defined in each file are listed (copybook expansions are not duplicated). Controlled by the new setting `cobolLens.workspaceSymbols.enabled` (default `true`).
- CodeLens reference counts above each paragraph and section definition (e.g. `3 references`). Clicking the lens opens the references peek with every `PERFORM`/`GO TO` usage in the file. Off by default; enable with the new setting `cobolLens.codeLens.enabled`.
- Call Hierarchy (`Show Call Hierarchy`) for paragraphs and sections. Incoming calls list the paragraphs that `PERFORM`/`GO TO` the selected one; outgoing calls list the paragraphs it executes. `PERFORM ... THRU/THROUGH` ranges are resolved to both endpoints. A dedicated keybinding `Ctrl+Alt+H` (active only in the COBOL editor) is provided, since the default `Shift+Alt+H` can collide with other commands. Controlled by the new setting `cobolLens.callHierarchy.enabled` (default `true`).
- Fixed-format formatter (`Format Document` / `Format Selection`). It reindents the code area (col 8-72) while preserving the sequence area (col 1-6) and the identification area (col 73+), and leaves comments and continuation lines untouched. Rules: DIVISION/SECTION headers, paragraphs and `01`/`77` levels (plus `FD`/`SD` and the standard IDENTIFICATION/ENVIRONMENT paragraphs) go to Area A (col 8); data items are indented hierarchically by 3 spaces per nesting level (`88` items as children of the current item); exactly one space separates a level number from its name (and `FD`/`SD` from the file name); the `PIC` clause is aligned to column 45 (for `88` items the `VALUE` clause is aligned to the column of the parent item's `VALUE` when present, otherwise to column 45, so condition values line up under the value they qualify), with following clauses kept one space apart; PROCEDURE statements start at col 12 and nested blocks (`IF`/`ELSE`, `EVALUATE`/`WHEN`, inline `PERFORM`) indent 3 spaces per level, the `TO` keyword of `MOVE`/`SET`/`ADD` is aligned to column 45, the continuation of a `PERFORM VARYING` condition aligns `UNTIL` under the third letter of `VARYING` and right-aligns the following `AND`/`OR` connectors to the end of `VARYING`, and the sentence-terminating period closes all open scopes; all trailing spaces are trimmed. When aligning to column 45 would push a line past column 72, the gap before `PIC`/`TO`/`VALUE` is reduced progressively (down to a single space) without dropping any content; a data item whose clauses still do not fit is split across lines aligned to column 45. Only runs when the source format is `fixed`. Off by default; enable with the new setting `cobolLens.format.enabled`.
- Inlay hints showing the byte position and size of each DATA DIVISION field. At the end of every data definition line the extension renders the field's 1-based byte position (from the start of its `01` record) and its size in bytes, computed from the PICTURE, USAGE (`DISPLAY`/`COMP`/`COMP-3`/`COMP-1`/`COMP-2`/`INDEX`/`POINTER`...) and `OCCURS`; `REDEFINES` items overlay the redefined area, groups report their total area size, and `88`/`66` levels (no storage) are skipped. Hints reflect the `cobolLens.language` setting. On by default; disable with the new setting `cobolLens.inlayHints.enabled`. The new setting `cobolLens.inlayHints.display` chooses where the information is shown: `inline` (default) as inlay hints at the end of the line, or `hover` to show it only inside the symbol hover tooltip (less intrusive).
- Record layout view. The command `COBOL Lens: Show Record Layout` (also in the editor context menu) opens a side panel listing every DATA DIVISION record of the active file with, for each field, its level, name (indented by nesting depth), 1-based start and end byte offsets, size in bytes and notes (group, `REDEFINES`, `OCCURS n`, from copybook, no storage). Each `01`/`77` record restarts at offset 1 and shows its total size. Off by default; enable with the new setting `cobolLens.recordLayout.enabled`.
- Code snippets for common COBOL constructs, offered as completion items: block statements (`if`, `ifelse`, `evaluate`, `performuntil`, `performvarying`, `performtimes`, `performthru`, `call`, `read`, `string`, `unstring`), DATA DIVISION items with parametric PICTURE clauses (`group`, `picx`, `pic9`, `pics9`, `comp3`, `comp`, `value`, `level88`, `occurs`) and structure/skeleton helpers (`select`, `fd`, `paragraph`, `program`). Each snippet uses tab stops and placeholders. On by default; disable with the new setting `cobolLens.snippets.enabled`.

### Fixed
- `chars-after-period`: no longer reports false positives on periods that are not statement terminators. A period is now treated as a terminator only when followed by a space or end of line, so the decimal point in numeric literals (`VALUE 12.50.`) and the editing period inside PICTURE strings (`PIC ZZ,ZZ9.99-.`) are ignored. The `SOURCE-COMPUTER.`/`OBJECT-COMPUTER.` paragraph headers of the CONFIGURATION SECTION (e.g. `SOURCE-COMPUTER. IBM-370.`) are also no longer flagged.

### Notes
- The grammar uses a dedicated scope name (`source.cobol.lens`) to avoid the TextMate scope-mapping collision warning when another COBOL extension (which uses `source.cobol`) is also installed.

## [1.3.2] - 2026-06-19

### Changed
- `ifBlockHighlight.scopeBars`: the scope bars are now rendered as thin (1px) vertical guide lines anchored to the indentation column of each `IF` block (like bracket-pair guides), instead of stacked flush against the left margin. Nested blocks now get their own colored line, staggered to the right, which makes each block's scope much easier to follow.
- `ifBlockHighlight.scopeBars`: the bars are now drawn as an absolutely-positioned overlay so they always stay on top of the editor's native indentation guides (including the white active-indent guide), which previously hid the bar when both fell on the same column.
- `ifBlockHighlight.scopeBars`: the bars are now shown only for the IF blocks that contain the cursor line (matching the behavior of the IF/ELSE/END-IF keyword boxes), reducing visual noise on files with many IF statements. When the cursor is nested deep, all enclosing blocks' bars are shown.

### Fixed
- `ifBlockHighlight.scopeBars`: the colored scope bars are now actually rendered. They were never drawn because the decoration used the unsupported `borderLeft` shorthand, which the VS Code decoration API ignores.
- IF block scope detection now correctly closes nested blocks when an `END-IF` is missing: an `ELSE` is paired with the innermost `IF` that does not yet have one (COBOL semantics), implicitly closing already-complete inner blocks. Previously the outer block was left open until the terminating period, so the scope bar overshot to the end of the paragraph.

## [1.3.1] - 2026-06-15

### Changed
- Marketplace discoverability: refreshed the extension `description` and `keywords` (added `micro focus`, `rocket cobol`, `enterprise developer`, `go to definition`, `navigation`, `intellisense`, `fixed format`, `variable format`).
- Hover tooltips are now localized and follow the `cobolLens.language` setting (`auto`/`it`/`en`), matching the linter behavior. Labels such as variable/group type, line, size, and the copybook hover text are shown in Italian or English accordingly.

### Added
- README: Marketplace badges (version, installs, downloads, rating) and a `Feedback and Community` section linking to bug reports, feature requests, and GitHub Discussions.
- `CONTRIBUTING.md` with guidance on reporting bugs, proposing features and linter rules, and running the tests.
- GitHub issue templates for bug reports and feature requests, plus a discussions/marketplace contact-links config.
- `SECURITY.md` with a security policy pointing to GitHub private vulnerability reporting.

### Fixed
- Go to Definition, Find All References and hover now work when a single `.CBL` file is opened without an open workspace folder: the file folder is used as the root instead of returning no symbols.
- `undefined-variable`: no longer reports false positives for words inside an unterminated string literal (for example when the closing quote falls beyond column 72 in fixed format). The literal content is now stripped up to the end of the line.

## [1.3.0] - 2026-06-15

### Added
- Hover now shows the size in bytes of a field or group. Hovering over a group item without a PIC (e.g. `01 WS-SAVE-CHIAVE` with `02` sub-fields) displays the total area size as the sum of its sub-fields (e.g. `Dimensione area: 22 byte`); hovering over an elementary item shows its own size (e.g. `Dimensione: 4 byte`).
- Size computation handles `DISPLAY`, `COMP-3`/`PACKED-DECIMAL`, `COMP`/`COMP-4`/`COMP-5`/`BINARY`, `COMP-1`, `COMP-2`, `INDEX` and `POINTER` usages, `OCCURS n` multiplication, nested sub-groups, and `FILLER` fields. `REDEFINES` items and levels 66/88 are excluded from the total.
- Size computation also supports data items defined across multiple physical lines (continuation lines are joined) and groups that include a nested `COPY` (the copybook fields are expanded inline and counted in the group total).

## [1.2.2] - 2026-06-11

### Fixed
- Rule `move-alphanumeric-to-numeric`: table subscript/index in destination (e.g. `MOVE ALFA TO TABLE-FIELD (I2)`) was incorrectly flagged -- `I2` is an index, not the destination variable. Parenthesized subscripts and reference modifications are now stripped before checking destination types.

## [1.2.1] - 2026-06-10

### Fixed
- Rule `move-alphanumeric-to-numeric` now also classifies variables defined in copybooks: a `MOVE` of an alphanumeric value into a numeric field declared via `COPY` (e.g. `MOVE 'TEST' TO WS-NUM` where `WS-NUM PIC 9(n)` lives in a copybook) is now correctly reported
- Rule `alphanumeric-in-compute` benefits from the same fix: alphanumeric variables declared in copybooks are now recognized in arithmetic statements
- `REPLACING` clauses on the `COPY` are applied when classifying copybook variables

## [1.2.0] - 2026-06-09

### Added
- New linter rule `move-alphanumeric-to-numeric`: flags a `MOVE` of an alphanumeric value into a numeric variable
- Detects alphanumeric literals (e.g. `'ABC'`), alphanumeric figurative constants (`SPACES`, `HIGH-VALUES`, `LOW-VALUES`, `QUOTES`) and alphanumeric variables (PIC X/A) moved into numeric fields (PIC 9)
- `FUNCTION NUMVAL` / `NUMVAL-C` conversions are excluded (treated as legitimate)
- Purely numeric literals (e.g. `'123'`), `ZERO`/`ZEROS` and `MOVE CORRESPONDING` are not reported to avoid false positives

### Changed
- The `missing-period` rule now also checks the PROCEDURE DIVISION: it flags a statement that is missing its terminating period before the next paragraph or section header

## [1.1.0] - 2026-06-08

### Added
- Diagnostic messages are now available in both Italian and English
- New setting `cobolLens.language`: `"auto"` (detect from VS Code locale), `"it"` (Italian), `"en"` (English)
- When set to `"auto"`, the language is detected from `vscode.env.language`
- Settings descriptions are now localized (Italian and English) and follow the VS Code display language

## [1.0.1] - 2026-06-08

### Fixed
- Replaced corrupted special characters in README with ASCII equivalents
- Removed .vscode from repository (local-only config)

## [1.0.0] - 2026-06-08

### Features
- Go to Definition for COPY statements, variables, paragraphs and sections
- Peek Definition (Alt+F12) with inline preview
- Find All References (Shift+F12) across main file and copybooks
- Hover with type info, source file, and copybook preview
- Copybook autocomplete after COPY keyword
- Code folding for DIVISION, SECTION and paragraphs
- Document Symbols provider (Outline panel)
- Recursive copybook resolution with REPLACING support
- Clickable document links for COPY statements
- Configurable copy folders and extensions
- IF/ELSE/END-IF block visualization with colored scope bars (9 nesting levels)
- Integrated COBOL linter with 30+ configurable rules
- Linter runs in real-time (debounced) or on save
- Missing copybook diagnostics in Problems panel
