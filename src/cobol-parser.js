// @ts-check
'use strict';

const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

/**
 * Regex per istruzioni COPY.
 * Cattura il nome della copybook (gruppo 1).
 * Supporta anche COPY ... REPLACING (la clausola REPLACING viene gestita separatamente).
 */
const COPY_REGEX = /\bCOPY\s+['"]?([A-Za-z0-9_-]+)['"]?/i;

/**
 * Regex per le sole coppie REPLACING in pseudo-testo (==OLD== BY ==NEW==).
 * Per la clausola completa usare parseReplacingClause.
 */
const REPLACING_PAIR_REGEX = /==([^=]+)==\s+BY\s+==([^=]*)==/gi;

/**
 * Regex per definizioni di variabili nella DATA DIVISION.
 * Cattura: livello (gruppo 1), nome (gruppo 2)
 * Livelli: 01-49, 66, 77, 88
 * Le prime 6 colonne (area sequenza) possono contenere qualsiasi carattere
 * (numeri di sequenza, tag di modifica, spazi); la col 7 (indicatore) è
 * gestita separatamente da isComment().
 * Il nome puo' contenere un segnaposto da REPLACING: :TAG:-CAMPO o (TAG)-CAMPO.
 */
const VARIABLE_DEF_REGEX = /^.{0,6}\s+(0[1-9]|[1-4]\d|66|77|88)\s+((?:[A-Za-z:]|\([A-Za-z0-9-]+\))(?:[A-Za-z0-9:-]|\([A-Za-z0-9-]+\))*)/i;

/**
 * Regex per definizioni di paragrafi (nome che inizia in area A, colonne 8-11).
 * Un paragrafo: un nome seguito da un punto, senza keyword SECTION.
 * Colonne 1-6: qualsiasi contenuto (numeri sequenza, marcatori debug, spazi).
 * Esclude keyword COBOL riservate.
 */
const PARAGRAPH_REGEX = /^.{0,6}\s{1,4}([A-Za-z][A-Za-z0-9-]+)\s*\./;

/**
 * Regex per definizioni di sezioni nella PROCEDURE DIVISION.
 * Nome SECTION.
 */
const SECTION_REGEX = /^.{0,6}\s{1,4}([A-Za-z][A-Za-z0-9-]+)\s+SECTION\s*\.\s*$/i;

/**
 * Keyword COBOL da escludere dal riconoscimento di paragrafi.
 */
const COBOL_RESERVED = new Set([
    'IDENTIFICATION', 'ENVIRONMENT', 'DATA', 'PROCEDURE',
    'DIVISION', 'SECTION', 'WORKING-STORAGE', 'LOCAL-STORAGE',
    'LINKAGE', 'FILE', 'INPUT-OUTPUT', 'FILE-CONTROL',
    'CONFIGURATION', 'SPECIAL-NAMES', 'REPOSITORY',
    'FD', 'SD', 'RD', 'COPY', 'REPLACE', 'EXEC', 'END-EXEC',
    'SELECT', 'ASSIGN', 'ORGANIZATION', 'ACCESS',
    'IF', 'ELSE', 'END-IF', 'EVALUATE', 'END-EVALUATE',
    'PERFORM', 'END-PERFORM', 'MOVE', 'COMPUTE', 'ADD',
    'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'STRING', 'UNSTRING',
    'ACCEPT', 'DISPLAY', 'READ', 'WRITE', 'REWRITE', 'DELETE',
    'OPEN', 'CLOSE', 'START', 'STOP', 'CALL', 'CANCEL',
    'GO', 'ALTER', 'EXIT', 'CONTINUE', 'INITIALIZE',
    'INSPECT', 'SEARCH', 'SET', 'SORT', 'MERGE', 'RETURN',
    'RELEASE', 'GENERATE', 'INITIATE', 'TERMINATE',
    'JSON', 'XML', 'END-JSON', 'END-XML', 'PARSE',
    'WHEN', 'NOT', 'AND', 'OR', 'ALSO', 'OTHER', 'THRU', 'THROUGH',
    'WITH', 'VARYING', 'UNTIL', 'TIMES', 'TEST', 'BEFORE', 'AFTER',
    'GIVING', 'RETURNING', 'INTO', 'FROM', 'TO', 'BY',
    'ON', 'SIZE', 'ERROR', 'OVERFLOW', 'EXCEPTION',
    'AT', 'END', 'INVALID', 'KEY', 'STATUS',
    'PROGRAM-ID', 'AUTHOR', 'DATE-WRITTEN', 'DATE-COMPILED',
    'REMARKS', 'SECURITY',
    'PIC', 'PICTURE', 'VALUE', 'VALUES', 'OCCURS', 'REDEFINES',
    'RENAMES', 'FILLER', 'USAGE', 'COMP', 'COMP-1', 'COMP-2',
    'COMP-3', 'COMP-4', 'COMP-5', 'COMP-6', 'COMP-X', 'BINARY', 'PACKED-DECIMAL',
    'BINARY-CHAR', 'BINARY-SHORT', 'BINARY-LONG', 'BINARY-DOUBLE', 'NATIONAL',
    'FLOAT-SHORT', 'FLOAT-LONG',
    'DISPLAY-1', 'INDEX', 'POINTER', 'OBJECT', 'REFERENCE',
    'ASCENDING', 'DESCENDING', 'DEPENDING', 'INDEXED',
    'GLOBAL', 'EXTERNAL', 'SYNCHRONIZED', 'JUSTIFIED',
    'BLANK', 'SIGN', 'LEADING', 'TRAILING', 'SEPARATE',
    'EJECT', 'SKIP1', 'SKIP2', 'SKIP3'
]);

/**
 * Tipo di simbolo COBOL.
 * @typedef {'variable' | 'paragraph' | 'section' | 'copy'} SymbolType
 */

/**
 * @typedef {Object} CobolSymbol
 * @property {string} name - Nome del simbolo (maiuscolo per confronto)
 * @property {string} originalName - Nome come appare nel sorgente
 * @property {SymbolType} type - Tipo di simbolo
 * @property {string} filePath - Path assoluto del file dove è definito
 * @property {number} line - Numero di riga (0-based)
 * @property {number} column - Colonna iniziale (0-based)
 * @property {number} [level] - Livello per le variabili (01-49, 66, 77, 88)
 * @property {string} [lineText] - Testo completo della riga
 * @property {number} [copyLine] - Per i simboli arrivati da una COPY: riga 0-based della COPY di primo livello nel file analizzato
 */

/**
 * Verifica se una riga è un commento COBOL.
 * Colonna 7 (indice 6) = '*' o '/' indica commento nel formato fisso.
 * @param {string} line
 * @returns {boolean}
 */
function isComment(line) {
    if (line.length < 7) return false;
    const col7 = line.charAt(6);
    return col7 === '*' || col7 === '/';
}

/**
 * Determina la divisione corrente in base al testo della riga.
 * @param {string} line
 * @param {string} currentDivision
 * @returns {string}
 */
function detectDivision(line, currentDivision) {
    const upper = line.toUpperCase();
    // "ID DIVISION." e' un alias valido di "IDENTIFICATION DIVISION.".
    if (upper.includes('IDENTIFICATION') && upper.includes('DIVISION')) return 'IDENTIFICATION';
    if (/\bID\s+DIVISION\b/.test(upper)) return 'IDENTIFICATION';
    if (upper.includes('ENVIRONMENT') && upper.includes('DIVISION')) return 'ENVIRONMENT';
    if (upper.includes('DATA') && upper.includes('DIVISION')) return 'DATA';
    if (upper.includes('PROCEDURE') && upper.includes('DIVISION')) return 'PROCEDURE';
    return currentDivision;
}

/**
 * Estrae le coppie REPLACING da una COPY statement (può essere multi-riga).
 * @param {string[]} lines - Tutte le righe del file
 * @param {number} startLine - Riga dove inizia la COPY
 * @returns {{ replacements: Array<{from: string, to: string}>, endLine: number }}
 */
function extractReplacements(lines, startLine) {
    let fullStatement = '';
    let endLine = startLine;

    // Accumula righe fino al punto finale della COPY statement
    for (let i = startLine; i < lines.length; i++) {
        const line = lines[i];
        if (isComment(line)) continue;
        fullStatement += ' ' + line;
        endLine = i;
        if (line.includes('.')) break;
    }

    return { replacements: parseReplacingClause(fullStatement), endLine };
}

const REPLACING_OPERAND = String.raw`(==[\s\S]*?==|'[^']*'|"[^"]*"|[A-Za-z0-9:][\w:-]*)`;
const REPLACING_ITEM_REGEX = new RegExp(
    String.raw`(?:\b(LEADING|TRAILING)\s+)?` + REPLACING_OPERAND + String.raw`\s+BY\s+` + REPLACING_OPERAND, 'gi');

/**
 * Estrae le coppie della clausola REPLACING di una COPY: pseudo-testo
 * (==X==), letterali ('X' / "X") e parole semplici (X BY Y), con LEADING /
 * TRAILING opzionali.
 * mode: 'word' (parola intera), 'leading', 'trailing', 'literal'.
 * @param {string} statement - testo della COPY (anche su piu' righe unite)
 * @returns {Array<{from: string, to: string, mode: string}>}
 */
function parseReplacingClause(statement) {
    const pairs = [];
    const start = statement.search(/\bREPLACING\b/i);
    if (start < 0) return pairs;
    const text = statement.substring(start + 'REPLACING'.length);
    const operand = (s) => (s.startsWith('==') ? s.slice(2, -2) : s).trim().toUpperCase();
    const regex = new RegExp(REPLACING_ITEM_REGEX.source, 'gi');
    let m;
    while ((m = regex.exec(text)) !== null) {
        if (!m[1] && /^['"]/.test(m[2])) {
            pairs.push({ from: m[2], to: m[3], mode: 'literal' });
            continue;
        }
        pairs.push({ from: operand(m[2]), to: operand(m[3]), mode: m[1] ? m[1].toLowerCase() : 'word' });
    }
    return pairs;
}

/**
 * True se il testo e' una parola COBOL completa (non un pezzo come -OLD,
 * LEAF- o :TAG:, che si sostituisce come sottostringa).
 * @param {string} s
 * @returns {boolean}
 */
function isWholeCobolWord(s) {
    return /^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?$/i.test(s);
}

/**
 * Applica le coppie REPLACING al nome di un simbolo come fa il compilatore:
 * confronto a parola intera, parte iniziale/finale con LEADING/TRAILING.
 * Un operando che non e' una parola completa (:TAG:, -OLD, LEAF-) viene
 * sostituito come sottostringa.
 * Vince la prima coppia che corrisponde; il testo sostituito non viene
 * riesaminato dalle coppie successive.
 * @param {string} name - nome in maiuscolo
 * @param {Array<{from: string, to: string, mode?: string}>} pairs
 * @returns {string}
 */
function replaceCopyName(name, pairs) {
    const partial = [];
    for (const r of pairs || []) {
        if (!r.from || r.mode === 'literal') continue;
        if (r.mode === 'leading') {
            if (name.startsWith(r.from)) return r.to + name.substring(r.from.length);
        } else if (r.mode === 'trailing') {
            if (name.endsWith(r.from)) return name.substring(0, name.length - r.from.length) + r.to;
        } else if (!isWholeCobolWord(r.from)) {
            partial.push(r);
        } else if (name === r.from) {
            return r.to;
        }
    }
    if (partial.length === 0) return name;
    // Pezzi di parola (:TAG:, -OLD): scansione da sinistra, a ogni posizione
    // vince la prima coppia; il testo sostituito non viene riesaminato, ma le
    // coppie diverse agiscono su occorrenze diverse dello stesso nome.
    let out = '';
    for (let i = 0; i < name.length;) {
        const r = partial.find(p => name.startsWith(p.from, i));
        if (r) {
            out += r.to;
            i += r.from.length;
        } else {
            out += name[i++];
        }
    }
    return out;
}

/**
 * Applica le sostituzioni REPLACING ai nomi dei simboli di una copybook.
 * @param {CobolSymbol[]} symbols
 * @param {Array<{from: string, to: string}>} replacements
 * @returns {CobolSymbol[]}
 */
function applyReplacements(symbols, replacements) {
    if (replacements.length === 0) return symbols;

    return symbols.map(sym => {
        const newName = replaceCopyName(sym.name, replacements);
        if (newName !== sym.name) {
            return { ...sym, name: newName, originalName: newName };
        }
        return sym;
    });
}

/**
 * Parsa un file COBOL ed estrae tutti i simboli.
 * @param {string} filePath - Path assoluto del file
 * @param {string} content - Contenuto del file
 * @param {string} workspaceRoot - Root del workspace
 * @param {Set<string>} [visitedCopybooks] - Per evitare ricorsione infinita
 * @param {string} [initialDivision] - Divisione eredidata dal file chiamante per copybook senza header
 * @returns {CobolSymbol[]}
 */
function parseCobolSymbols(filePath, content, workspaceRoot, visitedCopybooks, initialDivision) {
    if (!visitedCopybooks) {
        return withCopySource(filePath, () =>
            parseCobolSymbols(filePath, content, workspaceRoot, new Set(), initialDivision));
    }

    /** @type {CobolSymbol[]} */
    const symbols = [];
    /** @type {Set<string>} */
    const seenCopySymbols = new Set();
    const lines = content.split(/\r?\n/);
    let currentDivision = initialDivision || '';

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // Salta righe vuote e commenti
        if (!line.trim() || isComment(line)) {
            continue;
        }

        // Rileva divisione corrente
        currentDivision = detectDivision(line, currentDivision);

        // COPY statement ? registra come simbolo e parsa la copybook
        const copyMatch = COPY_REGEX.exec(line);
        if (copyMatch) {
            const copyName = copyMatch[1];
            const copyStartIdx = line.toUpperCase().indexOf(copyName.toUpperCase(),
                line.toUpperCase().indexOf('COPY') + 4);

            symbols.push({
                name: copyName.toUpperCase(),
                originalName: copyName,
                type: 'copy',
                filePath: filePath,
                line: i,
                column: copyStartIdx >= 0 ? copyStartIdx : 0,
                lineText: line
            });

            // Estrai le coppie REPLACING (anche su righe successive)
            const { replacements, endLine } = extractReplacements(lines, i);
            if (endLine > i) {
                i = endLine; // Salta le righe della clausola REPLACING
            }

            // Risolvi e parsa la copybook ricorsivamente. visitedCopybooks e' la
            // catena delle copy in corso (anti-ricorsione): la stessa copy puo'
            // comparire piu' volte, con REPLACING diversi.
            const copyKey = copyName.toUpperCase();
            if (!visitedCopybooks.has(copyKey)) {
                visitedCopybooks.add(copyKey);
                const resolved = resolveCopybookPath(copyName, workspaceRoot);
                if (resolved) {
                    try {
                        const copyContent = fs.readFileSync(resolved, 'utf-8');
                        let copySymbols = parseCobolSymbols(
                            resolved,
                            copyContent,
                            workspaceRoot,
                            visitedCopybooks,
                            currentDivision
                        );
                        // Applica REPLACING ai simboli della copybook
                        copySymbols = applyReplacements(copySymbols, replacements);
                        // Stessa copy inclusa piu' volte senza cambiare i nomi: niente doppioni
                        for (const s of copySymbols) {
                            const k = s.name + '|' + s.filePath + '|' + s.line;
                            if (!seenCopySymbols.has(k)) {
                                seenCopySymbols.add(k);
                                symbols.push({ ...s, copyLine: i });
                            }
                        }
                    } catch (e) {
                        // Ignora errori di lettura
                    }
                }
                visitedCopybooks.delete(copyKey);
            }
            continue;
        }

        // Variabili nella DATA DIVISION (o prima della PROCEDURE)
        if (currentDivision !== 'PROCEDURE' && currentDivision !== 'IDENTIFICATION') {
            // Indici dichiarati con OCCURS ... INDEXED BY idx-1 [idx-2 ...]
            // (puo' trovarsi sulla stessa riga del livello o su una riga di continuazione)
            const idxMatch = /(?:^|\s)INDEXED(?:\s+BY)?\s+(.+)$/i.exec(line);
            if (idxMatch) {
                let rest = idxMatch[1].replace(/\.\s*$/, '');
                let searchFrom = line.toUpperCase().indexOf('INDEXED');
                for (const tok of rest.split(/\s+/)) {
                    const idxName = tok.replace(/[.,]+$/, '');
                    if (!idxName) continue;
                    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(idxName)) break;
                    if (COBOL_RESERVED.has(idxName.toUpperCase())) break;
                    const col = line.indexOf(idxName, searchFrom);
                    symbols.push({
                        name: idxName.toUpperCase(),
                        originalName: idxName,
                        type: 'variable',
                        filePath: filePath,
                        line: i,
                        column: col >= 0 ? col : 0,
                        level: undefined,
                        lineText: line
                    });
                    if (col >= 0) searchFrom = col + idxName.length;
                }
            }

            const varMatch = VARIABLE_DEF_REGEX.exec(line);
            if (varMatch) {
                const level = parseInt(varMatch[1], 10);
                const varName = varMatch[2];

                // Salta FILLER
                if (varName.toUpperCase() === 'FILLER') continue;

                const col = line.indexOf(varName, line.indexOf(varMatch[1]) + varMatch[1].length);
                symbols.push({
                    name: varName.toUpperCase(),
                    originalName: varName,
                    type: 'variable',
                    filePath: filePath,
                    line: i,
                    column: col >= 0 ? col : 0,
                    level: level,
                    lineText: line
                });
                continue;
            }
        }

        // Sezioni e paragrafi nella PROCEDURE DIVISION
        if (currentDivision === 'PROCEDURE') {
            const sectionMatch = SECTION_REGEX.exec(line);
            if (sectionMatch) {
                const secName = sectionMatch[1];
                if (!COBOL_RESERVED.has(secName.toUpperCase())) {
                    const col = line.indexOf(secName);
                    symbols.push({
                        name: secName.toUpperCase(),
                        originalName: secName,
                        type: 'section',
                        filePath: filePath,
                        line: i,
                        column: col >= 0 ? col : 0,
                        lineText: line
                    });
                }
                continue;
            }

            const paraMatch = PARAGRAPH_REGEX.exec(line);
            if (paraMatch) {
                const paraName = paraMatch[1];
                if (!COBOL_RESERVED.has(paraName.toUpperCase())) {
                    const col = line.indexOf(paraName);
                    symbols.push({
                        name: paraName.toUpperCase(),
                        originalName: paraName,
                        type: 'paragraph',
                        filePath: filePath,
                        line: i,
                        column: col >= 0 ? col : 0,
                        lineText: line
                    });
                }
                continue;
            }
        }
    }

    return symbols;
}

