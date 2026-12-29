// @ts-check
'use strict';

/**
 * Localized diagnostic messages for COBOL Lens linter.
 * Supports Italian (it) and English (en).
 * Call setLang() once before each linter run.
 */

const vscode = require('vscode');

/** @type {'it'|'en'} */
let _lang = 'en';

/**
 * Sets the active language for subsequent msg() calls.
 * @param {'it'|'en'} lang
 */
function setLang(lang) {
    _lang = lang;
}

/**
 * Detects the language to use based on the cobolLens.language setting,
 * falling back to the VS Code display language when set to "auto".
 * @returns {'it'|'en'}
 */
function getLang() {
    const cfg = vscode.workspace.getConfiguration('cobolLens');
    const setting = cfg.get('language', 'auto');
    if (setting === 'it') return 'it';
    if (setting === 'en') return 'en';
    // auto: detect from VS Code locale
    const locale = (vscode.env.language || 'en').toLowerCase();
    return locale.startsWith('it') ? 'it' : 'en';
}

const MESSAGES = {
    col72: {
        it: () => 'Contenuto non consentito oltre la colonna 72',
        en: () => 'Content beyond column 72 is not allowed',
    },
    noGoto: {
        it: () => "E' consigliabile evitare GO TO: rende il flusso difficile da seguire e manutenere (codice \"spaghetti\"). Preferire PERFORM e IF/EVALUATE.",
        en: () => 'It is advisable to avoid GO TO: it makes the control flow hard to follow and maintain ("spaghetti code"). Prefer PERFORM and IF/EVALUATE.',
    },
    noAtEnd: {
        it: () => 'Uso di AT END / NOT AT END non consentito. Usare il file status con EVALUATE.',
        en: () => 'AT END / NOT AT END is not allowed. Use FILE STATUS with EVALUATE instead.',
    },
    noLevel7778: {
        it: (level) => `Livello ${level} non consentito in WORKING-STORAGE. Usare 01, 05, 10, 15...`,
        en: (level) => `Level ${level} is not allowed in WORKING-STORAGE. Use 01, 05, 10, 15...`,
    },
    uppercase: {
        it: () => 'Il codice COBOL deve essere in MAIUSCOLO',
        en: () => 'COBOL code must be in UPPERCASE',
    },
    divisionSeparator: {
        it: (code) => `Manca la riga separatrice (*---) prima di: ${code}`,
        en: (code) => `Missing separator line (*---) before: ${code}`,
    },
    picAlignment: {
        it: (col, exp) => `PIC alla colonna ${col}, attesa colonna ${exp}`,
        en: (col, exp) => `PIC at column ${col}, expected column ${exp}`,
    },
    selectCol12: {
        it: (col, exp) => `SELECT alla colonna ${col}, attesa colonna ${exp}`,
        en: (col, exp) => `SELECT at column ${col}, expected column ${exp}`,
    },
    assignCol29: {
        it: (kw, col, exp) => `${kw} alla colonna ${col}, attesa colonna ${exp}`,
        en: (kw, col, exp) => `${kw} at column ${col}, expected column ${exp}`,
    },
    wsLevels: {
        it: (level) => `Livello ${level} non standard. Usare: 01, 05, 10, 15, 20... (incremento di 5) oppure 66, 88`,
        en: (level) => `Level ${level} is not standard. Use: 01, 05, 10, 15, 20... (increments of 5) or 66, 88`,
    },
    noElseIf: {
        it: () => 'Non usare ELSE IF. Indentare le IF dentro un blocco ELSE.',
        en: () => 'Do not use ELSE IF. Nest IF inside ELSE instead.',
    },
    moveToAlignment: {
        it: (col, exp) => `TO alla colonna ${col}, attesa colonna ${exp}`,
        en: (col, exp) => `TO at column ${col}, expected column ${exp}`,
    },
    wsLevelSpacing: {
        it: (n) => `Tra il livello e il nome devono esserci esattamente 1 spazio (trovati ${n})`,
        en: (n) => `Exactly 1 space required between level number and name (found ${n})`,
    },
    orphanScope: {
        it: (endKw, openKw) => `${endKw} senza una corrispondente istruzione ${openKw} di apertura`,
        en: (endKw, openKw) => `${endKw} without a matching opening ${openKw} statement`,
    },
    endStructurePoint: {
        it: (type, line) => `Struttura ${type} aperta alla riga ${line} chiusa da un punto anziche' da END-${type}`,
        en: (type, line) => `${type} structure opened at line ${line} closed by a period instead of END-${type}`,
    },
    endStructureImplicit: {
        it: (type, line, by) => `Struttura ${type} aperta alla riga ${line} chiusa implicitamente da ${by} anziche' da END-${type}`,
        en: (type, line, by) => `${type} structure opened at line ${line} implicitly closed by ${by} instead of END-${type}`,
    },
    endStructureUnclosed: {
        it: (type, line) => `Struttura ${type} aperta alla riga ${line} senza chiusura (manca END-${type})`,
        en: (type, line) => `${type} structure opened at line ${line} is not closed (missing END-${type})`,
    },
    stringDelimited: {
        it: () => 'STRING: manca DELIMITED [BY] prima della clausola INTO',
        en: () => 'STRING: missing DELIMITED [BY] before the INTO clause',
    },
    paragraphNaming: {
        it: (name) => `Il paragrafo '${name}' non segue la convenzione (I0001-, E0001-, F0001-, V0000-, S0000-, X9999-)`,
        en: (name) => `Paragraph '${name}' does not follow the naming convention (I0001-, E0001-, F0001-, V0000-, S0000-, X9999-)`,
    },
    missingPeriod: {
        it: () => 'Manca il punto alla fine della definizione di variabile',
        en: () => 'Missing period at end of variable definition',
    },
    missingPeriodStatement: {
        it: () => 'Manca il punto alla fine della frase prima del paragrafo/sezione successivo',
        en: () => 'Missing period at end of statement before the next paragraph/section',
    },
    missingPeriodAreaAIdentifier: {
        it: (name) => `Identificatore '${name}' in Area A (colonne 8-11) dopo una frase senza punto finale: il compilatore lo puo' interpretare come un nuovo nome di paragrafo implicito, corrompendo il parsing del codice seguente`,
        en: (name) => `Identifier '${name}' in Area A (columns 8-11) after a statement with no closing period: the compiler may treat it as a new implicit paragraph name, corrupting the parsing of the following code`,
    },
    consecutivePeriods: {
        it: () => "Due punti consecutivi senza alcuna istruzione tra di essi (nessuna istruzione COBOL tra i due punti)",
        en: () => 'Two consecutive periods with no statement between them (no COBOL statement between periods)',
    },
    programIdFilenameMismatch: {
        it: (progId, fileName) => `Il nome dopo PROGRAM-ID ('${progId}') non corrisponde al nome del file ('${fileName}')`,
        en: (progId, fileName) => `The name after PROGRAM-ID ('${progId}') does not match the file name ('${fileName}')`,
    },
    picMissing: {
        it: (name, lvl) => `Variabile '${name}' senza clausola PIC (livello ${lvl} elementare richiede PIC)`,
        en: (name, lvl) => `Variable '${name}' has no PIC clause (level ${lvl} elementary item requires PIC)`,
    },
    mismatchedCopy: {
        it: (name) => `COPY '${name}' non trovata nelle cartelle configurate`,
        en: (name) => `COPY '${name}' not found in the configured folders`,
    },
    sectionOrder: {
        it: (div, prev) => `'${div}' non nell'ordine corretto (deve venire dopo '${prev}')`,
        en: (div, prev) => `'${div}' is not in the correct order (must come after '${prev}')`,
    },
    performThruOrder: {
        it: (p, t) => `PERFORM ${p} THRU ${t}: '${t}' deve essere definito DOPO '${p}'`,
        en: (p, t) => `PERFORM ${p} THRU ${t}: '${t}' must be defined AFTER '${p}'`,
    },
    emptyParagraph: {
        it: (name) => `Paragrafo '${name}' vuoto o contiene solo EXIT/CONTINUE`,
        en: (name) => `Paragraph '${name}' is empty or contains only EXIT/CONTINUE`,
    },
    consecutivePerform: {
        it: () => 'Manca una riga vuota prima di questa PERFORM (le PERFORM consecutive devono essere separate da una riga vuota)',
        en: () => 'Missing blank line before this PERFORM (consecutive PERFORMs must be separated by a blank line)',
    },
    missingFileStatus: {
        it: (name) => `SELECT '${name}' senza clausola STATUS (usare FILE STATUS per gestire errori I/O)`,
        en: (name) => `SELECT '${name}' has no STATUS clause (use FILE STATUS to handle I/O errors)`,
    },
    missingStopRun: {
        it: () => 'Il programma non contiene STOP RUN, EXIT PROGRAM, GOBACK o EXEC CICS RETURN',
        en: () => 'Program does not contain STOP RUN, EXIT PROGRAM, GOBACK or EXEC CICS RETURN',
    },
    andOrIf: {
        it: () => 'IF non necessario dopo AND/OR in una condizione composta. Rimuovere IF.',
        en: () => 'Unnecessary IF after AND/OR in a compound condition. Remove IF.',
    },
    redefinesSize: {
        it: (orig, origSize, redefSize) => `REDEFINES: '${orig}' occupa ${origSize} byte, la ridefinizione occupa ${redefSize} byte (devono coincidere)`,
        en: (orig, origSize, redefSize) => `REDEFINES: '${orig}' is ${origSize} bytes, the redefinition is ${redefSize} bytes (they must match)`,
    },
    odoNotLast: {
        it: (name, next) => `La tabella '${name}' con OCCURS DEPENDING ON deve essere l'ultimo campo del record: e' seguita da '${next}'`,
        en: (name, next) => `Table '${name}' with OCCURS DEPENDING ON must be the last item in the record: it is followed by '${next}'`,
    },
    invalidColumn7: {
        it: (ch) => `Carattere '${ch}' non valido in colonna 7 (ammessi: spazio, *, /, D, -, $)`,
        en: (ch) => `Character '${ch}' is not valid in column 7 (allowed: space, *, /, D, -, $)`,
    },
    unsubscriptedOccurs: {
        it: (name) => `Variabile '${name}' ha clausola OCCURS e richiede un indice o subscript`,
        en: (name) => `Variable '${name}' has an OCCURS clause and requires a subscript or index`,
    },
    undefinedVariable: {
        it: (name) => `Variabile '${name}' non definita nel programma ne' nelle copy utilizzate`,
        en: (name) => `Variable '${name}' is not defined in the program or the included copybooks`,
    },
    undefinedParagraph: {
        it: (name) => `PERFORM verso paragrafo '${name}' non definito nel programma`,
        en: (name) => `PERFORM targets paragraph '${name}' which is not defined in the program`,
    },
    unusedParagraph: {
        it: (name) => `Paragrafo '${name}' mai raggiunto: nessuna PERFORM, GO TO o caduta dal paragrafo precedente`,
        en: (name) => `Paragraph '${name}' is never reached: no PERFORM, GO TO or fall-through from the previous paragraph`,
    },
    performRangeExit: {
        it: (t, thru, g, line) => `PERFORM ${t}${thru ? ' THRU ' + thru : ''}: il GO TO ${g} (riga ${line}) salta fuori dal range eseguito, quindi il controllo non torna dopo la PERFORM${thru ? ' (THRU sbagliato?)' : ' (THRU dimenticato?)'}`,
        en: (t, thru, g, line) => `PERFORM ${t}${thru ? ' THRU ' + thru : ''}: GO TO ${g} (line ${line}) jumps out of the performed range, so control never returns after the PERFORM${thru ? ' (wrong THRU?)' : ' (missing THRU?)'}`,
    },
    performThruMismatch: {
        it: (t, thru, line) => `PERFORM ${t} senza THRU, ma alla riga ${line} lo stesso paragrafo e' eseguito con THRU ${thru}: THRU dimenticato?`,
        en: (t, thru, line) => `PERFORM ${t} without THRU, but at line ${line} the same paragraph is performed THRU ${thru}: missing THRU?`,
    },
    unusedVariable: {
        it: (name) => `Variabile '${name}' definita in WORKING-STORAGE ma mai utilizzata nella PROCEDURE DIVISION`,
        en: (name) => `Variable '${name}' is defined in WORKING-STORAGE but never used in the PROCEDURE DIVISION`,
    },
    duplicateVarProgram: {
        it: (name, line) => `Variabile '${name}' definita piu' volte nel programma (prima definizione a riga ${line})`,
        en: (name, line) => `Variable '${name}' is defined multiple times in the program (first definition at line ${line})`,
    },
    duplicateVarProgramAndCopy: {
        it: (name, line, copies) => `Variabile '${name}' definita piu' volte nel programma (prima definizione a riga ${line}) e anche in ${copies}`,
        en: (name, line, copies) => `Variable '${name}' is defined multiple times in the program (first definition at line ${line}) and also in ${copies}`,
    },
    duplicateVarProgAndCopy: {
        it: (name, line, copies) => `Variabile '${name}' definita nel programma a riga ${line} e anche in ${copies}`,
        en: (name, line, copies) => `Variable '${name}' is defined in the program at line ${line} and also in ${copies}`,
    },
    duplicateVarCopies: {
        it: (name, copies) => `Variabile '${name}' definita in piu' copy: ${copies}`,
        en: (name, copies) => `Variable '${name}' is defined in multiple copybooks: ${copies}`,
    },
    variableNameLength: {
        it: (name, len, max) => `Nome variabile '${name}' troppo lungo (${len} caratteri, massimo consentito: ${max})`,
        en: (name, len, max) => `Variable name '${name}' is too long (${len} characters, maximum allowed: ${max})`,
    },
    missingLevel: {
        it: (name) => `Definizione variabile '${name}' senza numero di livello (01-49, 66, 77, 88)`,
        en: (name) => `Variable definition '${name}' has no level number (01-49, 66, 77, 88)`,
    },
    orphanLiteral: {
        it: () => 'Letterale isolato senza voce dati: manca il numero di livello (voce non valida in DATA DIVISION)',
        en: () => 'Isolated literal with no data item: level number missing (invalid DATA DIVISION entry)',
    },
    charsAfterPeriod: {
        it: () => 'Contenuto non valido dopo il punto terminatore della riga COBOL',
        en: () => 'Invalid content after the COBOL statement period',
    },
    charsAfterPeriodSeq: {
        it: () => 'Possibile numero di sequenza non valido in coda alla riga (formato fixed usato in sourceformat variable/free)',
        en: () => 'Possible invalid sequence number at end of line (fixed format used in sourceformat variable/free)',
    },
    computeAsterisk: {
        it: () => `COMPUTE su piu' righe: la riga termina con '*' (operatore moltiplicazione). Il precompilatore CICS potrebbe generare errori. Spostare l'operatore '*' all'inizio della riga successiva.`,
        en: () => `Multi-line COMPUTE: line ends with '*' (multiplication operator). The CICS precompiler may generate errors. Move '*' to the beginning of the next line.`,
    },
    alphanumericInCompute: {
        it: (name, verb) => `Variabile alfanumerica '${name}' utilizzata in istruzione ${verb}. Le operazioni matematiche richiedono variabili numeriche.`,
        en: (name, verb) => `Alphanumeric variable '${name}' used in ${verb} statement. Arithmetic operations require numeric variables.`,
    },
    moveAlphaToNumeric: {
        it: (src, dest) => `Valore alfanumerico ${src} spostato (MOVE) nella variabile numerica '${dest}'. Possibile errore di tipo a runtime (usare FUNCTION NUMVAL per la conversione).`,
        en: (src, dest) => `Alphanumeric value ${src} moved (MOVE) into numeric variable '${dest}'. Possible runtime type error (use FUNCTION NUMVAL to convert).`,
    },
    moveAlphaVarToNumeric: {
        it: (src, dest) => `Variabile alfanumerica ${src} spostata (MOVE) nella variabile numerica '${dest}' senza un controllo NUMERIC riconoscibile. Verificarla prima con IF ${src} NUMERIC oppure convertirla con FUNCTION NUMVAL.`,
        en: (src, dest) => `Alphanumeric variable ${src} moved (MOVE) into numeric variable '${dest}' without a recognizable NUMERIC check. Test it first with IF ${src} NUMERIC or convert it with FUNCTION NUMVAL.`,
    },
    duplicateParagraph: {
        it: (name, firstLine) => `Il paragrafo '${name}' e' gia' definito alla riga ${firstLine} nella stessa sezione. Un nome duplicato rende ambiguo il PERFORM.`,
        en: (name, firstLine) => `Paragraph '${name}' is already defined at line ${firstLine} in the same section. A duplicate name makes PERFORM ambiguous.`,
    },
    alterStatement: {
        it: () => "Istruzione ALTER: modifica il bersaglio di un GO TO a runtime, rendendo il flusso imprevedibile e difficile da manutenere. Ristrutturare con PERFORM/EVALUATE.",
        en: () => 'ALTER statement: it changes the target of a GO TO at runtime, making the control flow unpredictable and hard to maintain. Restructure using PERFORM/EVALUATE.',
    },
    nextSentence: {
        it: () => "NEXT SENTENCE e' deprecato e fragile (salta alla frase successiva, non allo scope terminator). Usare CONTINUE.",
        en: () => 'NEXT SENTENCE is deprecated and fragile (it jumps to the next sentence, not the scope terminator). Use CONTINUE instead.',
    },
    evaluateWithoutWhenOther: {
        it: () => "EVALUATE senza WHEN OTHER: manca la gestione del caso di default. Aggiungere WHEN OTHER per intercettare i valori non previsti.",
        en: () => 'EVALUATE without WHEN OTHER: the default case is not handled. Add a WHEN OTHER branch to catch unexpected values.',
    },
    performVaryingWithoutUntil: {
        it: () => "PERFORM VARYING senza UNTIL: il ciclo non ha una condizione di uscita e rischia di essere infinito. Aggiungere una clausola UNTIL.",
        en: () => 'PERFORM VARYING without UNTIL: the loop has no exit condition and may run forever. Add an UNTIL clause.',
    },
    level88WithoutParent: {
        it: (name) => `Il livello 88 '${name}' non e' subordinato ad alcun campo: manca la variabile padre a cui la condizione si riferisce.`,
        en: (name) => `Level 88 '${name}' is not subordinate to any field: the parent data item the condition refers to is missing.`,
    },
    moveTruncationAlpha: {
        it: (src, srcPic, srcSize, dest, destPic, destSize) => `MOVE da '${src}' (PIC ${srcPic}, ${srcSize} caratteri) a '${dest}' (PIC ${destPic}, ${destSize} caratteri): i ${srcSize - destSize} caratteri finali vengono troncati silenziosamente.`,
        en: (src, srcPic, srcSize, dest, destPic, destSize) => `MOVE from '${src}' (PIC ${srcPic}, ${srcSize} characters) to '${dest}' (PIC ${destPic}, ${destSize} characters): the last ${srcSize - destSize} characters are silently truncated.`,
    },
    moveTruncationNumeric: {
        it: (src, srcPic, srcInt, dest, destPic, destInt) => `MOVE da '${src}' (PIC ${srcPic}, ${srcInt} cifre intere) a '${dest}' (PIC ${destPic}, ${destInt} cifre intere): allineando la virgola decimale, le ${srcInt - destInt} cifre piu' significative vengono perse silenziosamente.`,
        en: (src, srcPic, srcInt, dest, destPic, destInt) => `MOVE from '${src}' (PIC ${srcPic}, ${srcInt} integer digits) to '${dest}' (PIC ${destPic}, ${destInt} integer digits): after decimal point alignment, the ${srcInt - destInt} most significant digits are silently lost.`,
    },

    // --- Hover (provider) ---
    hoverVariable: {
        it: (level) => `Variabile (livello ${level})`,
        en: (level) => `Variable (level ${level})`,
    },
    hoverParagraph: {
        it: () => 'Paragrafo',
        en: () => 'Paragraph',
    },
    hoverSection: {
        it: () => 'Sezione',
        en: () => 'Section',
    },
    hoverLineWord: {
        it: () => 'riga',
        en: () => 'line',
    },
    hoverSize: {
        it: () => 'Dimensione',
        en: () => 'Size',
    },
    hoverAreaSize: {
        it: () => 'Dimensione area',
        en: () => 'Area size',
    },
    hoverPosition: {
        it: () => 'Posizione (byte)',
        en: () => 'Position (byte)',
    },
    hoverConditionOf: {
        it: () => 'Condizione su',
        en: () => 'Condition on',
    },
    hoverConditions: {
        it: () => 'Condition-name (88)',
        en: () => 'Condition names (88)',
    },
    hoverHostVar: {
        it: () => 'Variabile host (EXEC SQL/CICS)',
        en: () => 'Host variable (EXEC SQL/CICS)',
    },
    hoverOpenCopybook: {
        it: () => 'Apri copybook',
        en: () => 'Open copybook',
    },
    hoverCopyFrom: {
        it: (prog, line) => `Copy aperta da: ${prog}${line > 0 ? ` (riga ${line})` : ''}`,
        en: (prog, line) => `Copybook opened from: ${prog}${line > 0 ? ` (line ${line})` : ''}`,
    },
    hoverCopyManual: {
        it: () => 'Copy aperta a mano: nessun programma di contesto',
        en: () => 'Copybook opened manually: no program context',
    },
    hoverContinued: {
        it: () => '... (continua)',
        en: () => '... (continued)',
    },
    hoverCopybookNotFound: {
        it: () => 'Copybook non trovata nelle cartelle configurate',
        en: () => 'Copybook not found in the configured folders',
    },
    // --- Titoli Quick Fix (Code Actions) ---
    fixUppercase: {
        it: () => 'Converti in MAIUSCOLO',
        en: () => 'Convert to UPPERCASE',
    },
    fixMissingPeriod: {
        it: () => 'Aggiungi il punto finale',
        en: () => 'Add trailing period',
    },
    fixMissingStopRun: {
        it: () => 'Aggiungi GOBACK',
        en: () => 'Add GOBACK',
    },
    fixMissingLevel: {
        it: (level) => `Aggiungi livello ${level}`,
        en: (level) => `Add level ${level}`,
    },
    fixEndStructure: {
        it: (type) => `Aggiungi END-${type}`,
        en: (type) => `Add END-${type}`,
    },
    fixMissingFileStatus: {
        it: (name) => `Aggiungi STATUS ${name}`,
        en: (name) => `Add STATUS ${name}`,
    },
    fixPicAlignment: {
        it: (col) => `Allinea PIC alla colonna ${col}`,
        en: (col) => `Align PIC to column ${col}`,
    },
    fixMoveToAlignment: {
        it: (col) => `Allinea TO alla colonna ${col}`,
        en: (col) => `Align TO to column ${col}`,
    },
    fixSelectCol12: {
        it: (col) => `Allinea SELECT alla colonna ${col}`,
        en: (col) => `Align SELECT to column ${col}`,
    },
    fixAssignCol29: {
        it: (kw, col) => `Allinea ${kw} alla colonna ${col}`,
        en: (kw, col) => `Align ${kw} to column ${col}`,
    },
    fixSuppressLine: {
        it: (code) => `Sopprimi '${code}' su questa riga`,
        en: (code) => `Suppress '${code}' on this line`,
    },
    fixSuppressFile: {
        it: (code) => `Sopprimi '${code}' in tutto il file`,
        en: (code) => `Suppress '${code}' in the entire file`,
    },
    // --- CodeLens ---
    codeLensReference: {
        it: (n) => `${n} riferimento`,
        en: (n) => `${n} reference`,
    },
    codeLensReferences: {
        it: (n) => `${n} riferimenti`,
        en: (n) => `${n} references`,
    },
    // --- Inlay hints (offset/dimensione campi) ---
    inlayPosSize: {
        it: (pos, size) => `pos ${pos}, ${size} byte`,
        en: (pos, size) => `pos ${pos}, ${size} bytes`,
    },
    // --- Record layout view ---
    recordLayoutTitle: {
        it: () => 'Layout record COBOL',
        en: () => 'COBOL Record Layout',
    },
    recordLayoutDisabled: {
        it: () => 'La vista layout record e\' disabilitata. Abilita cobolLens.recordLayout.enabled per usarla.',
        en: () => 'The record layout view is disabled. Enable cobolLens.recordLayout.enabled to use it.',
    },
    recordLayoutNoCobol: {
        it: () => 'Apri un file COBOL per visualizzarne il layout dei record.',
        en: () => 'Open a COBOL file to view its record layout.',
    },
    expandNotCobol: {
        it: () => 'Apri un file COBOL salvato per espandere le copybook.',
        en: () => 'Open a saved COBOL file to expand copybooks.',
    },
    expandReadError: {
        it: () => 'Impossibile leggere il file',
        en: () => 'Unable to read the file',
    },
    expandHeader: {
        it: () => 'COBOL Lens - Anteprima con COPY espanse (sola lettura)',
        en: () => 'COBOL Lens - Preview with COPY expanded (read-only)',
    },
    expandSource: {
        it: () => 'Origine',
        en: () => 'Source',
    },
    recordLayoutEmpty: {
        it: () => 'Nessun record dati trovato nella DATA DIVISION.',
        en: () => 'No data records found in the DATA DIVISION.',
    },
    recordLayoutColLevel: {
        it: () => 'Liv.',
        en: () => 'Lvl',
    },
    recordLayoutColName: {
        it: () => 'Nome',
        en: () => 'Name',
    },
    recordLayoutColStart: {
        it: () => 'Inizio',
        en: () => 'Start',
    },
    recordLayoutColEnd: {
        it: () => 'Fine',
        en: () => 'End',
    },
    recordLayoutColSize: {
        it: () => 'Dim.',
        en: () => 'Size',
    },
    recordLayoutColNotes: {
        it: () => 'Note',
        en: () => 'Notes',
    },
    recordLayoutByteUnit: {
        it: () => 'byte',
        en: () => 'bytes',
    },
    recordLayoutNoteGroup: {
        it: () => 'gruppo',
        en: () => 'group',
    },
    recordLayoutNoteRedefines: {
        it: () => 'REDEFINES',
        en: () => 'REDEFINES',
    },
    recordLayoutNoteDependingOn: {
        it: () => 'DEPENDING ON',
        en: () => 'DEPENDING ON',
    },
    recordLayoutNoteCopy: {
        it: () => 'da copybook',
        en: () => 'from copybook',
    },
    recordLayoutNoteNoStorage: {
        it: () => 'nessuno storage',
        en: () => 'no storage',
    },
    // --- Copybook dependency tree ---
    copyTreeMissing: {
        it: () => 'non trovata',
        en: () => 'not found',
    },
    copyTreeCyclic: {
        it: () => 'ricorsione',
        en: () => 'recursion',
    },
    // --- Rename (F2) ---
    renameNotRenamable: {
        it: () => 'Questo elemento non puo\' essere rinominato (solo variabili, paragrafi e sezioni definiti).',
        en: () => 'This element cannot be renamed (only defined variables, paragraphs and sections).',
    },
    renameInvalidName: {
        it: (name) => `Nome non valido: '${name}'. Usa lettere, cifre e trattini (deve iniziare con una lettera).`,
        en: (name) => `Invalid name: '${name}'. Use letters, digits and hyphens (must start with a letter).`,
    },
    renameTooLong: {
        it: () => 'Il nome supera i 30 caratteri (limite Micro Focus).',
        en: () => 'The name exceeds 30 characters (Micro Focus limit).',
    },
    renameReserved: {
        it: (name) => `'${name}' e' una parola riservata COBOL e non puo' essere usata come nome.`,
        en: (name) => `'${name}' is a COBOL reserved word and cannot be used as a name.`,
    },
    renameCopybookDisabled: {
        it: () => 'Il simbolo e\' definito in una copybook (condivisa tra piu\' programmi). Abilita cobolLens.rename.includeCopybooks per rinominarlo anche nella copybook.',
        en: () => 'The symbol is defined in a copybook (shared across programs). Enable cobolLens.rename.includeCopybooks to also rename it inside the copybook.',
    },
};

/**
 * Returns the localized message for the given key.
 * @param {string} key
 * @param {...any} args
 * @returns {string}
 */
function msg(key, ...args) {
    const entry = MESSAGES[key];
    if (!entry) return key;
    const fn = entry[_lang] || entry['en'];
    return typeof fn === 'function' ? fn(...args) : String(fn);
}

module.exports = { msg, getLang, setLang };