const FILE_DIR_VARIABLE = '${fileDirname}';

/**
 * Cartella del programma analizzato, per le cartelle configurate con
 * ${fileDirname}. Impostata solo da withCopySource.
 * @type {string | null}
 */
let copySourceDir = null;

/**
 * Esegue fn (sincrona) risolvendo ${fileDirname} rispetto a filePath. Nelle
 * chiamate annidate vale il file piu' esterno: le copy di una copy si cercano
 * a partire dal programma.
 * @template T
 * @param {string | undefined} filePath
 * @param {() => T} fn
 * @returns {T}
 */
function withCopySource(filePath, fn) {
    if (copySourceDir !== null || !filePath) return fn();
    copySourceDir = path.dirname(filePath);
    try {
        return fn();
    } finally {
        copySourceDir = null;
    }
}

/**
 * Percorsi assoluti delle cartelle configurate: relative alla root del
 * workspace, assolute o con ${fileDirname} (saltate se il file non e' noto).
 * @param {string[]} folders
 * @param {string} workspaceRoot
 * @returns {string[]}
 */
function resolveSearchFolders(folders, workspaceRoot) {
    const out = [];
    for (const folder of folders) {
        let f = String(folder);
        if (f.includes(FILE_DIR_VARIABLE)) {
            if (copySourceDir === null) continue;
            f = f.split(FILE_DIR_VARIABLE).join(copySourceDir);
        }
        out.push(path.resolve(workspaceRoot, f));
    }
    return out;
}

/**
 * Risolve il path di una copybook cercando nelle cartelle configurate.
 * @param {string} copyName
 * @param {string} workspaceRoot
 * @returns {string | undefined}
 */
function resolveCopybookPath(copyName, workspaceRoot) {
    const config = vscode.workspace.getConfiguration('cobolLens');
    const folders = config.get('copyFolders', ['Copy', 'Copy_DR', 'Copy_Prod']);
    const extensions = config.get('copyExtensions', ['', '.cpy', '.CPY', '.COPY', '.copy']);

    for (const folderPath of resolveSearchFolders(folders, workspaceRoot)) {
        for (const ext of extensions) {
            const filePath = path.join(folderPath, copyName + ext);
            if (fs.existsSync(filePath)) {
                return filePath;
            }
        }
    }
    return undefined;
}

/**
 * Analizza una riga alla ricerca di una CALL a un programma.
 * Riconosce sia CALL 'NOME' / "NOME" (letterale) sia CALL identificatore
 * (variabile). Restituisce il nome grezzo, la posizione sulla riga e se il
 * bersaglio e' un letterale.
 * @param {string} line
 * @returns {{ name: string, nameStart: number, nameEnd: number, isLiteral: boolean } | undefined}
 */
function parseCallStatement(line) {
    if (isComment(line)) return undefined;

    // CALL 'NOME' oppure CALL "NOME"
    const litRe = /\bCALL\s+(['"])([^'"]+)\1/i;
    const mLit = litRe.exec(line);
    if (mLit) {
        // Posizione del nome: fine del match meno la lunghezza del nome e la
        // virgoletta di chiusura.
        const nameStart = mLit.index + mLit[0].length - mLit[2].length - 1;
        return { name: mLit[2], nameStart, nameEnd: nameStart + mLit[2].length, isLiteral: true };
    }

    // CALL identificatore (variabile che contiene il nome del programma)
    const idRe = /\bCALL\s+([A-Za-z][\w-]*)/i;
    const mId = idRe.exec(line);
    if (mId) {
        const nameStart = mId.index + mId[0].length - mId[1].length;
        return { name: mId[1], nameStart, nameEnd: nameStart + mId[1].length, isLiteral: false };
    }

    return undefined;
}

/**
 * Risolve il percorso del file sorgente di un programma chiamato via CALL,
 * cercandolo nelle cartelle configurate (cobolLens.programFolders) con le
 * estensioni configurate (cobolLens.programExtensions).
 * @param {string} programName
 * @param {string} workspaceRoot
 * @returns {string | undefined}
 */
function resolveProgramPath(programName, workspaceRoot) {
    const config = vscode.workspace.getConfiguration('cobolLens');
    const folders = config.get('programFolders', ['', 'src', 'Source', 'source', 'cbl', 'CBL', 'Cobol', 'COBOL']);
    const extensions = config.get('programExtensions', ['.CBL', '.cbl', '.cob', '.COB', '.cobol', '.COBOL', '']);

    for (const folderPath of resolveSearchFolders(folders, workspaceRoot)) {
        for (const ext of extensions) {
            const filePath = path.join(folderPath, programName + ext);
            if (fs.existsSync(filePath)) {
                return filePath;
            }
        }
    }
    return undefined;
}

/**
 * Estrae livello e nome da una riga di definizione dati (fixed o variable).
 * @param {string} lineText
 * @returns {{ level: number, name: string } | undefined}
 */
function parseDataLevel(lineText) {
    if (isComment(lineText)) return undefined;
    const m = VARIABLE_DEF_REGEX.exec(lineText);
    if (!m) return undefined;
    return { level: parseInt(m[1], 10), name: m[2] };
}

/**
 * Estrae la clausola VALUE/VALUES da una riga (tipicamente un condition-name
 * 88). Restituisce il testo grezzo dei valori, senza la keyword e senza il
 * punto finale di chiusura frase, oppure undefined se assente.
 * @param {string} lineText
 * @returns {string | undefined}
 */
function parseValueClause(lineText) {
    if (isComment(lineText)) return undefined;
    const m = /\bVALUES?\b\s+(?:IS\s+|ARE\s+)?([\s\S]+)$/i.exec(lineText);
    if (!m) return undefined;
    const v = m[1].trim().replace(/\.\s*$/, '').trim();
    return v || undefined;
}

/**
 * Trova i condition-name (livello 88) immediatamente subordinati a una voce
 * dati elementare.
 * @param {string[]} lines
 * @param {number} dataLineIndex - indice 0-based della voce dati
 * @returns {{ name: string, value: (string|undefined), line: number }[]}
 */
function findConditionNames(lines, dataLineIndex) {
    const parent = parseDataLevel(lines[dataLineIndex] || '');
    if (!parent || parent.level === 88) return [];
    const result = [];
    for (let i = dataLineIndex + 1; i < lines.length; i++) {
        const raw = lines[i];
        if (isComment(raw) || !raw || !raw.trim()) continue;
        const info = parseDataLevel(raw);
        if (!info) continue; // riga di continuazione di clausola: la si salta
        if (info.level === 88) {
            result.push({ name: info.name, value: parseValueClause(raw), line: i });
        } else {
            break; // primo elemento non-88: gli 88 seguono direttamente il campo
        }
    }
    return result;
}

/**
 * Per un condition-name (88), trova la voce dati padre (il campo elementare che
 * lo precede immediatamente).
 * @param {string[]} lines
 * @param {number} condLineIndex - indice 0-based della riga 88
 * @returns {{ name: string, level: number, line: number } | undefined}
 */
function findConditionParent(lines, condLineIndex) {
    for (let i = condLineIndex - 1; i >= 0; i--) {
        const raw = lines[i];
        if (isComment(raw) || !raw || !raw.trim()) continue;
        const info = parseDataLevel(raw);
        if (!info) continue;
        if (info.level !== 88) return { name: info.name, level: info.level, line: i };
    }
    return undefined;
}

/**
 * Effettua l'escape dei metacaratteri di una regexp.
 * @param {string} s
 * @returns {string}
 */
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/**
 * Applica le sostituzioni REPLACING (pseudo-testo) al testo di una copybook.
 * Le righe di commento non vengono toccate.
 * @param {string[]} lines
 * @param {Array<{from: string, to: string}>} replacements
 * @returns {string[]}
 */
function applyTextReplacements(lines, replacements) {
    if (!replacements || replacements.length === 0) return lines;
    return lines.map(line => {
        if (isComment(line)) return line;
        let result = line;
        for (const r of replacements) {
            if (!r.from) continue;
            if (r.mode === 'literal') {
                result = result.split(r.from).join(r.to);
                continue;
            }
            const word = escapeRegExp(r.from);
            let re;
            if (r.mode === 'leading') re = new RegExp('(?<![A-Za-z0-9-])' + word + '(?=[A-Za-z0-9-])', 'gi');
            else if (r.mode === 'trailing') re = new RegExp('(?<=[A-Za-z0-9-])' + word + '(?![A-Za-z0-9-])', 'gi');
            else if (isWholeCobolWord(r.from)) re = new RegExp('(?<![A-Za-z0-9-])' + word + '(?![A-Za-z0-9-])', 'gi');
            else re = new RegExp(word, 'gi');
            result = result.replace(re, r.to);
        }
        return result;
    });
}

/**
 * Espande ricorsivamente le istruzioni COPY di un sorgente producendo il testo
 * risultante (righe). Applica le clausole REPLACING al testo della copybook e
 * previene la ricorsione infinita. Le COPY non risolvibili vengono lasciate
 * invariate. Il lettore/risolutore sono iniettabili (per i test).
 * @param {string[]} lines
 * @param {string} workspaceRoot
 * @param {object} [opts]
 * @param {(name: string, root: string) => (string|undefined)} [opts.resolve]
 * @param {(filePath: string) => string} [opts.read]
 * @param {boolean} [opts.markers] - inserisci commenti marcatori (default true)
 * @param {Set<string>} [opts.chain] - copybook in corso di espansione (anti-ricorsione)
 * @returns {string[]}
 */
function expandCopyText(lines, workspaceRoot, opts) {
    opts = opts || {};
    const resolve = opts.resolve || resolveCopybookPath;
    const read = opts.read || ((p) => fs.readFileSync(p, 'utf-8'));
    const markers = opts.markers !== false;
    const chain = opts.chain || new Set();
    /** @type {string[]} */
    const out = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isComment(line)) { out.push(line); continue; }

        const copyMatch = COPY_REGEX.exec(line);
        if (!copyMatch) { out.push(line); continue; }

        const copyName = copyMatch[1];
        const key = copyName.toUpperCase();
        const { replacements, endLine } = extractReplacements(lines, i);
        const resolved = resolve(copyName, workspaceRoot);

        // Codice che precede la COPY sulla stessa riga (es. "01 WS-OUTER. COPY X.")
        // va preservato per non perderlo nell'espansione.
        const prefix = line.substring(0, copyMatch.index).replace(/\s+$/, '');
        const hasPrefix = prefix.trim().length > 0;

        // COPY non risolvibile o ricorsiva: lascia le righe originali.
        if (!resolved || chain.has(key)) {
            for (let k = i; k <= endLine; k++) out.push(lines[k]);
            if (markers) {
                out.push('      * COBOL Lens: COPY ' + copyName +
                    (chain.has(key) ? ' non espansa (ricorsione)' : ' non trovata'));
            }
            i = endLine;
            continue;
        }

        let content;
        try {
            content = read(resolved);
        } catch (e) {
            for (let k = i; k <= endLine; k++) out.push(lines[k]);
            i = endLine;
            continue;
        }

        const childChain = new Set(chain);
        childChain.add(key);
        let subLines = expandCopyText(content.split(/\r?\n/), workspaceRoot, {
            resolve, read, markers, chain: childChain
        });
        subLines = applyTextReplacements(subLines, replacements);

        if (hasPrefix) out.push(prefix);
        if (markers) {
            out.push('      * >>> COPY ' + copyName +
                (replacements.length ? ' REPLACING' : '') + ' (COBOL Lens)');
        }
        for (const s of subLines) out.push(s);
        if (markers) {
            out.push('      * <<< END COPY ' + copyName);
        }

        i = endLine;
    }

    return out;
}

/**
 * Individua i blocchi EXEC SQL/CICS/DLI ... END-EXEC che si estendono su piu'
 * righe fisiche. Restituisce gli intervalli [start, end] (0-based, inclusivi).
 * I blocchi EXEC ... END-EXEC su una sola riga vengono ignorati (nulla da
 * ripiegare). Righe vuote e commenti non interrompono il blocco.
 * @param {string[]} lines
 * @returns {{ start: number, end: number }[]}
 */
function findExecBlocks(lines) {
    /** @type {{ start: number, end: number }[]} */
    const blocks = [];
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line || isComment(line) || !line.trim()) continue;
        const upper = line.toUpperCase();
        if (start < 0) {
            if (/\bEXEC\s+(SQL|CICS|DLI|DL1|ADS)\b/.test(upper) && !/\bEND-EXEC\b/.test(upper)) {
                start = i;
            }
        } else if (/\bEND-EXEC\b/.test(upper)) {
            if (i > start) blocks.push({ start, end: i });
            start = -1;
        }
    }
    return blocks;
}

/**
 * Verbi COBOL che introducono uno statement il cui operando (o parte di esso)
 * puo' essere una destinazione in scrittura. Usato da classifyWriteOccurrence.
 */
const WRITE_STATEMENT_VERBS = new Set([
    'MOVE', 'SET', 'COMPUTE', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE',
    'INITIALIZE', 'ACCEPT', 'STRING', 'UNSTRING', 'INSPECT', 'PERFORM',
    'READ', 'RETURN'
]);

/**
 * Maschera i letterali stringa di una riga sostituendone il contenuto con
 * spazi (mantenendo le posizioni), cosi' le keyword tra apici non contano.
 * @param {string} line
 * @returns {string}
 */
function maskStringLiteralsKeepLen(line) {
    let out = '';
    let quote = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
            out += ' ';
            if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
            out += ' ';
        } else {
            out += ch;
        }
    }
    return out;
}

/**
 * Stabilisce se l'occorrenza di un identificatore (alla colonna occStart della
 * riga) e' usata come DESTINAZIONE in SCRITTURA dallo statement COBOL della
 * riga, oppure in sola LETTURA. L'analisi e' euristica e per riga singola:
 * copre i casi piu' comuni (MOVE ... TO, COMPUTE = , SET ... TO, ADD/SUBTRACT/
 * MULTIPLY/DIVIDE con TO/FROM/BY/INTO/GIVING/REMAINDER, INITIALIZE, ACCEPT,
 * STRING/UNSTRING INTO, INSPECT ... TALLYING, PERFORM VARYING/AFTER, READ/
 * RETURN ... INTO). In caso di dubbio, o su righe di continuazione senza verbo,
 * restituisce 'read' (scelta prudente). Gli identificatori dentro parentesi
 * (subscript/indice) sono sempre 'read'.
 * @param {string} lineText - testo della riga (non mascherato)
 * @param {number} occStart - colonna 0-based dell'inizio dell'occorrenza
 * @returns {'read'|'write'}
 */
function classifyWriteOccurrence(lineText, occStart) {
    if (!lineText || isComment(lineText)) return 'read';
    const masked = maskStringLiteralsKeepLen(lineText).toUpperCase();

    // Dentro parentesi = subscript/indice: mai la destinazione dello statement.
    let depth = 0;
    for (let i = 0; i < occStart && i < masked.length; i++) {
        const c = masked[i];
        if (c === '(') depth++;
        else if (c === ')') depth = Math.max(0, depth - 1);
    }
    if (depth > 0) return 'read';

    // Tokenizza gli identificatori (parole COBOL) con la loro posizione.
    /** @type {{ text: string, start: number }[]} */
    const tokens = [];
    const re = /[A-Z0-9-]+/g;
    let m;
    while ((m = re.exec(masked)) !== null) {
        tokens.push({ text: m[0], start: m.index });
    }
    const occIdx = tokens.findIndex(t => t.start === occStart);
    if (occIdx < 0) return 'read';

    // Verbo di testa dello statement: primo token che e' un verbo noto.
    let verbIdx = -1;
    let verb = null;
    for (let i = 0; i < tokens.length; i++) {
        if (WRITE_STATEMENT_VERBS.has(tokens[i].text)) { verbIdx = i; verb = tokens[i].text; break; }
    }
    if (verbIdx < 0 || occIdx < verbIdx) return 'read';

    // Indice del primo token uguale a kw dopo il verbo.
    const idxOf = (kw) => {
        for (let i = verbIdx + 1; i < tokens.length; i++) {
            if (tokens[i].text === kw) return i;
        }
        return -1;
    };
    const afterKw = (kw) => { const k = idxOf(kw); return k >= 0 && occIdx > k ? 'write' : 'read'; };

    switch (verb) {
        case 'MOVE':
            // MOVE src TO dst [dst2 ...]: destinazioni dopo TO.
            return afterKw('TO');
        case 'SET': {
            // SET dst [dst2] TO val   |   SET dst UP/DOWN BY n: destinazioni PRIMA.
            const bounds = ['TO', 'UP', 'DOWN'].map(idxOf).filter(x => x >= 0);
            if (bounds.length === 0) return 'read';
            const boundary = Math.min(...bounds);
            return occIdx < boundary ? 'write' : 'read';
        }
        case 'COMPUTE': {
            // COMPUTE dst [ROUNDED] = espr: destinazioni prima del primo '='.
            const eqPos = masked.indexOf('=', tokens[verbIdx].start);
            if (eqPos < 0) return 'read';
            return occStart < eqPos ? 'write' : 'read';
        }
        case 'ADD':
            // ADD ... TO dst | ADD ... GIVING dst (GIVING ha priorita').
            return idxOf('GIVING') >= 0 ? afterKw('GIVING') : afterKw('TO');
        case 'SUBTRACT':
            return idxOf('GIVING') >= 0 ? afterKw('GIVING') : afterKw('FROM');
        case 'MULTIPLY':
            return idxOf('GIVING') >= 0 ? afterKw('GIVING') : afterKw('BY');
        case 'DIVIDE': {
            if (afterKw('REMAINDER') === 'write') return 'write';
            if (idxOf('GIVING') >= 0) {
                const g = idxOf('GIVING');
                const rem = idxOf('REMAINDER');
                if (occIdx > g && (rem < 0 || occIdx < rem)) return 'write';
                return 'read';
            }
            return afterKw('INTO');
        }
        case 'INITIALIZE': {
            // INITIALIZE dst [dst2 ...] [REPLACING ...]: tutti i target prima di REPLACING.
            const repl = idxOf('REPLACING');
            if (repl >= 0 && occIdx > repl) return 'read';
            return 'write';
        }
        case 'ACCEPT':
            // ACCEPT dst [FROM ...]: dst e' scrittura, dopo FROM e' lettura.
            return afterKw('FROM') === 'write' ? 'read' : 'write';
        case 'STRING':
        case 'UNSTRING':
        case 'READ':
        case 'RETURN':
            return afterKw('INTO');
        case 'INSPECT': {
            const tally = idxOf('TALLYING');
            if (tally >= 0 && occIdx > tally) {
                const forIdx = idxOf('FOR');
                if (forIdx < 0 || occIdx < forIdx) return 'write';
            }
            return 'read';
        }
        case 'PERFORM': {
            // PERFORM VARYING v ... [AFTER v2 ...]: la variabile subito dopo
            // VARYING/AFTER e' scrittura.
            const vary = idxOf('VARYING');
            if (vary >= 0 && occIdx === vary + 1) return 'write';
            const after = idxOf('AFTER');
            if (after >= 0 && occIdx === after + 1) return 'write';
            return 'read';
        }
        default:
            return 'read';
    }
}

module.exports = {
    parseCobolSymbols,
    resolveCopybookPath,
    resolveSearchFolders,
    withCopySource,
    parseCallStatement,
    resolveProgramPath,
    parseDataLevel,
    parseValueClause,
    findConditionNames,
    findConditionParent,
    expandCopyText,
    applyTextReplacements,
    parseReplacingClause,
    replaceCopyName,
    findExecBlocks,
    classifyWriteOccurrence,
    isComment,
    COPY_REGEX,
    REPLACING_PAIR_REGEX,
    VARIABLE_DEF_REGEX,
    PARAGRAPH_REGEX,
    SECTION_REGEX,
    COBOL_RESERVED
};
