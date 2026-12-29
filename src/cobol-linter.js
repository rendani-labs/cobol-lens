// @ts-check
'use strict';

/**
 * COBOL Linter integrato in COBOL Lens.
 * Porta JavaScript del linter Python (cobol-linter.py).
 * 
 * Ogni regola e' una funzione che riceve le righe del file e la configurazione,
 * e restituisce un array di diagnostiche VS Code.
 * 
 * Le regole sono attivabili/disattivabili singolarmente via settings.
 */

const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { isComment, resolveCopybookPath, resolveSearchFolders, withCopySource, COPY_REGEX, COBOL_RESERVED, parseReplacingClause, replaceCopyName } = require('./cobol-parser');
const { detectUsage, elementarySize, hasImplicitSize, hasSignSeparate, inheritGroupUsage, isElementaryEntry } = require('./cobol-layout');
const { msg, getLang, setLang } = require('./messages');

// ============================================================================
// Helper
// ============================================================================

const SEPARATOR_PATTERN = '*' + '-'.repeat(65);

/**
 * Source format corrente (impostato da runLinter prima di eseguire le regole).
 * 'fixed' = formato fisso standard (col 1-6 seq, col 7 ind, col 8-72 code)
 * 'variable' = formato variabile ($SET sourceformat(variable)) - nessun limite destro
 * 'free' = formato libero ($SET sourceformat(free)) - nessuna area fissa
 */
let currentSourceFormat = 'fixed';

/**
 * Indica se il file corrente e' una copybook di dati (frammento privo di
 * DIVISION/SECTION, composto da voci di dato con numero di livello).
 * Impostato da runLinter prima di eseguire le regole. Quando true, le regole
 * orientate ai dati (missing-period, pic-missing, ecc.) devono considerare
 * l'intero file come se fosse dentro una sezione dati.
 */
let currentIsCopybook = false;

/**
 * Cache per-run di isSkippable/getCodeContent: ogni regola rilegge le stesse
 * righe (~86 chiamate a riga). Non nulla SOLO dentro runLinter, che la azzera
 * nel finally. I risultati dipendono dal source format: se cambia, si svuota.
 * @type {{format: string, skip: Map<string, boolean>, code: Map<string, string>} | null}
 */
let lineCache = null;

/**
 * @returns {typeof lineCache}
 */
function activeLineCache() {
    const c = lineCache;
    if (c !== null && c.format !== currentSourceFormat) {
        c.skip.clear();
        c.code.clear();
        c.format = currentSourceFormat;
    }
    return c;
}

/**
 * Rileva se il contenuto e' una copybook di DATI.
 * Una copybook e' un frammento incluso via COPY: non contiene alcun header di
 * DIVISION. Per distinguere una copy di dati da una copy di procedure, si
 * verifica che la prima riga di codice significativa sia una voce con numero
 * di livello (es. 01/05/10...).
 * @param {string[]} lines
 * @returns {boolean}
 */
function detectCopybook(lines) {
    let firstCode = null;
    for (let i = 0; i < lines.length; i++) {
        if (isSkippable(lines[i])) continue;
        const trimmed = getCodeContent(lines[i]).trim();
        if (!trimmed) continue;
        const upper = trimmed.toUpperCase();
        // Un header di DIVISION indica un programma completo, non una copy.
        if (/\bDIVISION\b/.test(upper)) return false;
        if (firstCode === null) firstCode = upper;
    }
    if (firstCode === null) return false;
    // Copy di dati: la prima riga di codice e' una voce con numero di livello
    // E un nome valido (almeno una lettera), non una continuazione numerica
    // (es. un elenco di VALUES su piu' righe).
    return !!isDataItemStart(firstCode);
}

/**
 * Rileva se il contenuto e' un frammento incluso via COPY (dati O procedure):
 * nessun header DIVISION in tutto il file.
 * @param {string[]} lines
 * @returns {boolean}
 */
function detectCopyFile(lines) {
    let hasCode = false;
    for (let i = 0; i < lines.length; i++) {
        if (isSkippable(lines[i])) continue;
        const upper = getCodeContent(lines[i]).trim().toUpperCase();
        if (!upper) continue;
        hasCode = true;
        if (/\bDIVISION\b/.test(upper)) return false;
    }
    return hasCode;
}

/**
 * Rileva il source format dal contenuto del file.
 * Cerca la direttiva $SET sourceformat(...) nelle prime righe.
 * @param {string[]} lines
 * @returns {'fixed'|'variable'|'free'}
 */
function detectSourceFormat(lines) {
    // Cerca nelle prime 20 righe (le direttive $SET devono essere all'inizio)
    const limit = Math.min(lines.length, 20);
    for (let i = 0; i < limit; i++) {
        const line = lines[i].trim().toUpperCase();
        const match = line.match(/\$SET\s+SOURCEFORMAT\s*\(\s*(VARIABLE|FREE)\s*\)/i);
        if (match) {
            return match[1].toUpperCase() === 'FREE' ? 'free' : 'variable';
        }
    }
    return 'fixed';
}

/**
 * Verifica se una riga e' vuota o solo spazi.
 * @param {string} line
 * @returns {boolean}
 */
function isBlank(line) {
    return line.trim() === '';
}

/**
 * Verifica se e' una direttiva $SET.
 * @param {string} line
 * @returns {boolean}
 */
function isSetDirective(line) {
    return line.trim().startsWith('$SET');
}

/**
 * Verifica se la riga deve essere ignorata.
 * @param {string} line
 * @returns {boolean}
 */
function isSkippable(line) {
    const c = activeLineCache();
    if (c === null) return computeSkippable(line);
    let v = c.skip.get(line);
    if (v === undefined) {
        v = computeSkippable(line);
        c.skip.set(line, v);
    }
    return v;
}

/**
 * @param {string} line
 * @returns {boolean}
 */
function computeSkippable(line) {
    if (isBlank(line)) return true;
    if (isComment(line)) return true;
    if (isSetDirective(line)) return true;
    if (line.length > 7) {
        const codePart = line.substring(7).trim();
        if (codePart.startsWith('*>')) return true;
    }
    return isPrintDirective(line);
}

/**
 * Riga con la sola direttiva di stampa EJECT / SKIP1-3: non fa parte di alcuna frase.
 * @param {string} line
 * @returns {boolean}
 */
function isPrintDirective(line) {
    const area = currentSourceFormat === 'fixed' ? line.substring(7, 72) : line.substring(7);
    return /^\s*(?:EJECT|SKIP[123])\s*\.?\s*$/i.test(area);
}

/** @type {WeakMap<string[], {format: string, set: Set<number>}>} */
const indentedHeaderCache = new WeakMap();

/**
 * Righe con un header di paragrafo/SECTION rientrato di 1-3 colonne: l'area A
 * va da colonna 8 a 11. Vale solo se la frase precedente e' chiusa da un punto,
 * altrimenti il nome puo' essere l'operando di un'istruzione aperta.
 * @param {string[]} lines
 * @returns {Set<number>}
 */
function indentedHeaderLines(lines) {
    const cached = indentedHeaderCache.get(lines);
    if (cached && cached.format === currentSourceFormat) return cached.set;
    const set = new Set();
    let closed = true;
    for (let i = 0; currentSourceFormat !== 'free' && i < lines.length; i++) {
        if (isSkippable(lines[i])) continue;
        const code = stripLiterals(getCodeContent(lines[i]).toUpperCase());
        if (!code.trim()) continue;
        const m = closed && code.match(/^\s{1,3}([A-Z0-9][\w-]*)(?:\.(?=\s|$)|\s+SECTION\b)/);
        if (m && /[A-Z]/.test(m[1]) && !COBOL_RESERVED_EXTENDED.has(m[1])) set.add(i);
        closed = code.trimEnd().endsWith('.');
    }
    indentedHeaderCache.set(lines, { format: currentSourceFormat, set });
    return set;
}

/**
 * La riga puo' essere un header di paragrafo/SECTION (inizia in area A)?
 * @param {string[]} lines
 * @param {number} i
 * @param {string} code - getCodeContent(lines[i])
 * @returns {boolean}
 */
function startsInAreaA(lines, i, code) {
    return !/^\s/.test(code) || indentedHeaderLines(lines).has(i);
}

/**
 * Restituisce il contenuto codice.
 * - fixed: col 8-72
 * - variable: col 8 fino a fine riga (nessun limite destro)
 * - free: intera riga
 * @param {string} line
 * @returns {string}
 */
function getCodeContent(line) {
    const c = activeLineCache();
    if (c === null) return computeCodeContent(line);
    let v = c.code.get(line);
    if (v === undefined) {
        v = computeCodeContent(line);
        c.code.set(line, v);
    }
    return v;
}

/**
 * @param {string} line
 * @returns {string}
 */
function computeCodeContent(line) {
    if (isComment(line) || isSetDirective(line) || isBlank(line)) return '';

    if (currentSourceFormat === 'free') {
        const trimmed = line.trim();
        if (trimmed.startsWith('*>')) return '';
        return line;
    }

    // fixed e variable: col 7 indicator, code da col 8
    if (line.length >= 7) {
        const code = currentSourceFormat === 'variable'
            ? line.substring(7)          // variable: nessun limite destro
            : (line.length > 7 ? line.substring(7, 72) : '');  // fixed: col 8-72
        if (code.trim().startsWith('*>')) return '';
        return code;
    }
    return '';
}

/**
 * Rimuove il contenuto tra apici per confronti.
 * @param {string} text
 * @returns {string}
 */
function stripLiterals(text) {
    // Il prefisso di tipo (X'..' esadecimale, N/NX nazionale, Z/G/U/B/H/O) fa
    // parte del letterale e va rimosso insieme al contenuto tra apici.
    let result = text
        .replace(/(?<![A-Z0-9-])(?:NX|X|N|Z|G|U|B|H|O)?'[^']*'/gi, '')
        .replace(/(?<![A-Z0-9-])(?:NX|X|N|Z|G|U|B|H|O)?"[^"]*"/gi, '');
    // Stringa non terminata (es. apice di chiusura troncato oltre la col 72):
    // rimuove dal primo apice rimasto fino a fine riga, cosi' il contenuto
    // della stringa non viene scambiato per codice/variabili.
    const q = result.search(/['"]/);
    if (q >= 0) result = result.substring(0, q).replace(/(?<![A-Z0-9-])(?:NX|X|N|Z|G|U|B|H|O)$/i, '');
    return result;
}

/**
 * Come stripLiterals, ma sostituisce il contenuto dei letterali con spazi
 * invece di rimuoverlo: usata dove servono ancora gli indici di colonna
 * della riga originale (es. no-goto, che calcola colStart/colEnd).
 * @param {string} text
 * @returns {string}
 */
function maskLiterals(text) {
    let result = text
        .replace(/(?<![A-Z0-9-])(?:NX|X|N|Z|G|U|B|H|O)?'[^']*'/gi, (m) => ' '.repeat(m.length))
        .replace(/(?<![A-Z0-9-])(?:NX|X|N|Z|G|U|B|H|O)?"[^"]*"/gi, (m) => ' '.repeat(m.length));
    const q = result.search(/['"]/);
    if (q >= 0) {
        const prefixMatch = result.substring(0, q).match(/(?:NX|X|N|Z|G|U|B|H|O)$/i);
        const start = prefixMatch ? q - prefixMatch[0].length : q;
        result = result.substring(0, start) + ' '.repeat(result.length - start);
    }
    return result;
}

/**
 * Trova l'indice del primo punto TERMINATORE di frase in una stringa.
 * In COBOL un punto e' un separatore solo se seguito da uno spazio o dalla fine
 * della riga. I punti seguiti da una cifra (punto decimale di un letterale
 * numerico come 12.50, oppure carattere di edit in una PICTURE come ZZ9.99)
 * NON sono terminatori e vengono ignorati.
 * @param {string} text - testo gia' privato dei letterali stringa
 * @returns {number} indice 0-based del punto terminatore, oppure -1
 */
function findTerminatorPeriod(text) {
    for (let k = 0; k < text.length; k++) {
        if (text[k] !== '.') continue;
        const next = k + 1 < text.length ? text[k + 1] : '';
        if (next === '' || /\s/.test(next)) return k;
    }
    return -1;
}

// ============================================================================
// Contesto di analisi
// ============================================================================

class AnalysisContext {
    constructor() {
        this.currentDivision = '';
        this.inFileControl = false;
        // In una copybook di dati (frammento senza DIVISION/SECTION) l'intero
        // file va considerato come contesto dati: non esistono header che
        // attivino i flag di sezione, quindi li inizializziamo qui.
        this.inWorkingStorage = currentIsCopybook;
        this.inLinkage = false;
        this.inFileSection = false;
        // SCREEN SECTION / REPORT SECTION: tracciate a parte (niente dati
        // "normali" dentro, niente eredita' dei flag della sezione precedente).
        this.inScreenSection = false;
        this.inReportSection = false;
        this.inProcedure = false;
        this.inExecBlock = false;
    }

    /**
     * @param {string} line
     * @param {string} code
     */
    update(line, code) {
        // "ID DIVISION." e' un alias valido di "IDENTIFICATION DIVISION." (COBOL
        // standard): normalizzato qui cosi' tutte le regole a valle (divisione
        // corrente, chars-after-period, ecc.) lo riconoscono allo stesso modo.
        const upper = code.trim().toUpperCase()
            .replace(/\bID\s+DIVISION\b/, 'IDENTIFICATION DIVISION');

        // Track EXEC CICS / EXEC SQL / EXEC DLI ... END-EXEC blocks
        if (/\bEXEC\s+(CICS|SQL|DLI)\b/.test(upper)) this.inExecBlock = true;
        if (/\bEND-EXEC\b/.test(upper)) this.inExecBlock = false;

        // Fine di un programma dentro un file multi-programma (END PROGRAM /
        // programmi annidati): si riparte da zero, altrimenti la IDENTIFICATION
        // DIVISION del programma successivo sembra "fuori ordine" e i suoi dati
        // ereditano i flag di sezione del programma precedente.
        if (/\bEND\s+PROGRAM\b/.test(upper)) {
            this.currentDivision = '';
            this._resetSections();
        }

        if (upper.includes('IDENTIFICATION DIVISION')) {
            this.currentDivision = 'IDENTIFICATION';
            this._resetSections();
        } else if (upper.includes('ENVIRONMENT DIVISION')) {
            this.currentDivision = 'ENVIRONMENT';
            this._resetSections();
        } else if (upper.includes('DATA DIVISION')) {
            this.currentDivision = 'DATA';
            this._resetSections();
        } else if (upper.includes('PROCEDURE DIVISION')) {
            this.currentDivision = 'PROCEDURE';
            this._resetSections();
            this.inProcedure = true;
        }

        if (upper.includes('FILE-CONTROL')) {
            this.inFileControl = true;
            this.inWorkingStorage = false;
            this.inLinkage = false;
            this.inFileSection = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        } else if (upper.includes('FILE SECTION')) {
            this.inFileSection = true;
            this.inFileControl = false;
            this.inWorkingStorage = false;
            this.inLinkage = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        } else if (upper.includes('WORKING-STORAGE SECTION')) {
            this.inWorkingStorage = true;
            this.inFileControl = false;
            this.inFileSection = false;
            this.inLinkage = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        } else if (upper.includes('LOCAL-STORAGE SECTION')) {
            // Stessa visibilita'/regole della WORKING-STORAGE (differisce solo
            // per il ciclo di vita a runtime, irrilevante per il linter).
            this.inWorkingStorage = true;
            this.inFileControl = false;
            this.inFileSection = false;
            this.inLinkage = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        } else if (upper.includes('LINKAGE SECTION')) {
            this.inLinkage = true;
            this.inWorkingStorage = false;
            this.inFileControl = false;
            this.inFileSection = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        } else if (upper.includes('SCREEN SECTION')) {
            this.inScreenSection = true;
            this.inReportSection = false;
            this.inFileControl = false;
            this.inWorkingStorage = false;
            this.inFileSection = false;
            this.inLinkage = false;
        } else if (upper.includes('REPORT SECTION')) {
            this.inReportSection = true;
            this.inScreenSection = false;
            this.inFileControl = false;
            this.inWorkingStorage = false;
            this.inFileSection = false;
            this.inLinkage = false;
        } else if (upper.includes('COMMUNICATION SECTION')) {
            this.inFileControl = false;
            this.inWorkingStorage = false;
            this.inFileSection = false;
            this.inLinkage = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        } else if (upper.endsWith('SECTION.') && !['DATA', ''].includes(this.currentDivision)) {
            this.inFileControl = false;
            this.inWorkingStorage = false;
            this.inLinkage = false;
            this.inFileSection = false;
            this.inScreenSection = false;
            this.inReportSection = false;
        }
    }

    _resetSections() {
        this.inFileControl = false;
        this.inWorkingStorage = false;
        this.inLinkage = false;
        this.inFileSection = false;
        this.inScreenSection = false;
        this.inReportSection = false;
        this.inProcedure = this.currentDivision === 'PROCEDURE';
        this.inExecBlock = false;
    }
}

// ============================================================================
// Severity helper
// ============================================================================

/**
 * Converte stringa severity in DiagnosticSeverity VS Code.
 * @param {string} sev
 * @returns {vscode.DiagnosticSeverity}
 */
function toSeverity(sev) {
    switch (sev) {
        case 'error': return vscode.DiagnosticSeverity.Error;
        case 'warning': return vscode.DiagnosticSeverity.Warning;
        case 'info': return vscode.DiagnosticSeverity.Information;
        default: return vscode.DiagnosticSeverity.Warning;
    }
}

/**
 * Crea una diagnostica.
 * @param {number} lineNum - 0-based
 * @param {string} severity
 * @param {string} ruleId
 * @param {string} message
 * @param {number} [colStart]
 * @param {number} [colEnd]
 * @param {string} [symbolName] - Nome del simbolo da evidenziare (usato nel post-processing)
 * @returns {vscode.Diagnostic}
 */
function makeDiag(lineNum, severity, ruleId, message, colStart, colEnd, symbolName) {
    const range = new vscode.Range(
        lineNum, colStart || 0,
        lineNum, colEnd || 999
    );
    const diag = new vscode.Diagnostic(range, message, toSeverity(severity));
    diag.source = 'COBOL Lens';
    diag.code = ruleId;
    if (symbolName) diag._symbolName = symbolName;
    return diag;
}

// ============================================================================
// REGOLE
// ============================================================================

/**
 * @typedef {Object} RuleConfig
 * @property {boolean} enabled
 * @property {string} severity
 * @property {string} variableSeverity - solo move-alphanumeric-to-numeric: sorgente variabile
 * @property {number} [maxColumn]
 * @property {number} [expectedColumn]
 */

/**
 * Legge la configurazione di una regola.
 * @param {string} ruleId
 * @returns {RuleConfig}
 */
function getRuleConfig(ruleId) {
    const config = vscode.workspace.getConfiguration('cobolLens.linter.rules');
    const severity = config.get(`${ruleId}.severity`, undefined);
    const enabled = config.get(`${ruleId}.enabled`, true);

    return {
        enabled: enabled !== false,
        severity: severity || RULE_DEFAULT_SEVERITIES[ruleId] || 'warning',
        variableSeverity: config.get(`${ruleId}.variableSeverity`, undefined) || 'warning'
    };
}

// Devono coincidere con i default di package.json (verificato dai test).
const RULE_DEFAULT_SEVERITIES = {
    'col72': 'error', 'no-goto': 'warning', 'no-at-end': 'error',
    'no-level-77-78': 'error', 'uppercase': 'warning',
    'division-separator': 'warning', 'pic-alignment': 'warning',
    'select-col12': 'warning', 'assign-col29': 'warning',
    'ws-levels': 'warning', 'paragraph-naming': 'warning',
    'no-else-if': 'warning', 'move-to-alignment': 'warning',
    'ws-level-spacing': 'warning', 'end-structure': 'warning',
    'end-structure-strict': 'warning',
    'undefined-variable': 'error', 'undefined-paragraph': 'error',
    'unused-paragraph': 'warning', 'unused-variable': 'warning',
    'duplicate-variable': 'error', 'missing-period': 'error',
    'pic-missing': 'error', 'mismatched-copy': 'error',
    'perform-thru-order': 'error', 'section-order': 'error',
    'empty-paragraph': 'warning', 'consecutive-perform-spacing': 'warning',
    'missing-file-status': 'warning', 'missing-stop-run': 'warning',
    'and-or-if': 'error',
    'redefines-size': 'error',
    'invalid-column-7': 'error',
    'unsubscripted-occurs': 'error',
    'orphan-scope-delimiter': 'error',
    'variable-name-length': 'error',
    'missing-level': 'error',
    'chars-after-period': 'error',
    'compute-multiline-asterisk': 'warning',
    'alphanumeric-in-compute': 'error',
    'move-alphanumeric-to-numeric': 'error',
    'duplicate-paragraph': 'error',
    'alter-statement': 'warning',
    'next-sentence': 'warning',
    'evaluate-without-when-other': 'warning',
    'perform-varying-without-until': 'warning',
    'level-88-without-parent': 'error',
    'move-truncation': 'warning',
    'odo-not-last': 'error',
    'consecutive-periods': 'error',
    'program-id-filename': 'error',
    'perform-range-exit': 'error',
    'perform-thru-mismatch': 'warning',
    'string-delimited': 'warning'
};

// ---------------------------------------------------------------------------
// col72
// ---------------------------------------------------------------------------
function checkCol72(lines) {
    const cfg = getRuleConfig('col72');
    if (!cfg.enabled) return [];
    const diags = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw) && !isPrintDirective(raw)) continue;
        if (raw.length <= 72) continue;

        // Standard interno: in formato fixed NON e' ammesso alcun contenuto
        // da colonna 73 in poi.
        const beyond72 = raw.substring(72);
        if (/\S/.test(beyond72)) {
            diags.push(makeDiag(i, cfg.severity, 'col72',
                msg('col72'), 72, raw.length));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// no-goto
// ---------------------------------------------------------------------------
function checkNoGoto(lines) {
    const cfg = getRuleConfig('no-goto');
    if (!cfg.enabled) return [];
    const diags = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = maskLiterals(getCodeContent(raw)).toUpperCase();
        const goMatch = code.match(/\bGO\s+TO\b/) || code.match(/\bGOTO\b/);
        if (goMatch) {
            const colStart = 7 + goMatch.index;
            const colEnd = colStart + goMatch[0].length;
            diags.push(makeDiag(i, cfg.severity, 'no-goto',
                msg('noGoto'), colStart, colEnd));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// no-at-end
// ---------------------------------------------------------------------------
function checkNoAtEnd(lines) {
    const cfg = getRuleConfig('no-at-end');
    if (!cfg.enabled) return [];
    const diags = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = stripLiterals(getCodeContent(raw)).toUpperCase();
        if (/\bAT\s+END\b/.test(code) || /\bNOT\s+AT\s+END\b/.test(code)) {
            diags.push(makeDiag(i, cfg.severity, 'no-at-end',
                msg('noAtEnd')));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// no-level-77-78
// ---------------------------------------------------------------------------
function checkNoLevel7778(lines) {
    const cfg = getRuleConfig('no-level-77-78');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (ctx.inWorkingStorage) {
            const stripped = code.trim();
            const item = isDataItemStart(stripped.toUpperCase());
            if (item && (item.level === 77 || item.level === 78)) {
                diags.push(makeDiag(i, cfg.severity, 'no-level-77-78',
                    msg('noLevel7778', String(item.level))));
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// uppercase
// ---------------------------------------------------------------------------
function checkUppercase(lines) {
    const cfg = getRuleConfig('uppercase');
    if (!cfg.enabled) return [];
    const diags = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        if (raw.length < 8) continue;
        const code = (currentSourceFormat === 'fixed' && raw.length > 72)
            ? raw.substring(7, 72)
            : raw.substring(7);
        if (code.trim().startsWith('*>')) continue;
        let cleaned = stripLiterals(code);
        cleaned = cleaned.replace(/<[^>]*>/g, '');
        if (cleaned !== cleaned.toUpperCase() && cleaned.trim()) {
            diags.push(makeDiag(i, cfg.severity, 'uppercase',
                msg('uppercase')));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// division-separator
// ---------------------------------------------------------------------------
function checkDivisionSeparator(lines) {
    const cfg = getRuleConfig('division-separator');
    if (!cfg.enabled) return [];
    const diags = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw).trim().toUpperCase();
        let isDivOrSec = false;
        if (/\bDIVISION\b/.test(code) && !code.includes('IDENTIFICATION')) {
            isDivOrSec = true;
        } else if (code.endsWith('SECTION.')) {
            if (code.includes('WORKING-STORAGE SECTION') || code.includes('LINKAGE SECTION')) {
                isDivOrSec = true;
            }
        }
        if (isDivOrSec && i > 0) {
            let prevIdx = i - 1;
            let foundSep = false;
            while (prevIdx >= 0) {
                const prev = lines[prevIdx];
                if (isBlank(prev)) { prevIdx--; continue; }
                if (prev.includes(SEPARATOR_PATTERN)) foundSep = true;
                break;
            }
            if (!foundSep) {
                diags.push(makeDiag(i, cfg.severity, 'division-separator',
                    msg('divisionSeparator', code)));
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// pic-alignment
// ---------------------------------------------------------------------------
function checkPicAlignment(lines) {
    const cfg = getRuleConfig('pic-alignment');
    if (!cfg.enabled) return [];
    const expected = vscode.workspace.getConfiguration('cobolLens').get('format.pictureColumn', 45);
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection) {
            const upperRaw = raw.toUpperCase();
            const picMatch = upperRaw.match(/\bPIC(?:TURE)?\b/);
            if (picMatch) {
                const picCol = upperRaw.indexOf(picMatch[0]) + 1; // 1-based
                const beforePic = raw.substring(0, upperRaw.indexOf(picMatch[0])).trimEnd();
                if (beforePic.length < expected - 2 && picCol !== expected) {
                    diags.push(makeDiag(i, cfg.severity, 'pic-alignment',
                        msg('picAlignment', picCol, expected)));
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// select-col12
// ---------------------------------------------------------------------------
function checkSelectCol12(lines) {
    const cfg = getRuleConfig('select-col12');
    if (!cfg.enabled) return [];
    const expected = 12;
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (ctx.inFileControl) {
            const upperRaw = raw.toUpperCase();
            const selMatch = /\bSELECT\b/.exec(upperRaw);
            if (selMatch) {
                const selCol = selMatch.index + 1;
                if (selCol !== expected) {
                    diags.push(makeDiag(i, cfg.severity, 'select-col12',
                        msg('selectCol12', selCol, expected)));
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// assign-col29
// ---------------------------------------------------------------------------
function checkAssignCol29(lines) {
    const cfg = getRuleConfig('assign-col29');
    if (!cfg.enabled) return [];
    const expected = 29;
    const keywords = ['ASSIGN', 'ORGANIZATION', 'RECORD KEY', 'ACCESS', 'STATUS'];
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (ctx.inFileControl) {
            const upperRaw = raw.toUpperCase();
            const stripped = upperRaw.trim();
            for (const kw of keywords) {
                const re = new RegExp('\\b' + kw + '\\b');
                const kwMatch = re.exec(upperRaw);
                if (kwMatch && stripped.startsWith(kw)) {
                    const kwCol = kwMatch.index + 1;
                    if (kwCol !== expected) {
                        diags.push(makeDiag(i, cfg.severity, 'assign-col29',
                            msg('assignCol29', kw, kwCol, expected)));
                    }
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// ws-levels
// ---------------------------------------------------------------------------
function checkWsLevels(lines) {
    const cfg = getRuleConfig('ws-levels');
    if (!cfg.enabled) return [];
    const validLevels = new Set([1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 66, 88]);
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (ctx.inWorkingStorage || ctx.inLinkage) {
            const stripped = code.trim();
            const dataItem = isDataItemStart(stripped.toUpperCase());
            if (dataItem) {
                const level = dataItem.level;
                if (!validLevels.has(level)) {
                    diags.push(makeDiag(i, cfg.severity, 'ws-levels',
                        msg('wsLevels', String(level).padStart(2, '0'))));
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// no-else-if
// ---------------------------------------------------------------------------
function checkNoElseIf(lines) {
    const cfg = getRuleConfig('no-else-if');
    if (!cfg.enabled) return [];
    const diags = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = stripLiterals(getCodeContent(raw)).toUpperCase();
        if (/\bELSE\s+IF\b/.test(code)) {
            diags.push(makeDiag(i, cfg.severity, 'no-else-if',
                msg('noElseIf')));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// move-to-alignment
// ---------------------------------------------------------------------------
function checkMoveToAlignment(lines) {
    const cfg = getRuleConfig('move-to-alignment');
    if (!cfg.enabled) return [];
    const expected = vscode.workspace.getConfiguration('cobolLens').get('format.pictureColumn', 45);
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (!ctx.inProcedure || !code.trim()) continue;
        const upperRaw = raw.toUpperCase();
        const moveMatch = /\bMOVE\b/.exec(upperRaw);
        if (moveMatch) {
            const afterMove = upperRaw.substring(moveMatch.index + moveMatch[0].length);
            const toMatch = /\bTO\b/.exec(afterMove);
            if (toMatch) {
                const toCol = moveMatch.index + moveMatch[0].length + toMatch.index + 1;
                const beforeTo = raw.substring(0, moveMatch.index + moveMatch[0].length + toMatch.index).trimEnd();
                if (beforeTo.length < expected - 2 && toCol !== expected) {
                    diags.push(makeDiag(i, cfg.severity, 'move-to-alignment',
                        msg('moveToAlignment', toCol, expected)));
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// ws-level-spacing
// ---------------------------------------------------------------------------
function checkWsLevelSpacing(lines) {
    const cfg = getRuleConfig('ws-level-spacing');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection) {
            const stripped = code.trim();
            // isDataItemStart richiede una lettera nel nome: scarta le continuazioni
            // puramente numeriche (es. elenco VALUES di un livello 88 su piu' righe).
            if (!isDataItemStart(stripped.toUpperCase())) continue;
            const levelMatch = stripped.match(/^(\d{1,2})(\s+)(\S)/);
            if (levelMatch) {
                const spaces = levelMatch[2];
                if (spaces.length !== 1) {
                    diags.push(makeDiag(i, cfg.severity, 'ws-level-spacing',
                        msg('wsLevelSpacing', spaces.length)));
                }
            }
        }
    }
    return diags;
}

/**
 * Classifica un PERFORM dai token che seguono il verbo.
 * @param {string[]} tokens
 * @param {boolean} [complete] - false se lo statement puo' continuare sulla riga dopo
 * @returns {'inline'|'outline'|'pending'}
 */
function performKind(tokens, complete = true) {
    if (!tokens.length) return 'pending';
    if (['UNTIL', 'VARYING', 'WITH', 'TEST'].includes(tokens[0]) || STATEMENT_START_VERBS.has(tokens[0])) return 'inline';
    // "PERFORM 2" / "PERFORM WS-N" a fine riga: TIMES puo' arrivare sulla riga dopo
    if (tokens.length < 2 && !complete) return 'pending';
    // PERFORM n TIMES / PERFORM WS-N TIMES (inline); PERFORM PARA n TIMES e' out-of-line
    if (tokens[1] === 'TIMES') return 'inline';
    return 'outline';
}

// ---------------------------------------------------------------------------
// end-structure
// ---------------------------------------------------------------------------
// Strutture controllate da end-structure / end-structure-strict / orphan-scope-delimiter.
const END_SCOPE_TYPES = new Set(['IF', 'EVALUATE', 'PERFORM', 'SEARCH', 'CALL', 'UNSTRING']);

// Frasi condizionali che aprono un handler (accetta solo istruzioni imperative)
// e verbi a cui appartengono. CALL/UNSTRING sono tracciate a parte.
const HANDLER_PHRASE_OWNERS = {
    EXCEPTION: new Set(['ACCEPT', 'DISPLAY']),
    OVERFLOW: new Set(['STRING']),
    ERROR: new Set(['ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'COMPUTE']),
    KEY: new Set(['READ', 'WRITE', 'REWRITE', 'DELETE', 'START']),
    END: new Set(['READ', 'RETURN']),
    'END-OF-PAGE': new Set(['WRITE']),
};
const HANDLER_OWNER_VERBS = new Set(Object.values(HANDLER_PHRASE_OWNERS).flatMap(s => [...s]));

/**
 * Riconosce la parola chiave di una frase condizionale (ON EXCEPTION, ON OVERFLOW,
 * ON SIZE ERROR, INVALID KEY, AT END, AT END-OF-PAGE), anche preceduta da NOT.
 * @param {string} word
 * @param {string} prevWord
 * @returns {string|null}
 */
function conditionalPhraseOf(word, prevWord) {
    if (word === 'EXCEPTION' || word === 'OVERFLOW' || word === 'END-OF-PAGE') return word;
    if (word === 'EOP') return 'END-OF-PAGE';
    if (word === 'ERROR' && prevWord === 'SIZE') return 'ERROR';
    if (word === 'KEY' && prevWord === 'INVALID') return 'KEY';
    if (word === 'END' && prevWord === 'AT') return 'END';
    return null;
}

/**
 * Analisi degli scope in ordine lessicale (parola per parola, attraverso le righe).
 * Ogni struttura aperta viene chiusa da: END-x esplicito, punto, chiusura implicita
 * (END-x / ELSE / WHEN del contenitore, oppure istruzione successiva per una
 * CALL/UNSTRING senza clausola condizionale) o fine file.
 * Una CALL/UNSTRING e' "annidata" se al suo inizio e' aperto un contenitore vero:
 * IF, EVALUATE, SEARCH, PERFORM inline, handler di un'altra istruzione condizionale.
 * @param {string[]} lines
 * @returns {{events: Array<{item: any, how: 'period'|'implicit'|'eof', by: string, line: number, col: number, first: boolean}>,
 *            orphans: Array<{line: number, endKw: string, openKw: string}>}}
 */
function scanEndStructure(lines) {
    const events = [];
    const orphans = [];
    const ctx = new AnalysisContext();
    // {type, line, col, nested?, cond?, handler?, open?}; handler = verbo con frasi condizionali
    // (READ, WRITE, ADD...), mai segnalato: e' un contenitore solo dopo la sua frase (open)
    const stack = [];
    // Ultimo statement iniziato: proprietario delle frasi condizionali che seguono
    let last = null;
    let pendingPerform = null;
    let prevWord = '';
    // Ultime parole della frase: servono a trovare l'inizio di "NOT AT END", "ON SIZE ERROR"...
    let recent = [];

    const close = (from, how, by, line, col, first) => {
        for (let j = stack.length - 1; j >= from; j--) {
            if (!stack[j].handler) events.push({ item: stack[j], how, by, line, col, first });
        }
        stack.length = from;
    };
    const findOpen = types => {
        for (let j = stack.length - 1; j >= 0; j--) {
            if (types.includes(stack[j].type)) return j;
        }
        return -1;
    };

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;

        const offset = currentSourceFormat === 'free' ? 0 : 7;
        const text = maskLiterals(code.toUpperCase());
        const tokens = [];
        const re = /[^\s,;]+/g;
        let m;
        while ((m = re.exec(text)) !== null) tokens.push({ w: m[0], col: offset + m.index });
        if (!tokens.length) continue;
        const wordOf = t => t.w.replace(/\.+$/, '');

        // PERFORM non ancora classificabile: si completa con le parole della riga dopo
        if (pendingPerform) {
            const p = pendingPerform;
            pendingPerform = null;
            let ended = false;
            for (const t of tokens) {
                const ww = wordOf(t);
                if (ww) p.words.push(ww);
                if (ww.length < t.w.length) { ended = true; break; }
            }
            const kind = performKind(p.words, ended);
            if (kind === 'inline') stack.push({ type: 'PERFORM', line: p.line, col: p.col });
            else if (kind === 'pending') pendingPerform = p;
        }

        for (let k = 0; k < tokens.length; k++) {
            const tok = tokens[k];
            const w = wordOf(tok);
            const hasPeriod = w.length < tok.w.length;
            const first = k === 0;

            const phrase = w ? conditionalPhraseOf(w, prevWord) : null;
            if (phrase) {
                const item = last && last.item;
                if (item && stack.includes(item) && !item.handler &&
                    (phrase === 'OVERFLOW' || (phrase === 'EXCEPTION' && item.type === 'CALL'))) {
                    item.cond = true;
                } else if (item && stack.includes(item) && item.handler && !item.open &&
                    HANDLER_PHRASE_OWNERS[phrase].has(item.type)) {
                    item.open = true;
                } else {
                    // Frase alternativa (NOT AT END, NOT ON EXCEPTION...) dello statement che
                    // possiede l'handler: chiude tutto quello che era aperto nel ramo precedente
                    let j = stack.length - 1;
                    while (j >= 0 && !(stack[j].handler ? HANDLER_PHRASE_OWNERS[phrase].has(stack[j].type)
                        : stack[j].cond && (phrase === 'OVERFLOW' || (phrase === 'EXCEPTION' && stack[j].type === 'CALL')))) j--;
                    if (j >= 0 && j < stack.length - 1) {
                        let s = recent.length;
                        while (s > 0 && ['AT', 'ON', 'SIZE', 'INVALID'].includes(recent[s - 1].w)) s--;
                        if (s > 0 && recent[s - 1].w === 'NOT') s--;
                        const start = s < recent.length ? recent[s] : { line: i, col: tok.col, first };
                        const by = recent.slice(s).map(r => r.w).concat(w).join(' ');
                        close(j + 1, 'implicit', by, start.line, start.col, start.first);
                    }
                }
            } else if (w.startsWith('END-')) {
                const type = w.substring(4);
                const j = findOpen([type]);
                if (j >= 0) {
                    close(j + 1, 'implicit', w, i, tok.col, first);
                    stack.length = j;
                } else if (END_SCOPE_TYPES.has(type)) {
                    orphans.push({ line: i, endKw: w, openKw: type });
                }
            } else if (w === 'ELSE' || w === 'WHEN') {
                const j = findOpen(w === 'ELSE' ? ['IF'] : ['EVALUATE', 'SEARCH']);
                if (j >= 0) close(j + 1, 'implicit', w, i, tok.col, first);
                last = null;
            } else if (STATEMENT_START_VERBS.has(w) && !(w === 'PERFORM' && prevWord === 'EXIT')) {
                // CALL/UNSTRING senza clausola e verbi senza handler aperto finiscono dove inizia lo statement dopo
                while (stack.length) {
                    const top = stack[stack.length - 1];
                    const plain = top.handler ? !top.open
                        : (top.type === 'CALL' || top.type === 'UNSTRING') && !top.cond;
                    if (!plain) break;
                    close(stack.length - 1, 'implicit', w, i, tok.col, first);
                }
                let item = null;
                if (w === 'IF' || w === 'EVALUATE' || w === 'SEARCH') {
                    stack.push({ type: w, line: i, col: tok.col });
                } else if (w === 'CALL' || w === 'UNSTRING') {
                    // Restano sullo stack solo contenitori veri: lo stack non vuoto e' annidamento
                    item = { type: w, line: i, col: tok.col, nested: stack.length > 0, cond: false };
                    stack.push(item);
                } else if (HANDLER_OWNER_VERBS.has(w)) {
                    item = { type: w, line: i, col: tok.col, handler: true, open: false };
                    stack.push(item);
                } else if (w === 'PERFORM') {
                    const after = [];
                    let ended = hasPeriod;
                    if (!hasPeriod) {
                        for (let q = k + 1; q < tokens.length; q++) {
                            const ww = wordOf(tokens[q]);
                            if (ww) after.push(ww);
                            if (ww.length < tokens[q].w.length) { ended = true; break; }
                        }
                    }
                    const kind = performKind(after, ended);
                    if (kind === 'inline') stack.push({ type: 'PERFORM', line: i, col: tok.col });
                    else if (kind === 'pending') pendingPerform = { line: i, col: tok.col, words: after };
                }
                last = { verb: w, item };
            }

            prevWord = w;
            recent.push({ w, line: i, col: tok.col, first });
            if (recent.length > 4) recent.shift();
            if (hasPeriod) {
                // Il punto terminatore chiude tutti gli scope aperti (1.05 non e' un terminatore)
                close(0, 'period', '.', i, tok.col + w.length, false);
                last = null;
                pendingPerform = null;
                prevWord = '';
                recent = [];
            }
        }
    }
    close(0, 'eof', '', lines.length, 0, false);
    return { events, orphans };
}

function checkEndStructure(lines) {
    const cfg = getRuleConfig('end-structure');
    const orphanCfg = getRuleConfig('orphan-scope-delimiter');
    // CALL/UNSTRING senza END-x sono legali e comunissimi: segnalati solo su richiesta.
    // Eccezione: con ON EXCEPTION/OVERFLOW dentro un contenitore (IF, EVALUATE, SEARCH,
    // PERFORM inline, handler) senza END-x le istruzioni successive finiscono nella clausola.
    const strictCfg = getRuleConfig('end-structure-strict');
    if (!cfg.enabled && !orphanCfg.enabled && !strictCfg.enabled) return [];
    const ruleFor = item => ((item.type === 'CALL' || item.type === 'UNSTRING') && !(item.nested && item.cond))
        ? { cfg: strictCfg, id: 'end-structure-strict' }
        : { cfg, id: 'end-structure' };
    const diags = [];
    const { events, orphans } = scanEndStructure(lines);

    for (const e of events) {
        const r = ruleFor(e.item);
        if (!r.cfg.enabled) continue;
        const text = e.how === 'period' ? msg('endStructurePoint', e.item.type, e.item.line + 1)
            : e.how === 'eof' ? msg('endStructureUnclosed', e.item.type, e.item.line + 1)
            : msg('endStructureImplicit', e.item.type, e.item.line + 1, e.by);
        diags.push(makeDiag(e.item.line, r.cfg.severity, r.id, text, e.item.col, e.item.col + e.item.type.length));
    }
    if (orphanCfg.enabled) {
        for (const o of orphans) {
            diags.push(makeDiag(o.line, orphanCfg.severity, 'orphan-scope-delimiter',
                msg('orphanScope', o.endKw, o.openKw)));
        }
    }
    return diags;
}

/**
 * Per il Quick Fix di end-structure: dove si chiude (senza END-x) la struttura
 * `type` aperta alla riga `line` (e colonna `col`, se piu' strutture sulla stessa riga).
 * @param {string} text
 * @param {number} line
 * @param {string} type
 * @param {number} [col]
 * @returns {{how: string, line: number, col: number, first: boolean, openCol: number}|null}
 */
function findEndStructureClosing(text, line, type, col) {
    const savedFormat = currentSourceFormat;
    const savedIsCopybook = currentIsCopybook;
    const lines = text.split(/\r?\n/);
    currentSourceFormat = detectSourceFormat(lines);
    currentIsCopybook = detectCopybook(lines);
    try {
        const e = scanEndStructure(lines).events.find(ev => ev.item.line === line && ev.item.type === type &&
            (col === undefined || ev.item.col === col));
        return e ? { how: e.how, line: e.line, col: e.col, first: e.first, openCol: e.item.col } : null;
    } finally {
        currentSourceFormat = savedFormat;
        currentIsCopybook = savedIsCopybook;
    }
}

// ---------------------------------------------------------------------------
// string-delimited (STRING deve avere DELIMITED BY prima di INTO)
// ---------------------------------------------------------------------------
function checkStringDelimited(lines) {
    const cfg = getRuleConfig('string-delimited');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();

    let inString = false;
    let stringLine = -1;
    let stringStmt = '';

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        if (ctx.inExecBlock) continue;

        const upper = code.trim().toUpperCase();

        if (inString) {
            stringStmt += ' ' + stripLiterals(upper);
            if (/\bEND-STRING\b/.test(upper) || findTerminatorPeriod(stripLiterals(upper)) >= 0) {
                const delimPos = stringStmt.search(/\bDELIMITED\s+(?:BY\s+)?/);
                const intoPos = stringStmt.search(/\bINTO\b/);
                if (intoPos >= 0 && (delimPos < 0 || delimPos > intoPos)) {
                    diags.push(makeDiag(stringLine, cfg.severity, 'string-delimited',
                        msg('stringDelimited')));
                }
                inString = false;
                stringStmt = '';
            }
            continue;
        }

        // Detect STRING (escludi UNSTRING e END-STRING)
        const noEnd = upper.replace(/\bEND-STRING\b/g, ' ').replace(/\bUNSTRING\b/g, ' ').replace(/\bEND-UNSTRING\b/g, ' ');
        if (/\bSTRING\b/.test(noEnd)) {
            stringLine = i;
            stringStmt = stripLiterals(upper);
            if (/\bEND-STRING\b/.test(upper) || findTerminatorPeriod(stripLiterals(upper)) >= 0) {
                const delimPos = stringStmt.search(/\bDELIMITED\s+(?:BY\s+)?/);
                const intoPos = stringStmt.search(/\bINTO\b/);
                if (intoPos >= 0 && (delimPos < 0 || delimPos > intoPos)) {
                    diags.push(makeDiag(stringLine, cfg.severity, 'string-delimited',
                        msg('stringDelimited')));
                }
                inString = false;
                stringStmt = '';
            } else {
                inString = true;
            }
        }
    }

    return diags;
}

// ---------------------------------------------------------------------------
// paragraph-naming
// ---------------------------------------------------------------------------
function checkParagraphNaming(lines) {
    const cfg = getRuleConfig('paragraph-naming');
    if (!cfg.enabled) return [];
    const validPatterns = [/^[IEF]\d{4}-/, /^[VS]\d{4}-/, /^X\d{4}-/];
    const diags = [];
    const ctx = new AnalysisContext();
    const excludeKeywords = new Set([
        'PERFORM', 'MOVE', 'IF', 'EVALUATE', 'DISPLAY', 'OPEN', 'CLOSE',
        'READ', 'WRITE', 'REWRITE', 'START', 'DELETE', 'STOP', 'GOBACK',
        'EXIT', 'SET', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'COMPUTE',
        'ACCEPT', 'STRING', 'UNSTRING', 'COPY', 'CALL', 'CONTINUE',
        'WHEN', 'ELSE', 'NOT', 'THRU', 'THROUGH', 'PROCEDURE', 'DECLARATIVES',
        'INITIALIZE', 'INSPECT', 'INVOKE', 'MERGE', 'RELEASE', 'RETURN',
        'SEARCH', 'SORT', 'GO', 'CANCEL', 'GENERATE', 'INITIATE',
        'TERMINATE', 'UNLOCK', 'EXEC', 'END-EXEC', 'ENTER', 'ENTRY',
        'RECEIVE', 'SEND', 'SUPPRESS', 'USE', 'ALTER', 'ENABLE', 'DISABLE'
    ]);

    // Traccia se lo statement precedente e' stato chiuso da un punto.
    // Se non e' chiuso, le righe successive sono continuazioni, non paragrafi.
    let prevStmtClosed = true;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;

        const stripped = code.trim();
        if (!stripped) continue;

        // Se lo statement precedente non e' stato chiuso, siamo in continuazione
        if (!prevStmtClosed) {
            if (stripped.endsWith('.')) prevStmtClosed = true;
            continue;
        }

        // Un paragrafo deve iniziare in Area A (colonne 8-11).
        // code parte da colonna 8: le posizioni 0-3 corrispondono ad Area A.
        // Se il primo carattere non-spazio e' oltre posizione 3, siamo in Area B.
        const firstCharPos = code.search(/\S/);
        if (firstCharPos < 0 || firstCharPos > 3) {
            // Riga in Area B: non e' un paragrafo, ma traccia il punto
            if (stripped.endsWith('.')) prevStmtClosed = true;
            else prevStmtClosed = false;
            continue;
        }

        if (!stripped || stripped[0] < 'A' || stripped[0] > 'Z') {
            if (stripped.endsWith('.')) prevStmtClosed = true;
            else prevStmtClosed = false;
            continue;
        }

        // Candidato paragrafo: deve avere un punto e max 2 token
        // Es. "A010-START." oppure "A010-START SECTION."
        if (!stripped.includes('.')) {
            prevStmtClosed = false;
            continue;
        }

        const parts = stripped.split(/\s+/);
        if (parts.length > 2) {
            // Statement multi-token (es. INITIALIZE VAR1 VAR2.)
            prevStmtClosed = stripped.endsWith('.');
            continue;
        }

        const firstName = parts[0].replace(/\.$/, '');
        if (firstName !== firstName.toUpperCase()) {
            prevStmtClosed = stripped.endsWith('.');
            continue;
        }
        if (excludeKeywords.has(firstName) || COBOL_RESERVED.has(firstName)) {
            prevStmtClosed = stripped.endsWith('.');
            continue;
        }
        if (firstName.startsWith('END-') || firstName.startsWith('*>')) {
            prevStmtClosed = stripped.endsWith('.');
            continue;
        }

        // E' un paragrafo: il punto chiude la label
        prevStmtClosed = true;

        // Le SECTION non seguono la convenzione dei paragrafi
        if (parts.length === 2 && parts[1].replace(/\.$/, '').toUpperCase() === 'SECTION') continue;

        if (!validPatterns.some(p => p.test(firstName))) {
            diags.push(makeDiag(i, cfg.severity, 'paragraph-naming',
                msg('paragraphNaming', firstName),
                undefined, undefined, firstName));
        }
    }
    return diags;
}

// Riconosce l'inizio di una vera voce dati ("livello nome"). Un nome COBOL
// valido contiene sempre almeno una lettera: una riga che inizia con soli
// numeri (es. un elenco di VALUES di un 88 continuato su piu' righe, tipo
// "5 15 19 35 39 55") NON e' una nuova voce anche se "assomiglia" a
// "livello nome" (entrambi i token sono numerici).
// Nelle copybook il nome puo' contenere un tag da REPLACING (":TAG:-CAMPO", "(TAG)-CAMPO").
function isDataItemStart(code) {
    const m = code.match(/^\s*(\d{1,2})\s+((?:[A-Z0-9:]|\([A-Z0-9-]+\))(?:[\w:-]|\([A-Z0-9-]+\))*)/);
    if (!m) return null;
    if (!/[A-Z]/.test(m[2])) return null;
    return { level: parseInt(m[1], 10), name: m[2] };
}

// ---------------------------------------------------------------------------
// missing-period
// ---------------------------------------------------------------------------
function checkMissingPeriod(lines) {
    const cfg = getRuleConfig('missing-period');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) continue;

        const upper = code.trim().toUpperCase();
        if (upper.startsWith('COPY ')) continue;
        if (!isDataItemStart(upper)) continue;
        // Controlla se c'e' un punto nel codice (escludendo i literal)
        const withoutLit = stripLiterals(upper);
        if (findTerminatorPeriod(withoutLit) >= 0) continue;

        // Controlla riga successiva
        for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
            const nextRaw = lines[j];
            if (isSkippable(nextRaw)) continue;
            const nextCode = getCodeContent(nextRaw).trim().toUpperCase();
            if (!nextCode) continue;
            if (isDataItemStart(nextCode) ||
                nextCode.startsWith('FD ') || nextCode.startsWith('SD ') ||
                nextCode.startsWith('COPY ') ||
                nextCode.includes('SECTION.') || /\bDIVISION\b/.test(nextCode)) {
                diags.push(makeDiag(i, cfg.severity, 'missing-period',
                    msg('missingPeriod')));
            }
            break;
        }
    }

    // PROCEDURE DIVISION: l'ultima frase di un paragrafo/sezione deve terminare
    // con un punto prima dell'header del paragrafo/sezione successivo.
    const pctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        pctx.update(raw, code);
        if (!pctx.inProcedure || pctx.inExecBlock) continue;

        // Un header di paragrafo/sezione deve iniziare in Area A (nessun rientro)
        if (/^\s/.test(code)) continue;
        const upper = code.trim().toUpperCase();
        const isSection = /^[A-Z0-9][\w-]*\s+SECTION\s*\.?\s*$/.test(upper);
        const isParagraph = /^[A-Z0-9][\w-]*\.\s*$/.test(upper);
        if (!isSection && !isParagraph) continue;

        // Trova la precedente riga di codice non ignorabile
        let prevIdx = -1;
        for (let j = i - 1; j >= 0; j--) {
            if (isSkippable(lines[j])) continue;
            if (!getCodeContent(lines[j]).trim()) continue;
            prevIdx = j;
            break;
        }
        if (prevIdx < 0) continue;

        const prevUpper = getCodeContent(lines[prevIdx]).trim().toUpperCase();
        // La riga precedente e' gia' un header (division/section/paragrafo): ok
        if (/\bDIVISION\b/.test(prevUpper)) continue;
        // Direttive del compilatore non richiedono punto
        if (/^(EJECT|SKIP[123]?|TITLE)\b/.test(prevUpper)) continue;

        const prevWithoutLit = stripLiterals(prevUpper);
        if (prevWithoutLit.trimEnd().endsWith('.')) continue;

        diags.push(makeDiag(prevIdx, cfg.severity, 'missing-period',
            msg('missingPeriodStatement')));
    }

    // PROCEDURE DIVISION: un identificatore utente che inizia in Area A
    // (colonne 8-11) ma non e' un header valido di paragrafo/sezione, se la
    // frase precedente non e' terminata da un punto, viene interpretato dal
    // compilatore come un NUOVO paragrafo implicito (lo stesso errore Micro
    // Focus 1069-E "Identifier in area A assumed procedure name. Period
    // missing before it."), corrompendo il parsing di tutto il codice che
    // segue (spesso una lunga cascata di errori a valle).
    const actx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        actx.update(raw, code);
        if (!actx.inProcedure || actx.inExecBlock) continue;

        const firstCharPos = code.search(/\S/);
        if (firstCharPos < 0 || firstCharPos > 3) continue;

        const upper = code.trim().toUpperCase();
        const isSection = /^[A-Z0-9][\w-]*\s+SECTION\s*\.?\s*$/.test(upper);
        const isParagraph = /^[A-Z0-9][\w-]*\.\s*$/.test(upper);
        if (isSection || isParagraph) continue; // header legittimo, gia' gestito sopra

        const firstToken = upper.split(/\s+/)[0].replace(/\.$/, '');
        if (!/^[A-Z][A-Z0-9-]*$/.test(firstToken)) continue;
        if (COBOL_RESERVED.has(firstToken) || firstToken.startsWith('END-')) continue;

        // Trova la precedente riga di codice non ignorabile
        let prevIdx = -1;
        for (let j = i - 1; j >= 0; j--) {
            if (isSkippable(lines[j])) continue;
            if (!getCodeContent(lines[j]).trim()) continue;
            prevIdx = j;
            break;
        }
        if (prevIdx < 0) continue;

        const prevUpper = getCodeContent(lines[prevIdx]).trim().toUpperCase();
        if (/\bDIVISION\b/.test(prevUpper)) continue;
        if (/^(EJECT|SKIP[123]?|TITLE)\b/.test(prevUpper)) continue;

        const prevWithoutLit = stripLiterals(prevUpper);
        if (prevWithoutLit.trimEnd().endsWith('.')) continue;

        diags.push(makeDiag(i, cfg.severity, 'missing-period',
            msg('missingPeriodAreaAIdentifier', firstToken)));
    }

    return diags;
}

// ---------------------------------------------------------------------------
// consecutive-periods: due punti terminatori senza alcuna istruzione tra i
// due producono l'errore del compilatore "No COBOL statement between
// periods." (es. "END-IF..").
// ---------------------------------------------------------------------------
function checkConsecutivePeriods(lines) {
    const cfg = getRuleConfig('consecutive-periods');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;

        const withoutLit = stripLiterals(code);

        // Stesso rigo: due punti separati solo da spazi (es. "END-IF..").
        if (/\.[ \t]*\./.test(withoutLit)) {
            diags.push(makeDiag(i, cfg.severity, 'consecutive-periods',
                msg('consecutivePeriods')));
            continue;
        }

        // Righe diverse: la riga corrente inizia con un punto (nessuna
        // istruzione prima) e quella precedente era gia' terminata da un punto.
        if (withoutLit.trim().startsWith('.')) {
            let prevIdx = -1;
            for (let j = i - 1; j >= 0; j--) {
                if (isSkippable(lines[j])) continue;
                if (!getCodeContent(lines[j]).trim()) continue;
                prevIdx = j;
                break;
            }
            if (prevIdx >= 0) {
                const prevWithoutLit = stripLiterals(getCodeContent(lines[prevIdx])).trim();
                if (prevWithoutLit.endsWith('.')) {
                    diags.push(makeDiag(i, cfg.severity, 'consecutive-periods',
                        msg('consecutivePeriods')));
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// program-id-filename: il nome dopo PROGRAM-ID deve coincidere con il nome
// del file (senza estensione), come richiesto dal precompilatore/JCL.
// ---------------------------------------------------------------------------
/**
 * Estrae il nome dichiarato in PROGRAM-ID (prima occorrenza nel file).
 * @param {string[]} lines
 * @returns {{name: string, line: number} | null}
 */
function extractProgramIdName(lines) {
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw).trim();
        if (!code) continue;
        const headerMatch = code.match(/^PROGRAM-ID\.?(?![A-Za-z0-9_-])\s*(.*)$/i);
        if (!headerMatch) continue;

        let rest = headerMatch[1].trim();
        let nameLine = i;
        // Il nome puo' stare sulla riga successiva se PROGRAM-ID e' da solo.
        for (let j = i + 1; !rest && j < lines.length; j++) {
            if (isSkippable(lines[j])) continue;
            const nextCode = getCodeContent(lines[j]).trim();
            if (!nextCode) continue;
            rest = nextCode;
            nameLine = j;
        }
        if (!rest) return null;

        const nameMatch = rest.match(/^["']([^"']+)["']|^([A-Za-z0-9][A-Za-z0-9_-]*)/);
        if (!nameMatch) return null;
        return { name: nameMatch[1] || nameMatch[2], line: nameLine };
    }
    return null;
}

function checkProgramIdFilename(lines, fileBaseName) {
    const cfg = getRuleConfig('program-id-filename');
    if (!cfg.enabled || !fileBaseName) return [];
    const diags = [];

    const info = extractProgramIdName(lines);
    if (!info) return diags;

    if (info.name.toUpperCase() !== fileBaseName.toUpperCase()) {
        diags.push(makeDiag(info.line, cfg.severity, 'program-id-filename',
            msg('programIdFilenameMismatch', info.name, fileBaseName)));
    }
    return diags;
}

// ---------------------------------------------------------------------------
// pic-missing
// ---------------------------------------------------------------------------
function checkPicMissing(lines) {
    const cfg = getRuleConfig('pic-missing');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    const dataItems = []; // {line, level, name, hasPic, hasRedefines, hasRenames, hasIndex}

    let i = 0;
    while (i < lines.length) {
        const raw = lines[i];
        if (isSkippable(raw)) { i++; continue; }
        const code = getCodeContent(raw);
        if (!code.trim()) { i++; continue; }
        ctx.update(raw, code);
        if (!(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) { i++; continue; }

        const upper = code.trim().toUpperCase();
        if (upper.startsWith('COPY ')) { i++; continue; }
        const levelMatch = isDataItemStart(upper);
        if (!levelMatch) { i++; continue; }

        const level = levelMatch.level;
        const name = levelMatch.name.replace(/\.$/, '');
        const lineNum = i;

        // Accumula righe di continuazione fino al punto finale
        let fullStmt = code;
        let j = i + 1;
        if (!fullStmt.trimEnd().endsWith('.')) {
            while (j < lines.length) {
                if (isSkippable(lines[j])) { j++; continue; }
                const nextCode = getCodeContent(lines[j]);
                if (!nextCode.trim()) { j++; continue; }
                // Se la prossima riga inizia con un nuovo livello, non e' continuazione
                // (una riga di soli numeri, es. valori di un 88 su piu' righe, resta
                // continuazione: isDataItemStart la esclude perche' priva di lettere).
                const nextUpper = nextCode.trim().toUpperCase();
                if (isDataItemStart(nextUpper)) break;
                fullStmt += ' ' + nextCode.trim();
                j++;
                if (fullStmt.trimEnd().endsWith('.')) break;
            }
        }

        const fullUpper = fullStmt.toUpperCase();
        const hasPic = /(?<![A-Z0-9-])(PIC|PICTURE)\s/.test(fullUpper);
        const hasRedefines = /\bREDEFINES\b/.test(fullUpper);
        const hasRenames = /\bRENAMES\b/.test(fullUpper);
        const hasIndex = /\bINDEX\b/.test(fullUpper);
        // Tipi USAGE che non richiedono la clausola PIC.
        const hasNoPicUsage = /(?<![A-Z0-9-])(POINTER|PROCEDURE-POINTER|FUNCTION-POINTER|COMP-1|COMPUTATIONAL-1|COMP-2|COMPUTATIONAL-2|FLOAT-SHORT|FLOAT-LONG|BINARY-CHAR|BINARY-SHORT|BINARY-LONG|BINARY-DOUBLE|OBJECT\s+REFERENCE)(?![A-Z0-9-])/.test(fullUpper);
        // COBOL 2002: costante dichiarata con la parola chiave CONSTANT.
        const hasConstant = /\bCONSTANT\b/.test(fullUpper);

        dataItems.push({ line: lineNum, level, name, hasPic, hasRedefines, hasRenames, hasIndex, hasNoPicUsage, hasConstant });
        i = j > i + 1 ? j : i + 1;
    }

    // Raccogli linee seguite da COPY (gruppo definito nella copybook)
    const linesFollowedByCopy = new Set();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        const upper = code.trim().toUpperCase();
        if (upper.startsWith('COPY ')) {
            // Cerca indietro il data item precedente
            for (let j = i - 1; j >= 0; j--) {
                if (isSkippable(lines[j])) continue;
                const prevCode = getCodeContent(lines[j]).trim();
                if (prevCode) { linesFollowedByCopy.add(j); break; }
            }
        }
    }

    for (let idx = 0; idx < dataItems.length; idx++) {
        const item = dataItems[idx];
        if (item.name === 'FILLER') continue;
        // Livelli speciali che non ammettono mai la clausola PIC:
        //  66 = RENAMES, 78 = costante (VALUE), 88 = condition-name.
        if (item.level === 88 || item.level === 66 || item.level === 78) continue;
        if (item.hasRenames || item.hasIndex || item.hasPic || item.hasNoPicUsage) continue;
        // COBOL 2002: '01 NOME CONSTANT AS ...' e' una costante, niente PIC.
        if (item.hasConstant) continue;

        // Se seguito da COPY, e' un gruppo la cui struttura e' nella copybook
        if (linesFollowedByCopy.has(item.line)) continue;

        // Verifica se e' un gruppo. Gli 88 del gruppo possono precedere i sottocampi.
        let next = idx + 1;
        while (next < dataItems.length && dataItems[next].level === 88) next++;
        if (next < dataItems.length && dataItems[next].level > item.level && dataItems[next].level < 50) continue;
        if (item.hasRedefines && idx + 1 < dataItems.length && dataItems[idx + 1].level > item.level) continue;

        diags.push(makeDiag(item.line, cfg.severity, 'pic-missing',
            msg('picMissing', item.name, String(item.level).padStart(2, '0'))));
    }
    return diags;
}

// ---------------------------------------------------------------------------
// mismatched-copy
// ---------------------------------------------------------------------------
function checkMismatchedCopy(lines, workspaceRoot) {
    const cfg = getRuleConfig('mismatched-copy');
    if (!cfg.enabled || !workspaceRoot) return [];
    const diags = [];

    const config = vscode.workspace.getConfiguration('cobolLens');
    const folders = config.get('copyFolders', ['Copy', 'Copy_DR', 'Copy_Prod']);
    const ignoredCopybooks = new Set(
        config.get('ignoredCopybooks', ['DFHBMSCA', 'DFHAID'])
            .map(name => String(name).trim().toUpperCase())
            .filter(Boolean)
    );

    // Costruisci set di copybook esistenti
    const existingCopies = new Set();
    for (const folderPath of resolveSearchFolders(folders, workspaceRoot)) {
        if (fs.existsSync(folderPath)) {
            try {
                for (const f of fs.readdirSync(folderPath)) {
                    existingCopies.add(f.toUpperCase());
                }
            } catch (e) { /* ignore */ }
        }
    }

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw).toUpperCase();
        const copyMatch = matchCopyDirective(code);
        if (copyMatch) {
            const copyName = copyMatch.name;
            if (ignoredCopybooks.has(copyName)) continue;
            if (!existingCopies.has(copyName)) {
                // Verifica anche con le estensioni configurate
                const resolved = resolveCopybookPath(copyName, workspaceRoot);
                if (!resolved) {
                    diags.push(makeDiag(i, cfg.severity, 'mismatched-copy',
                        msg('mismatchedCopy', copyName)));
                }
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// section-order
// ---------------------------------------------------------------------------
function checkSectionOrder(lines) {
    const cfg = getRuleConfig('section-order');
    if (!cfg.enabled) return [];
    const expectedOrder = [
        'IDENTIFICATION DIVISION', 'ENVIRONMENT DIVISION',
        'DATA DIVISION', 'PROCEDURE DIVISION'
    ];
    const found = [];
    const diags = [];

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        // "ID DIVISION." e' un alias valido di "IDENTIFICATION DIVISION.".
        const code = getCodeContent(raw).trim().toUpperCase()
            .replace(/\bID\s+DIVISION\b/, 'IDENTIFICATION DIVISION');
        // Fine di un programma (file multi-programma / programmi annidati):
        // la IDENTIFICATION DIVISION del programma successivo e' legittima,
        // non "fuori ordine" rispetto alla PROCEDURE DIVISION precedente.
        if (/\bEND\s+PROGRAM\b/.test(code)) { found.length = 0; continue; }
        for (const div of expectedOrder) {
            if (code.includes(div)) {
                found.push({ line: i, div });
                break;
            }
        }
    }

    for (let idx = 1; idx < found.length; idx++) {
        const currIdx = expectedOrder.indexOf(found[idx].div);
        const prevIdx = expectedOrder.indexOf(found[idx - 1].div);
        if (currIdx >= 0 && prevIdx >= 0 && currIdx <= prevIdx) {
            diags.push(makeDiag(found[idx].line, cfg.severity, 'section-order',
                msg('sectionOrder', found[idx].div, found[idx - 1].div)));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// perform-thru-order
// ---------------------------------------------------------------------------
function checkPerformThruOrder(lines) {
    const cfg = getRuleConfig('perform-thru-order');
    if (!cfg.enabled) return [];
    const diags = [];

    // Raccogli posizioni paragrafi
    const paraPositions = {};
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        if (startsInAreaA(lines, i, code)) {
            const upper = code.trim().toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER');
            const paraMatch = upper.match(/^([A-Z0-9][\w-]*)\.(?=\s|$)/);
            if (paraMatch && !COBOL_RESERVED_EXTENDED.has(paraMatch[1])) paraPositions[paraMatch[1]] = i;
        }
    }
    for (const [s, line] of collectSections(lines).sections) {
        if (!(s in paraPositions)) paraPositions[s] = line;
    }

    for (const p of collectPerformStatements(lines)) {
        if (!p.thru || !(p.target in paraPositions) || !(p.thru in paraPositions)) continue;
        if (paraPositions[p.thru] <= paraPositions[p.target]) {
            diags.push(makeDiag(p.line, cfg.severity, 'perform-thru-order',
                msg('performThruOrder', p.target, p.thru)));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// empty-paragraph
// ---------------------------------------------------------------------------
function checkEmptyParagraph(lines) {
    const cfg = getRuleConfig('empty-paragraph');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    const paragraphs = []; // {name, startLine}
    const thruTargets = new Set(); // target di PERFORM ... THRU/THROUGH <nome>

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        const upper = code.trim().toUpperCase();
        // Raccoglie i bersagli delle THRU/THROUGH: un paragrafo usato come
        // terminatore di un range PERFORM ... THRU <nome> contiene
        // legittimamente solo EXIT/CONTINUE e non va segnalato come vuoto.
        const thruRe = /\b(?:THRU|THROUGH)\s+([A-Z0-9][\w-]*)/g;
        let tm;
        while ((tm = thruRe.exec(upper)) !== null) {
            thruTargets.add(tm[1]);
        }
        // Un paragrafo deve iniziare in Area A (primo carattere non-spazio del code)
        if (startsInAreaA(lines, i, code)) {
            const paraMatch = upper.match(/^([A-Z0-9][\w-]*)\.\s*$/);
            if (paraMatch) paragraphs.push({ name: paraMatch[1], startLine: i });
        }
    }

    const goToTargets = new Set(collectGoToTargets(lines).map(t => t.target));

    for (let idx = 0; idx < paragraphs.length; idx++) {
        const { name, startLine } = paragraphs[idx];
        // Paragrafi di sola uscita: convenzioni comuni di nome
        // (suffissi -EX, -EXIT, -FINE, -END, -X o prefisso EX-) che
        // contengono solo EXIT/CONTINUE sono intenzionali.
        if (/-(EX|EXIT|FINE|END|X)$/.test(name) || /^EX-/.test(name)) continue;
        // Bersaglio di una PERFORM ... THRU: e' il terminatore di un range,
        // quindi un paragrafo di solo EXIT/CONTINUE e' corretto.
        if (thruTargets.has(name)) continue;
        // Bersaglio di un GO TO: stesso discorso, e' un punto di atterraggio
        // deliberatamente vuoto (pattern comune per le uscite via GO TO).
        if (goToTargets.has(name)) continue;
        const endLine = idx + 1 < paragraphs.length ? paragraphs[idx + 1].startLine : lines.length;

        let hasCode = false;
        for (let j = startLine + 1; j < endLine; j++) {
            const raw = lines[j];
            if (isSkippable(raw)) continue;
            const code = getCodeContent(raw).trim().toUpperCase();
            if (!code) continue;
            if (code === 'EXIT.' || code === 'CONTINUE.') continue;
            hasCode = true;
            break;
        }
        if (!hasCode) {
            diags.push(makeDiag(startLine, cfg.severity, 'empty-paragraph',
                msg('emptyParagraph', name),
                undefined, undefined, name));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// consecutive-perform-spacing
// ---------------------------------------------------------------------------
function checkConsecutivePerformSpacing(lines) {
    const cfg = getRuleConfig('consecutive-perform-spacing');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    let lastPerformEnd = null;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isBlank(raw)) { lastPerformEnd = null; continue; }
        if (isComment(raw) || isSetDirective(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) { lastPerformEnd = null; continue; }
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;

        const upper = code.trim().toUpperCase();
        if (startsInAreaA(lines, i, code) && /^[A-Z0-9][\w-]*\.\s*$/.test(upper)) {
            lastPerformEnd = null;
            continue;
        }

        if (/^\s*PERFORM\s+[A-Z0-9][\w-]*/i.test(upper)) {
            if (lastPerformEnd !== null) {
                diags.push(makeDiag(i, cfg.severity, 'consecutive-perform-spacing',
                    msg('consecutivePerform')));
            }
            lastPerformEnd = i;
            continue;
        }

        if (lastPerformEnd !== null && /^\s*THRU\b/.test(upper)) {
            lastPerformEnd = i;
            continue;
        }

        lastPerformEnd = null;
    }
    return diags;
}

// ---------------------------------------------------------------------------
// missing-file-status
// ---------------------------------------------------------------------------
function checkMissingFileStatus(lines) {
    const cfg = getRuleConfig('missing-file-status');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    let selectName = null;
    let selectLine = 0;
    let hasStatus = false;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inFileControl) continue;

        const upper = code.trim().toUpperCase();
        const selMatch = upper.match(/^\s*SELECT\s+([A-Z0-9][\w-]*)/);
        if (selMatch) {
            if (selectName && !hasStatus) {
                diags.push(makeDiag(selectLine, cfg.severity, 'missing-file-status',
                    msg('missingFileStatus', selectName)));
            }
            selectName = selMatch[1];
            selectLine = i;
            hasStatus = /\bSTATUS\b/.test(upper);
        } else if (selectName) {
            if (/\bSTATUS\b/.test(upper)) hasStatus = true;
        }
    }
    if (selectName && !hasStatus) {
        diags.push(makeDiag(selectLine, cfg.severity, 'missing-file-status',
            msg('missingFileStatus', selectName)));
    }
    return diags;
}

// ---------------------------------------------------------------------------
// missing-stop-run
// ---------------------------------------------------------------------------
function checkMissingStopRun(lines) {
    const cfg = getRuleConfig('missing-stop-run');
    if (!cfg.enabled) return [];
    const diags = [];
    let hasStop = false;
    let lastProcLine = 0;
    const ctx = new AnalysisContext();

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (ctx.inProcedure) {
            lastProcLine = i;
            const upper = code.trim().toUpperCase();
            if (/\bSTOP\s+RUN\b/.test(upper) || /\bGOBACK\b/.test(upper) ||
                /\bEXIT\s+PROGRAM\b/.test(upper) ||
                /\bEXEC\s+CICS\s+RETURN\b/.test(upper)) hasStop = true;
        }
    }
    if (lastProcLine > 0 && !hasStop) {
        diags.push(makeDiag(lastProcLine, cfg.severity, 'missing-stop-run',
            msg('missingStopRun')));
    }
    return diags;
}

// ---------------------------------------------------------------------------
// and-or-if (IF spurio dopo AND/OR in condizione composta)
// ---------------------------------------------------------------------------
function checkAndOrIf(lines) {
    const cfg = getRuleConfig('and-or-if');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    let prevEndsWithConnector = false; // la riga precedente finiva con AND/OR

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) { prevEndsWithConnector = false; continue; }
        if (ctx.inExecBlock) { prevEndsWithConnector = false; continue; }

        // Letterali sostituiti da un segnaposto: rimuoverli farebbe sembrare
        // che "OR '04'" termini con OR.
        const upper = stripLiterals(code.replace(/'[^']*'|"[^"]*"/g, ' L '))
            .trim().toUpperCase();

        // Stessa riga: AND IF / OR IF
        if (/\b(AND|OR)\s+IF\b/.test(upper)) {
            diags.push(makeDiag(i, cfg.severity, 'and-or-if',
                msg('andOrIf')));
        }
        // Riga precedente finiva con AND/OR e questa inizia con IF
        else if (prevEndsWithConnector && /^\s*IF\b/.test(upper)) {
            diags.push(makeDiag(i, cfg.severity, 'and-or-if',
                msg('andOrIf')));
        }

        // Aggiorna flag per riga successiva
        prevEndsWithConnector = /\b(AND|OR)\s*$/.test(upper);
    }
    return diags;
}

// ---------------------------------------------------------------------------
// Symbol collection helpers (per undefined/unused variable e paragraph)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helpers per redefines-size
// ---------------------------------------------------------------------------

/**
 * Calcola la dimensione in byte di una clausola PIC.
 * Delega al motore di cobol-layout (lo stesso usato da Show Record Layout)
 * per avere un unico punto di verita' su tutti gli USAGE.
 * @param {string} pic
 * @param {string} usage
 * @param {boolean} [signSeparate]
 * @returns {number}
 */
function computePicSize(pic, usage, signSeparate) {
    if (!pic) return 0;
    return elementarySize({ pic, usage: (usage || 'DISPLAY').toUpperCase(), signSeparate: !!signSeparate });
}

/**
 * Parsa le definizioni di variabili nella DATA DIVISION.
 * @param {string[]} lines
 * @returns {Array<{level:number, name:string, pic:string|null, usage:string, occurs:number, redefines:string|null, dependingOn?:string|null, signSeparate:boolean, lineNum:number}>}
 */
function parseDataItems(lines) {
    const items = [];
    const ctx = new AnalysisContext();
    let i = 0;
    while (i < lines.length) {
        const raw = lines[i];
        if (isSkippable(raw)) { i++; continue; }
        const code = getCodeContent(raw);
        if (!code.trim()) { i++; continue; }
        ctx.update(raw, code);
        if (!(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) { i++; continue; }

        const upperCode = code.trim().toUpperCase();
        const levelMatch = isDataItemStart(upperCode);
        if (!levelMatch) { i++; continue; }

        const level = levelMatch.level;
        const name = levelMatch.name.replace(/\.$/, '').toUpperCase();
        const lineNum = i;

        // Accumula righe di continuazione fino al punto finale
        let fullStmt = code;
        let j = i + 1;
        if (!fullStmt.trimEnd().endsWith('.')) {
            while (j < lines.length) {
                if (isSkippable(lines[j])) { j++; continue; }
                const nextCode = getCodeContent(lines[j]);
                if (!nextCode.trim()) { j++; continue; }
                fullStmt += ' ' + nextCode.trim();
                j++;
                if (fullStmt.trimEnd().endsWith('.')) break;
            }
        }
        i = j;

        const upper = fullStmt.toUpperCase();

        // PIC: la virgola puo' essere un carattere di inserimento (es. 99,99),
        // quindi si prende il token intero e si tolgono solo i separatori finali.
        const picMatch = upper.match(/\bPIC(?:TURE)?\s+(?:IS\s+)?(\S+)/);
        const pic = picMatch ? (picMatch[1].replace(/[.,;]$/, '') || null) : null;

        // USAGE normalizzato dal motore di layout (ignora i match dentro nomi come WS-COMP-AREA).
        const usage = detectUsage(upper);

        // OCCURS (escludi match in nomi variabile come W-N-OCCURS)
        const occursMatch = upper.match(/(?:^|\s)OCCURS\s+(\d+)/);
        const occurs = occursMatch ? parseInt(occursMatch[1], 10) : 1;

        // REDEFINES (escludi match in nomi variabile come WS-REDEFINES-X)
        const redefMatch = upper.match(/(?:^|\s)REDEFINES\s+([A-Z][A-Z0-9-]*)/);
        const redefines = redefMatch ? redefMatch[1] : null;

        // OCCURS ... DEPENDING ON obj (tabella a lunghezza variabile)
        const odoMatch = upper.match(/\bOCCURS\b[^.]*?\bDEPENDING\s+(?:ON\s+)?([A-Z][A-Z0-9-]*)/);
        const dependingOn = odoMatch ? odoMatch[1] : null;

        items.push({ level, name, pic, usage, occurs, redefines, dependingOn, signSeparate: hasSignSeparate(upper), lineNum });
    }
    inheritGroupUsage(items);
    return items;
}

/**
 * Restituisce la dimensione in byte di un item elementare con USAGE a
 * dimensione fissa che non richiede la clausola PIC (POINTER, INDEX,
 * COMP-1, COMP-2, BINARY-CHAR/SHORT/LONG/DOUBLE).
 * Restituisce 0 se l'usage non e' di questo tipo.
 * @param {string} usage
 * @returns {number}
 */
function noPicUsageSize(usage) {
    const u = (usage || '').toUpperCase();
    return hasImplicitSize(u) ? elementarySize({ usage: u, pic: null }) : 0;
}

/**
 * Calcola la dimensione in byte di un item (elementare o gruppo).
 * @param {Array} items
 * @param {number} idx
 * @returns {number}
 */
function computeItemSize(items, idx) {
    const item = items[idx];
    if (item.pic) {
        return computePicSize(item.pic, item.usage, item.signSeparate) * item.occurs;
    }
    // Item elementari con USAGE a dimensione fissa che non richiedono PIC
    // (un gruppo con USAGE POINTER ecc. resta un gruppo: lo USAGE passa ai figli).
    const fixedUsageSize = isElementaryEntry(items, idx) ? noPicUsageSize(item.usage) : 0;
    if (fixedUsageSize > 0) {
        return fixedUsageSize * item.occurs;
    }
    // Gruppo: somma i figli diretti (ricorsivamente) per gestire OCCURS annidati,
    // saltando quelli con REDEFINES perche' sovrappongono spazio gia' contato.
    let size = 0;
    const groupLevel = item.level;
    let k = idx + 1;
    while (k < items.length) {
        if (items[k].level <= groupLevel) break;
        // Livelli 77 e 66 non sono mai subordinati a un gruppo
        if (items[k].level === 77 || items[k].level === 66) break;
        // Item con REDEFINES: non contribuisce alla dimensione, salta il suo sotto-albero
        if (items[k].redefines) {
            const redefLevel = items[k].level;
            k++;
            while (k < items.length && items[k].level > redefLevel) k++;
            continue;
        }
        if (items[k].pic) {
            size += computePicSize(items[k].pic, items[k].usage, items[k].signSeparate) * items[k].occurs;
            k++;
        } else if (isElementaryEntry(items, k) && noPicUsageSize(items[k].usage) > 0) {
            // Item elementare con USAGE a dimensione fissa (POINTER, INDEX, COMP-1/2).
            size += noPicUsageSize(items[k].usage) * items[k].occurs;
            k++;
        } else {
            // Sotto-gruppo: calcola ricorsivamente (tiene conto di OCCURS annidati)
            size += computeItemSize(items, k);
            const subLevel = items[k].level;
            k++;
            while (k < items.length && items[k].level > subLevel) k++;
        }
    }
    return size * item.occurs;
}

// ---------------------------------------------------------------------------
// redefines-size
// ---------------------------------------------------------------------------
function checkRedefinesSize(lines) {
    const cfg = getRuleConfig('redefines-size');
    if (!cfg.enabled) return [];
    const diags = [];

    const items = parseDataItems(lines);

    for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        if (!item.redefines) continue;

        // Trova il nome originale (cerca a ritroso: l'originale precede sempre il REDEFINES)
        let origIdx = -1;
        for (let k = idx - 1; k >= 0; k--) {
            if (items[k].name === item.redefines) { origIdx = k; break; }
        }
        if (origIdx < 0) continue;

        const origSize = computeItemSize(items, origIdx);
        const redefSize = computeItemSize(items, idx);

        // Il compilatore MF/Rocket rifiuta qualsiasi differenza, anche una REDEFINES piu' piccola.
        if (origSize > 0 && redefSize > 0 && origSize !== redefSize) {
            diags.push(makeDiag(item.lineNum, cfg.severity, 'redefines-size',
                msg('redefinesSize', item.redefines, origSize, redefSize),
                undefined, undefined, item.name));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// odo-not-last: una tabella OCCURS DEPENDING ON deve essere l'ultimo elemento
// del suo record. In memoria un item a lunghezza variabile non puo' essere
// seguito da altri campi con storage nello stesso record 01/77 (solo i suoi
// subordinati sono ammessi). Standard ISO/Micro Focus.
// ---------------------------------------------------------------------------
function checkOdoNotLast(lines) {
    const cfg = getRuleConfig('odo-not-last');
    if (!cfg.enabled) return [];
    const diags = [];

    const items = parseDataItems(lines);

    for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        if (!item.dependingOn) continue;

        const odoLevel = item.level;
        // Scorri gli item successivi finche' restano nello stesso record radice.
        for (let k = idx + 1; k < items.length; k++) {
            const nxt = items[k];
            // Un nuovo 01/77 chiude il record: la tabella era di fatto l'ultima.
            if (nxt.level === 1 || nxt.level === 77) break;
            // I subordinati della tabella (livello maggiore) sono ammessi.
            if (nxt.level > odoLevel) continue;
            // 88 (condition-name) e 66 (RENAMES) non occupano storage.
            if (nxt.level === 88 || nxt.level === 66) continue;
            // Un item con REDEFINES condivide lo spazio, non lo segue: ammesso.
            if (nxt.redefines) continue;
            // Item pari/superiore con storage dopo la tabella ODO: violazione.
            diags.push(makeDiag(item.lineNum, cfg.severity, 'odo-not-last',
                msg('odoNotLast', item.name, nxt.name),
                undefined, undefined, item.name));
            break;
        }
    }
    return diags;
}

/** Parole riservate COBOL estese */
const COBOL_RESERVED_EXTENDED = new Set([
    'ACCEPT', 'ACCESS', 'ADD', 'ADVANCING', 'AFTER', 'ALL', 'ALPHABET',
    'ALPHABETIC', 'ALPHABETIC-LOWER', 'ALPHABETIC-UPPER', 'ALPHANUMERIC',
    'ALSO', 'ALTER', 'ALTERNATE', 'AND', 'ANY', 'ARE', 'AREA', 'AREAS',
    'ASCENDING', 'ASSIGN', 'AT', 'AUTHOR',
    'BEFORE', 'BINARY', 'BINARY-CHAR', 'BINARY-DOUBLE', 'BINARY-LONG', 'BINARY-SHORT',
    'BLANK', 'BLOCK', 'BOTTOM', 'BY',
    'CALL', 'CANCEL', 'CHANGED', 'CHARACTER', 'CHARACTERS', 'CLASS', 'CLOSE',
    'COBOL', 'CODE', 'COLLATING', 'COMMA', 'COMMIT', 'COMMON',
    'COMP', 'COMP-1', 'COMP-2', 'COMP-3', 'COMP-4', 'COMP-5', 'COMP-6', 'COMP-X',
    'COMPUTATIONAL', 'COMPUTATIONAL-1', 'COMPUTATIONAL-2', 'COMPUTATIONAL-3',
    'COMPUTATIONAL-4', 'COMPUTATIONAL-5', 'COMPUTATIONAL-6', 'COMPUTATIONAL-X',
    'COMPUTE', 'CONFIGURATION', 'CONTAINS', 'CONTENT', 'CONTINUE',
    'CONTROL', 'CONVERTING', 'COPY', 'CORR', 'CORRESPONDING', 'COUNT',
    'CURRENCY',
    'DATA', 'DATASET', 'DATE', 'DATE-COMPILED', 'DATE-WRITTEN', 'DAY', 'DAY-OF-WEEK',
    'DEBUGGING', 'DECIMAL-POINT', 'DECLARATIVES',
    'DELETE', 'DELIMITED', 'DELIMITER', 'DEPENDING', 'DESCENDING',
    'DISPLAY', 'DIVIDE', 'DIVISION', 'DOWN',
    'DUPLICATES', 'DYNAMIC',
    'EJECT', 'ELSE', 'END', 'END-ACCEPT', 'END-ADD', 'END-CALL', 'END-COMPUTE', 'END-DELETE',
    'END-DISPLAY', 'END-DIVIDE', 'END-EVALUATE', 'END-IF', 'END-INVOKE',
    'END-MULTIPLY', 'END-OF-PAGE', 'END-PERFORM', 'END-READ',
    'END-RECEIVE', 'END-RETURN', 'END-REWRITE', 'END-SEARCH',
    'END-START', 'END-STRING', 'END-SUBTRACT', 'END-UNSTRING', 'END-WRITE',
    'ENTER', 'ENTRY', 'ENVIRONMENT', 'EQUAL', 'EQUALS', 'ERROR',
    'EVALUATE', 'EVERY', 'EXAMINE', 'EXCEPTION', 'EXHIBIT', 'EXIT', 'EXTEND', 'EXTERNAL',
    'FALSE', 'FD', 'FILE', 'FILE-CONTROL', 'FILLER', 'FINAL', 'FIRST',
    'FLOAT-LONG', 'FLOAT-SHORT',
    'FOOTING', 'FOR', 'FROM', 'FUNCTION',
    'GENERATE', 'GIVING', 'GLOBAL', 'GO', 'GOBACK', 'GREATER', 'GROUP',
    'HEADING', 'HIGH-VALUE', 'HIGH-VALUES',
    'ID', 'IDENTIFICATION', 'IF', 'IN', 'INDEX', 'INDEXED', 'INDICATE',
    'INITIAL', 'INITIALIZE', 'INITIATE', 'INPUT', 'INPUT-OUTPUT',
    'INSPECT', 'INTO', 'INVALID', 'INVOKE', 'IS',
    'JUST', 'JUSTIFIED',
    'KEY',
    'LABEL', 'LAST', 'LEADING', 'LEFT', 'LENGTH', 'LESS', 'LIMIT',
    'LIMITS', 'LINE', 'LINE-COUNTER', 'LINES', 'LINKAGE',
    'LOCK', 'LOW-VALUE', 'LOW-VALUES',
    'MEMORY', 'MERGE', 'MODE',
    'MOVE', 'MULTIPLE', 'MULTIPLY',
    'NAMED', 'NATIVE', 'NEGATIVE', 'NEXT', 'NO', 'NOT', 'NULL', 'NULLS', 'NUMBER',
    'NUMERIC', 'NUMERIC-EDITED',
    'OBJECT', 'OBJECT-COMPUTER', 'OCCURS', 'OF', 'OFF', 'OMITTED', 'ON',
    'OPEN', 'OPTIONAL', 'OR', 'ORDER', 'ORGANIZATION', 'OTHER', 'OUTPUT',
    'OVERFLOW',
    'PACKED-DECIMAL', 'PADDING', 'PAGE', 'PAGE-COUNTER', 'PERFORM',
    'PIC', 'PICTURE', 'PLUS', 'POINTER', 'POSITION', 'POSITIONING', 'POSITIVE',
    'PREVIOUS',
    'PROCEDURE', 'PROCEDURES', 'PROCEED', 'PROGRAM', 'PROGRAM-ID',
    'QUOTE', 'QUOTES',
    'RANDOM', 'RD', 'READ', 'READY', 'RECEIVE', 'RECORD', 'RECORDS',
    'REDEFINES', 'REEL', 'REFERENCE', 'RELATIVE',
    'RELEASE', 'REMAINDER', 'RENAMES', 'REPLACE',
    'REPLACING', 'REPORT', 'REPORTS', 'REPOSITORY',
    'RESERVE', 'RESET', 'RETURN', 'RETURN-CODE',
    'RETURNING', 'REVERSED', 'REWRITE', 'RIGHT', 'ROLLBACK',
    'ROUNDED', 'RUN',
    'SAME', 'SD', 'SEARCH', 'SECTION', 'SECURITY', 'SEGMENT',
    'SELECT', 'SELF', 'SEND', 'SENTENCE', 'SEPARATE',
    'SEQUENCE', 'SEQUENTIAL', 'SET', 'SIGN',
    'SIZE', 'SKIP1', 'SKIP2', 'SKIP3', 'SORT', 'SORT-RETURN', 'SOURCE', 'SOURCE-COMPUTER',
    'SPACE', 'SPACES', 'SPECIAL-NAMES', 'STANDARD',
    'START', 'STATUS', 'STOP', 'STRING',
    'SUBTRACT', 'SUM', 'SUPER', 'SUPPRESS', 'SYNC', 'SYNCHRONIZED',
    'TABLE', 'TALLY', 'TALLYING', 'TAPE', 'TERMINAL', 'TERMINATE',
    'TEST', 'THAN', 'THEN', 'THROUGH', 'THRU', 'TIME', 'TIMES', 'TRACE',
    'TITLE', 'TO', 'TOP', 'TRAILING', 'TRUE', 'TYPE',
    'UNIT', 'UNLOCK', 'UNSTRING', 'UNTIL', 'UP', 'UPON',
    'USAGE', 'USE', 'USING',
    'VALUE', 'VALUES', 'VARYING',
    'WHEN', 'WITH', 'WORDS', 'WORKING-STORAGE', 'WRITE',
    'ZERO', 'ZEROES', 'ZEROS',
    // Nomi di sistema della SPECIAL-NAMES (canali di stampa, periferiche):
    // non sono data item, si usano per definire i nomi mnemonici.
    'C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09', 'C10',
    'C11', 'C12', 'S01', 'S02', 'S03', 'S04', 'S05', 'CSP', 'TOP-OF-PAGE',
    'CONSOLE', 'SYSIN', 'SYSIPT', 'SYSOUT', 'SYSLIST', 'SYSLST', 'SYSPUNCH',
    'SYSPCH', 'SYSERR', 'ARGUMENT-NUMBER', 'ARGUMENT-VALUE',
    'ENVIRONMENT-NAME', 'ENVIRONMENT-VALUE',
    // EXEC CICS / EXEC SQL keywords
    'EXEC', 'END-EXEC', 'CICS', 'SQL',
    'ABEND', 'ABCODE', 'ASKTIME', 'ASSIGN', 'CANCEL',
    'COMMAREA', 'CHANNEL', 'CONTAINER', 'CONVID',
    'DELETEQ', 'DEQUEUE', 'DFHCOMMAREA', 'DFHRESP', 'DFHVALUE',
    'EIBAID', 'EIBATT', 'EIBCALEN', 'EIBCOMPL', 'EIBCONF', 'EIBCPOSN',
    'EIBDATE', 'EIBDS', 'EIBEOC', 'EIBERR', 'EIBERRCD', 'EIBFMH', 'EIBFN',
    'EIBFREE', 'EIBNODAT', 'EIBRCODE', 'EIBRECV', 'EIBRESP', 'EIBRESP2',
    'EIBRLDBK', 'EIBRSRCE', 'EIBSIG', 'EIBSYNC', 'EIBSYNRB', 'EIBTASKN',
    'EIBTIME', 'EIBTRMID', 'EIBTRNID', 'ENDBR', 'ENQUEUE',
    'FORMATTIME', 'FREEMAIN', 'GETMAIN', 'HANDLE',
    'IGNORE', 'INVOKINGPROG', 'ISSUE',
    'JOURNAL', 'KEYLENGTH', 'LINK', 'LOAD',
    'MAPSET', 'NOHANDLE', 'NOQUEUE',
    'PROGRAM', 'PUSH', 'POP',
    'QUEUE', 'READQ', 'READNEXT', 'READPREV', 'RELEASE', 'RESETBR',
    'RESP', 'RESP2', 'RETRIEVE', 'RIDFLD', 'ROLLBACK',
    'SEND', 'STARTBR', 'SUSPEND', 'SYNCPOINT',
    'TRANSID', 'TS', 'TD',
    'WAIT', 'WRITEQ', 'XCTL',
    // COBOL open modes e Micro Focus special registers
    'I-O', 'TIME-OF-DAY', 'WHEN-COMPILED', 'LINAGE-COUNTER', 'CURRENT-DATE',
    // JSON / XML (IBM Enterprise COBOL, dialetto entcobol su Rocket/Micro Focus)
    'JSON', 'XML', 'END-JSON', 'END-XML', 'PARSE', 'VALIDATING',
    'JSON-CODE', 'JSON-STATUS',
    'XML-CODE', 'XML-EVENT', 'XML-INFORMATION', 'XML-NAMESPACE',
    'XML-NAMESPACE-PREFIX', 'XML-NNAMESPACE', 'XML-NNAMESPACE-PREFIX',
    'XML-NTEXT', 'XML-SCHEMA', 'XML-TEXT'
]);

/**
 * Parole chiave sensibili al contesto valide solo dentro JSON/XML
 * GENERATE|PARSE: fuori da quelle istruzioni restano nomi utente legittimi,
 * quindi vengono ignorate solo all'interno dell'istruzione.
 */
const JSON_XML_CONTEXT_KEYWORDS = /\b(?:NAME|SUPPRESS|DETAIL|ATTRIBUTES|ENCODING|VALIDATING)\b/g;

/**
 * Individua le righe appartenenti alle istruzioni JSON/XML GENERATE|PARSE.
 * @param {string[]} lines
 * @returns {{stmtLines: Set<number>, namePhraseLines: Set<number>}}
 *   stmtLines: tutte le righe dell'istruzione (fino a END-JSON/END-XML o punto).
 *   namePhraseLines: le sole righe della frase NAME OF, dove gli identificatori
 *   designano la definizione del campo e per specifica non possono essere
 *   subscriptati ne' reference-modificati.
 */
function collectJsonXmlRegions(lines) {
    const stmtLines = new Set();
    const namePhraseLines = new Set();
    const ctx = new AnalysisContext();
    let inStmt = false;
    let inNamePhrase = false;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;

        const upper = stripLiterals(code.trim().toUpperCase());
        if (!inStmt) {
            if (!/^(?:JSON|XML)\s+(?:GENERATE|PARSE)\b/.test(upper)) continue;
            inStmt = true;
            inNamePhrase = false;
        }
        stmtLines.add(i);

        if (/\bNAME\b(?:\s+OF\b|\s*$)/.test(upper)) {
            inNamePhrase = true;
        } else if (inNamePhrase && /\b(?:SUPPRESS|CONVERTING|VALIDATING|ENCODING|COUNT\s+IN|RETURNING|ON\s+EXCEPTION|NOT\s+ON\s+EXCEPTION|END-JSON|END-XML)\b/.test(upper)) {
            inNamePhrase = false;
        }
        if (inNamePhrase) namePhraseLines.add(i);

        if (/\b(?:END-JSON|END-XML)\b/.test(upper) || upper.trimEnd().endsWith('.')) {
            inStmt = false;
            inNamePhrase = false;
        }
    }
    return { stmtLines, namePhraseLines };
}

/**
 * Raccoglie nomi variabili/record definiti nel programma.
 * @param {string[]} lines
 * @param {boolean} isCopy
 * @returns {Set<string>}
 */
function collectDefinedSymbols(lines, isCopy) {
    const symbols = new Set();
    const ctx = new AnalysisContext();
    let inSpecialNames = false;

    for (const line of lines) {
        const raw = line;
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        if (!isCopy) ctx.update(raw, code);
        const upper = code.trim().toUpperCase();

        // Paragrafo SPECIAL-NAMES: i nomi mnemonici e i nomi di alfabeto/classe
        // definiti qui (es. "C01 IS CANALE1") non sono data item ma possono
        // essere riferiti nella PROCEDURE DIVISION.
        if (/^SPECIAL-NAMES\b/.test(upper)) inSpecialNames = true;
        else if (inSpecialNames && !/^\s/.test(code)) inSpecialNames = false;
        if (inSpecialNames) {
            const declared = [];
            const namedMatch = upper.match(/^(?:ALPHABET|CLASS|SYMBOLIC\s+CHARACTERS?)\s+([A-Z0-9][\w-]*)/);
            if (namedMatch) declared.push(namedMatch[1]);
            const isRegex = /\bIS\s+([A-Z0-9][\w-]*)/g;
            let isMatch;
            while ((isMatch = isRegex.exec(upper)) !== null) declared.push(isMatch[1]);
            for (const name of declared) {
                const n = name.replace(/\.$/, '');
                if (n && !COBOL_RESERVED_EXTENDED.has(n)) symbols.add(n);
            }
            continue;
        }

        if (ctx.inFileControl) {
            const selMatch = upper.match(/^\s*SELECT\s+(\S+)/);
            if (selMatch) symbols.add(selMatch[1]);
            const statMatch = /\bSTATUS\s+(\S+)/.exec(upper);
            if (statMatch) {
                const n = statMatch[1].replace(/\.$/, '');
                if (n && !COBOL_RESERVED_EXTENDED.has(n)) symbols.add(n);
            }
            const rkMatch = /\bRECORD\s+KEY\s+(\S+)/.exec(upper);
            if (rkMatch) {
                const n = rkMatch[1].replace(/\.$/, '');
                if (n && !COBOL_RESERVED_EXTENDED.has(n)) symbols.add(n);
            }
            continue;
        }

        if (ctx.inFileSection) {
            const fdMatch = upper.match(/^\s*FD\s+(\S+)/);
            if (fdMatch) { symbols.add(fdMatch[1]); continue; }
            const sdMatch = upper.match(/^\s*SD\s+(\S+)/);
            if (sdMatch) { symbols.add(sdMatch[1]); continue; }
        }

        if (isCopy || ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection) {
            const levelMatch = isDataItemStart(upper);
            if (levelMatch) {
                const name = levelMatch.name.replace(/\.$/, '');
                if (name !== 'FILLER') symbols.add(name);
            }
            // Indici dichiarati con OCCURS ... INDEXED BY idx-1 [idx-2 ...]
            const idxMatch = upper.match(/(?:^|\s)INDEXED(?:\s+BY)?\s+(.+)$/);
            if (idxMatch) {
                const rest = idxMatch[1].replace(/\.\s*$/, '');
                for (const tok of rest.split(/\s+/)) {
                    const idxName = tok.replace(/[.,]+$/, '');
                    if (!idxName) continue;
                    if (!/^[A-Z0-9][\w-]*$/.test(idxName)) break;
                    if (COBOL_RESERVED_EXTENDED.has(idxName)) break;
                    symbols.add(idxName);
                }
            }
        }
    }
    return symbols;
}

/**
 * Raccoglie nomi di paragrafi nella PROCEDURE DIVISION.
 * @param {string[]} lines
 * @returns {Map<string, number>} nome -> line_num (0-based)
 */
function collectParagraphs(lines) {
    const paras = new Map();
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        // Un paragrafo deve iniziare in Area A (primo carattere non-spazio del code)
        if (startsInAreaA(lines, i, code)) {
            const upper = code.trim().toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER');
            const paraMatch = upper.match(/^([A-Z0-9][\w-]*)\./);
            if (paraMatch && !COBOL_RESERVED_EXTENDED.has(paraMatch[1]) && !upper.includes(' SECTION')) {
                paras.set(paraMatch[1], i);
            }
        }
    }
    return paras;
}

/**
 * Raccoglie le SECTION della PROCEDURE DIVISION e la sezione di appartenenza
 * di ogni paragrafo.
 * @param {string[]} lines
 * @returns {{sections: Map<string, number>, paraSection: Map<string, string>}}
 */
function collectSections(lines) {
    const sections = new Map();
    const paraSection = new Map();
    const ctx = new AnalysisContext();
    let current = null;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || !startsInAreaA(lines, i, code)) continue;
        const upper = code.trim().toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER');
        const secMatch = upper.match(/^([A-Z0-9][\w-]*)\s+SECTION\b/);
        if (secMatch) {
            if (!COBOL_RESERVED_EXTENDED.has(secMatch[1])) {
                sections.set(secMatch[1], i);
                current = secMatch[1];
            }
            continue;
        }
        const paraMatch = upper.match(/^([A-Z0-9][\w-]*)\./);
        if (paraMatch && current && !COBOL_RESERVED_EXTENDED.has(paraMatch[1])) {
            paraSection.set(paraMatch[1], current);
        }
    }
    return { sections, paraSection };
}

/**
 * Raccoglie le istruzioni PERFORM out-of-line (in qualunque punto della riga,
 * es. dopo IF/ELSE), con l'eventuale bersaglio THRU/THROUGH.
 * @param {string[]} lines
 * @returns {Array<{line: number, target: string, thru: string|null}>}
 */
function collectPerformStatements(lines) {
    const stmts = [];
    const ctx = new AnalysisContext();
    let pending = null; // PERFORM in attesa di THRU sulla riga successiva
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        const upper = stripLiterals(code.trim().toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER'));

        if (pending) {
            const p = pending;
            pending = null;
            // "PERFORM WS-N" a fine riga e TIMES sulla riga dopo: WS-N e' il contatore
            if (!p.expectName && /^\s*TIMES\b/.test(upper)) {
                stmts.splice(stmts.indexOf(p.stmt), 1);
            } else {
                // "PERFORM X THRU" a fine riga: il nome e' la prima parola della riga dopo
                const thruCont = p.expectName
                    ? /^\s*([A-Z0-9][\w-]*)/.exec(upper)
                    : /^\s*(?:THRU|THROUGH)\s+([A-Z0-9][\w-]*)/.exec(upper);
                if (thruCont) p.stmt.thru = thruCont[1];
                if (thruCont) continue;
            }
        }

        const perfRe = /(?<![\w-])PERFORM\s+([A-Z0-9][\w-]*)(?:\s+(?:THRU|THROUGH)\s+([A-Z0-9][\w-]*))?/g;
        let m;
        while ((m = perfRe.exec(upper)) !== null) {
            const target = m[1];
            const rest = upper.substring(perfRe.lastIndex);
            // "PERFORM WS-N TIMES": WS-N e' il contatore, non un paragrafo
            if (COBOL_RESERVED_EXTENDED.has(target) || /^\s+TIMES\b/.test(rest) || /^\d+$/.test(target)) continue;
            const stmt = { line: i, target, thru: m[2] || null };
            stmts.push(stmt);
            if (m[2]) continue;
            if (!rest.trim()) pending = { stmt, expectName: false };
            else if (/^\s+(?:THRU|THROUGH)\s*$/.test(rest)) pending = { stmt, expectName: true };
        }
    }
    return stmts;
}

/**
 * Raccoglie target dei PERFORM (bersagli diretti e THRU).
 * @param {string[]} lines
 * @returns {Array<{line: number, target: string}>}
 */
function collectPerformTargets(lines) {
    const targets = [];
    for (const s of collectPerformStatements(lines)) {
        targets.push({ line: s.line, target: s.target });
        if (s.thru) targets.push({ line: s.line, target: s.thru });
    }
    return targets;
}

/**
 * Raccoglie target dei GO TO (incluso lo stile ALTER con piu' target + DEPENDING ON).
 * @param {string[]} lines
 * @returns {Array<{line: number, target: string}>}
 */
function collectGoToTargets(lines) {
    const targets = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        const upper = code.toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER');
        const goMatch = upper.match(/\bGO\s+TO\b|\bGOTO\b/);
        if (!goMatch) continue;
        let rest = upper.slice(goMatch.index + goMatch[0].length);
        const dependIdx = rest.search(/\bDEPENDING\b/);
        if (dependIdx >= 0) rest = rest.slice(0, dependIdx);
        rest = rest.replace(/\.\s*$/, '');
        const names = rest.match(/\b[A-Z][A-Z0-9-]*\b/g) || [];
        for (const target of names) {
            if (!COBOL_RESERVED_EXTENDED.has(target) && !/^\d+$/.test(target)) {
                targets.push({ line: i, target });
            }
        }
    }
    return targets;
}

/**
 * Estrae riferimenti a variabili nella PROCEDURE DIVISION.
 * @param {string[]} lines
 * @returns {Array<{line: number, name: string}>}
 */
function extractVariableRefs(lines) {
    const refs = [];
    const ctx = new AnalysisContext();
    const { stmtLines: jsonXmlLines } = collectJsonXmlRegions(lines);
    // La COPY (nome, OF/IN libreria, operandi REPLACING) non contiene variabili:
    // sulla prima riga si tiene solo il codice prima di COPY, le altre si saltano.
    const copyCut = new Map();
    for (const cs of collectCopyStatements(lines)) {
        copyCut.set(cs.line, cs.col);
        for (let k = cs.line + 1; k <= cs.endLine; k++) copyCut.set(k, 0);
    }
    // Righe la cui riga di codice successiva inizia con TIMES ("PERFORM WS-N" / "TIMES")
    const timesNext = new Set();
    let prevCode = -1;
    for (let i = 0; i < lines.length; i++) {
        if (isSkippable(lines[i])) continue;
        const c = getCodeContent(lines[i]);
        if (!c.trim()) continue;
        if (prevCode >= 0 && /^\s*TIMES\b/i.test(c)) timesNext.add(prevCode);
        prevCode = i;
    }
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        if (ctx.inExecBlock) continue;

        const cut = copyCut.get(i);
        const upper = (cut === undefined ? code : code.substring(0, cut)).trim().toUpperCase();
        if (!upper) continue;
        if (startsInAreaA(lines, i, code) && /^[A-Z0-9][\w-]*\.\s*$/.test(upper)) continue;
        // Header di SECTION (es. "INIZIO SECTION."): il nome non e' una variabile.
        if (startsInAreaA(lines, i, code) && /^[A-Z0-9][\w-]*\s+SECTION\s*\.\s*$/.test(upper)) continue;

        let cleaned = stripLiterals(upper);
        const inlinePos = cleaned.indexOf('*>');
        if (inlinePos >= 0) cleaned = cleaned.substring(0, inlinePos);
        cleaned = cleaned.replace(/<[^>]*>/g, ' ');
        cleaned = cleaned.replace(/\bFUNCTION\s+[A-Z][A-Z0-9-]*/g, ' ');
        // ACCEPT ... FROM DATE YYYYMMDD / DAY YYYYDDD: qualificatori del formato
        cleaned = cleaned.replace(/\bFROM\s+(?:DATE\s+YYYYMMDD|DAY\s+YYYYDDD)(?![\w-])/g, 'FROM');
        // DFHRESP(NORMAL)/DFHVALUE(NOTFND): l'argomento e' una condizione di
        // ritorno CICS (costante), non una variabile del programma: va rimosso
        // insieme alla macro prima dell'estrazione dei token.
        cleaned = cleaned.replace(/\b(?:DFHRESP|DFHVALUE)\s*\([^)]*\)/g, ' ');
        // "PERFORM WS-N TIMES": WS-N e' una variabile, va lasciata
        cleaned = timesNext.has(i)
            ? cleaned.replace(/\bPERFORM\s+([A-Z0-9][\w-]*)(?![\w-])(?!\s+TIMES\b)(?!\s*$)/g, 'PERFORM')
            : cleaned.replace(/\bPERFORM\s+([A-Z0-9][\w-]*)(?![\w-])(?!\s+TIMES\b)/g, 'PERFORM');
        cleaned = cleaned.replace(/\b(?:THRU|THROUGH)\s+([A-Z0-9][\w-]*)/g, 'THRU');
        cleaned = cleaned.replace(/\bCOPY\s+([A-Z0-9][\w-]*)/g, 'COPY');
        // END PROGRAM nome-programma: il nome e' l'identificativo del programma
        cleaned = cleaned.replace(/\bEND\s+PROGRAM\s+[A-Z0-9][\w-]*/g, ' ');
        if (jsonXmlLines.has(i)) {
            cleaned = cleaned.replace(JSON_XML_CONTEXT_KEYWORDS, ' ');
        }
        cleaned = cleaned.replace(/[()]/g, ' ');

        const tokens = cleaned.match(/(?<![A-Z0-9-])([A-Z][A-Z0-9-]*[A-Z0-9])(?![A-Z0-9-])/g) || [];
        const shortTokens = cleaned.match(/(?<![A-Z0-9-])([A-Z][A-Z0-9])(?![A-Z0-9-])/g) || [];
        // Match single-char variable names (e.g. I, J, K)
        const singleCharTokens = cleaned.match(/(?<![A-Z0-9-])([A-Z])(?![A-Z0-9-])/g) || [];

        for (const token of [...tokens, ...shortTokens, ...singleCharTokens]) {
            if (COBOL_RESERVED_EXTENDED.has(token)) continue;
            refs.push({ line: i, name: token });
        }
    }
    return refs;
}

/**
 * Raccoglie nomi COPY dal sorgente.
 * @param {string[]} lines
 * @returns {string[]}
 */
function collectCopyNames(lines) {
    const copies = [];
    for (const line of lines) {
        if (isSkippable(line)) continue;
        const code = getCodeContent(line).trim().toUpperCase();
        const m = code.match(/^\s*COPY\s+([A-Z0-9][\w-]*)/);
        if (m) copies.push(m[1]);
    }
    return copies;
}

/**
 * Riconosce una direttiva COPY a inizio riga o dopo un punto (es.
 * "01 X. COPY Y."), con nome semplice o tra apici. Il testo dei letterali
 * viene mascherato: un VALUE '... COPY X ...' non e' una COPY.
 * @param {string} upper - codice in maiuscolo
 * @returns {{name: string, start: number, end: number} | null}
 */
function matchCopyDirective(upper) {
    let masked = upper.replace(/'[^']*'|"[^"]*"/g, s => '\u0001'.repeat(s.length));
    const q = masked.search(/['"]/);
    if (q >= 0) masked = masked.substring(0, q);
    const m = masked.match(/(?:^\s*|\.\s+)COPY\s+(?=\u0001|[A-Z0-9])/);
    if (!m || m.index === undefined) return null;
    const nameStart = m.index + m[0].length;
    const n = upper.substring(nameStart).match(/^(?:(['"])([A-Z0-9][\w-]*)\1|([A-Z0-9][\w-]*))/);
    if (!n) return null;
    return { name: n[2] || n[3], start: m.index + m[0].indexOf('COPY'), end: nameStart + n[0].length };
}

/**
 * Raccoglie COPY statements con le relative clausole REPLACING.
 * @param {string[]} lines
 * @returns {Array<{name: string, replacements: Array<{from: string, to: string, mode: string}>, line: number, col: number, endLine: number}>}
 */
function collectCopyStatements(lines) {
    const copies = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw).toUpperCase();
        const cm = matchCopyDirective(code);
        if (!cm) continue;

        // La COPY puo' continuare sulle righe dopo (REPLACING) fino al punto.
        let statement = code.substring(cm.end);
        let endIdx = i;
        if (!statement.includes('.')) {
            for (let j = i + 1; j < lines.length; j++) {
                if (isSkippable(lines[j])) continue;
                const next = getCodeContent(lines[j]).toUpperCase();
                statement += ' ' + next;
                endIdx = j;
                if (next.includes('.')) break;
            }
        }

        copies.push({ name: cm.name, replacements: parseReplacingClause(statement), line: i, col: cm.start, endLine: endIdx });
        i = endIdx;
    }
    return copies;
}

/**
 * Tutte le copybook raggiunte dal sorgente, anche annidate. Per ognuna: le
 * righe, le REPLACING da applicare ai nomi (stages: prima la COPY piu'
 * interna, poi quelle che la contengono) e la riga della COPY di primo
 * livello nel sorgente.
 * @param {string[]} lines
 * @param {string} [workspaceRoot]
 * @returns {Array<{name: string, lines: string[], stages: Array<Array<{from: string, to: string, mode: string}>>, line: number}>}
 */
function collectCopyTree(lines, workspaceRoot) {
    const tree = [];
    if (!workspaceRoot) return tree;
    const walk = (srcLines, outerStages, topLine, chain) => {
        for (const cs of collectCopyStatements(srcLines)) {
            if (chain.has(cs.name)) continue;
            const resolved = resolveCopybookPath(cs.name, workspaceRoot);
            if (!resolved) continue;
            let copyLines;
            try {
                copyLines = fs.readFileSync(resolved, 'utf-8').split(/\r?\n/);
            } catch (e) {
                continue;
            }
            const stages = [cs.replacements, ...outerStages];
            const line = topLine < 0 ? cs.line : topLine;
            tree.push({ name: cs.name, lines: copyLines, stages, line });
            walk(copyLines, stages, line, new Set(chain).add(cs.name));
        }
    };
    walk(lines, [], -1, new Set());
    return tree;
}

/**
 * @param {string} name
 * @param {Array<Array<{from: string, to: string, mode: string}>>} stages
 * @returns {string}
 */
function applyCopyStages(name, stages) {
    for (const pairs of stages) name = replaceCopyName(name, pairs);
    return name;
}

/**
 * Simboli definiti in una copybook dell'albero, con le REPLACING applicate.
 * @param {{lines: string[], stages: Array<Array<{from: string, to: string, mode: string}>>}} copy
 * @returns {Set<string>}
 */
function loadCopySymbols(copy) {
    const symbols = new Set();
    for (const sym of collectDefinedSymbols(copy.lines, true)) {
        const name = applyCopyStages(sym, copy.stages);
        if (name) symbols.add(name);
    }
    return symbols;
}

/**
 * Raccoglie i nomi delle COPY nella PROCEDURE DIVISION.
 * @param {string[]} lines
 * @returns {string[]}
 */
function collectProcedureCopyNames(lines) {
    const copies = [];
    const ctx = new AnalysisContext();
    for (const line of lines) {
        if (isSkippable(line)) continue;
        const code = getCodeContent(line);
        if (!code.trim()) continue;
        ctx.update(line, code);
        if (!ctx.inProcedure) continue;
        const m = matchCopyDirective(code.toUpperCase());
        if (m) copies.push(m.name);
    }
    return copies;
}

/**
 * Carica paragrafi da una copybook di procedure.
 * @param {string} copyName
 * @param {string} workspaceRoot
 * @returns {Set<string>}
 */
function loadCopyParagraphs(copyName, workspaceRoot) {
    const resolved = resolveCopybookPath(copyName, workspaceRoot);
    if (!resolved) return new Set();
    try {
        const content = fs.readFileSync(resolved, 'utf-8');
        const copyLines = content.split(/\r?\n/);
        const paras = new Set();
        for (let i = 0; i < copyLines.length; i++) {
            const raw = copyLines[i];
            if (isSkippable(raw)) continue;
            const code = getCodeContent(raw);
            if (!code.trim()) continue;
            if (startsInAreaA(copyLines, i, code)) {
                const upper = code.trim().toUpperCase();
                const secMatch = upper.match(/^([A-Z0-9][\w-]*)\s+SECTION\b/);
                if (secMatch) {
                    if (!COBOL_RESERVED_EXTENDED.has(secMatch[1])) paras.add(secMatch[1]);
                    continue;
                }
                const paraMatch = upper.match(/^([A-Z0-9][\w-]*)\s*\./);
                if (paraMatch && !COBOL_RESERVED_EXTENDED.has(paraMatch[1])) {
                    paras.add(paraMatch[1]);
                }
            }
        }
        return paras;
    } catch (e) {
        return new Set();
    }
}

/**
 * Raccoglie nomi variabili con clausola OCCURS.
 * @param {string[]} lines
 * @param {boolean} isCopy
 * @returns {Set<string>}
 */
function collectOccursNames(lines, isCopy) {
    const occurs = new Set();
    const ctx = new AnalysisContext();
    const groupStack = []; // {name, level, isOccurs}: isOccurs vero anche per i discendenti di una tabella
    let i = 0;
    while (i < lines.length) {
        const raw = lines[i];
        if (isSkippable(raw)) { i++; continue; }
        const code = getCodeContent(raw);
        if (!code.trim()) { i++; continue; }
        if (!isCopy) ctx.update(raw, code);
        if (!isCopy && !(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) { i++; continue; }
        const upper = code.trim().toUpperCase();
        const levelMatch = isDataItemStart(upper);
        if (!levelMatch) { i++; continue; }
        const level = levelMatch.level;
        const name = levelMatch.name.replace(/\.$/, '');

        // Chiude i gruppi che non contengono piu' l'item corrente (77 e 78 sono indipendenti)
        while (groupStack.length && (level === 77 || level === 78 || groupStack[groupStack.length - 1].level >= level)) {
            groupStack.pop();
        }
        const underOccurs = groupStack.some(g => g.isOccurs);

        let fullStmt = code;
        let j = i + 1;
        if (!fullStmt.trimEnd().endsWith('.')) {
            while (j < lines.length) {
                if (isSkippable(lines[j])) { j++; continue; }
                const nextCode = getCodeContent(lines[j]);
                if (!nextCode.trim()) { j++; continue; }
                fullStmt += ' ' + nextCode.trim();
                j++;
                if (fullStmt.trimEnd().endsWith('.')) break;
            }
        }
        i = j > i + 1 ? j : i + 1;

        const hasOccurs = /(?:^|\s)OCCURS\b/.test(fullStmt.toUpperCase());
        // Un campo sotto una tabella OCCURS richiede anch'esso l'indice per essere
        // referenziato (la sua posizione dipende dall'indice della tabella).
        if (name !== 'FILLER' && (hasOccurs || underOccurs)) occurs.add(name);

        groupStack.push({ name, level, isOccurs: hasOccurs || underOccurs });
    }
    return occurs;
}

// ---------------------------------------------------------------------------
// invalid-column-7
// ---------------------------------------------------------------------------
function checkInvalidColumn7(lines) {
    const cfg = getRuleConfig('invalid-column-7');
    if (!cfg.enabled) return [];
    const diags = [];
    const validIndicators = new Set([' ', '*', '/', 'D', 'd', '-', '$']);
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (raw.length < 7) continue;
        if (isBlank(raw)) continue;
        if (isSetDirective(raw)) continue;
        const col7 = raw.charAt(6);
        if (!validIndicators.has(col7)) {
            diags.push(makeDiag(i, cfg.severity, 'invalid-column-7',
                msg('invalidColumn7', col7),
                6, 7));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// unsubscripted-occurs
// ---------------------------------------------------------------------------
function checkUnsubscriptedOccurs(lines, workspaceRoot) {
    const cfg = getRuleConfig('unsubscripted-occurs');
    if (!cfg.enabled) return [];
    const diags = [];
    const occursVars = collectOccursNames(lines, false);
    for (const cp of collectCopyTree(lines, workspaceRoot)) {
        for (const name of collectOccursNames(cp.lines, true)) {
            const nn = applyCopyStages(name, cp.stages);
            if (nn) occursVars.add(nn);
        }
    }
    if (occursVars.size === 0) return diags;
    const { namePhraseLines } = collectJsonXmlRegions(lines);
    const ctx = new AnalysisContext();
    const reported = new Set();
    let inSort = false; // le chiavi di una SORT di tabella si scrivono senza indice, anche su piu' righe
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        if (ctx.inExecBlock) continue;
        if (namePhraseLines.has(i)) continue;
        // Letterali mascherati (non rimossi) per non scambiare il testo di una stringa per una variabile
        const upper = maskLiterals(code).trim().toUpperCase();
        const colOffset = (currentSourceFormat === 'free' ? 0 : 7) + (code.length - code.trimStart().length);
        if (startsInAreaA(lines, i, code) && /^[A-Z0-9][\w-]*\.\s*$/.test(upper)) continue;
        if (/^SORT(?![\w-])/.test(upper)) inSort = true;
        else if (PV_BODY_VERB.test(upper) || /^(ELSE|WHEN|END-[A-Z]+)(?![\w-])/.test(upper)) inSort = false;
        const isSortLine = inSort;
        if (/\.$/.test(upper)) inSort = false;
        if (isSortLine) continue;
        if (/^\s*(SEARCH|INITIALIZE)\b/.test(upper)) continue;
        for (const varName of occursVars) {
            if (reported.has(varName)) continue;
            let searchFrom = 0;
            while (true) {
                const idx = upper.indexOf(varName, searchFrom);
                if (idx < 0) break;
                const before = idx > 0 ? upper.charAt(idx - 1) : ' ';
                const after = idx + varName.length < upper.length ? upper.charAt(idx + varName.length) : ' ';
                if (!/[A-Z0-9-]/.test(before) && !/[A-Z0-9-]/.test(after)) {
                    // Qualificazione (OF <nome>)* prima del subscript: in "ELEM OF TAB (I)"
                    // l'indice si applica all'intero riferimento qualificato, non subito
                    // dopo ELEM. Va scartata prima di cercare la parentesi.
                    let afterRef = upper.substring(idx + varName.length);
                    while (true) {
                        const qm = afterRef.match(/^\s+OF\s+[A-Z0-9][\w-]*/);
                        if (!qm) break;
                        afterRef = afterRef.substring(qm[0].length);
                    }
                    afterRef = afterRef.trimStart();
                    if (!afterRef.startsWith('(')) {
                        // Controlla se il subscript e' sulla riga successiva
                        let hasSubscriptNextLine = false;
                        for (let ni = i + 1; ni < lines.length; ni++) {
                            if (isSkippable(lines[ni])) continue;
                            const nextCode = getCodeContent(lines[ni]);
                            if (!nextCode.trim()) continue;
                            hasSubscriptNextLine = nextCode.trim().toUpperCase().startsWith('(');
                            break;
                        }
                        if (!hasSubscriptNextLine) {
                            diags.push(makeDiag(i, cfg.severity, 'unsubscripted-occurs',
                                msg('unsubscriptedOccurs', varName),
                                colOffset + idx, colOffset + idx + varName.length, varName));
                            reported.add(varName);
                            break;
                        }
                    }
                }
                searchFrom = idx + varName.length;
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// undefined-variable
// ---------------------------------------------------------------------------
const CICS_SYSTEM_COPYBOOKS = new Set(['DFHAID', 'DFHBMSCA']);

function checkUndefinedVariables(lines, workspaceRoot) {
    const cfg = getRuleConfig('undefined-variable');
    if (!cfg.enabled) return [];
    const diags = [];

    const defined = collectDefinedSymbols(lines, false);
    const copyTree = collectCopyTree(lines, workspaceRoot);
    for (const cp of copyTree) {
        for (const s of loadCopySymbols(cp)) defined.add(s);
    }
    // Copy di sistema CICS incluse ma non disponibili: i loro nomi iniziano per DFH
    const hasUnresolvedCicsCopy = [lines, ...copyTree.map(cp => cp.lines)].some(src =>
        collectCopyStatements(src).some(cs => CICS_SYSTEM_COPYBOOKS.has(cs.name)
            && !(workspaceRoot && resolveCopybookPath(cs.name, workspaceRoot))));
    const paragraphs = collectParagraphs(lines);
    for (const p of paragraphs.keys()) defined.add(p);
    for (const s of collectSections(lines).sections.keys()) defined.add(s);

    const refs = extractVariableRefs(lines);
    const reported = new Set();

    for (const { line, name } of refs) {
        if (hasUnresolvedCicsCopy && name.startsWith('DFH')) continue;
        if (!defined.has(name) && !reported.has(name)) {
            diags.push(makeDiag(line, cfg.severity, 'undefined-variable',
                msg('undefinedVariable', name),
                undefined, undefined, name));
            reported.add(name);
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// undefined-paragraph
// ---------------------------------------------------------------------------
function checkUndefinedParagraph(lines, workspaceRoot) {
    const cfg = getRuleConfig('undefined-paragraph');
    if (!cfg.enabled) return [];
    const diags = [];
    const defined = collectParagraphs(lines);
    for (const [s, line] of collectSections(lines).sections) {
        if (!defined.has(s)) defined.set(s, line);
    }
    if (workspaceRoot) {
        const procCopies = collectProcedureCopyNames(lines);
        for (const cn of procCopies) {
            const copyParas = loadCopyParagraphs(cn, workspaceRoot);
            for (const name of copyParas) {
                if (!defined.has(name)) defined.set(name, -1);
            }
        }
    }
    const targets = collectPerformTargets(lines).concat(collectGoToTargets(lines));
    const reported = new Set();

    for (const { line, target } of targets) {
        if (!defined.has(target) && !reported.has(target)) {
            diags.push(makeDiag(line, cfg.severity, 'undefined-paragraph',
                msg('undefinedParagraph', target),
                undefined, undefined, target));
            reported.add(target);
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// unused-paragraph
// ---------------------------------------------------------------------------
// Modello del flusso della PROCEDURE DIVISION (per unused-paragraph,
// perform-range-exit, perform-thru-mismatch). Indipendente dai nomi: nessuna
// convenzione tipo -EX/-EXIT, conta solo la struttura.
// ---------------------------------------------------------------------------
const UNCONDITIONAL_TRANSFER = /(?<![\w-])(?:GO\s*TO|STOP\s+RUN|GOBACK|EXIT\s+PROGRAM)(?![\w-])/;
const CONDITIONAL_PHRASE = /(?<![\w-])(?:IF|ELSE|EVALUATE|WHEN|AT\s+END|INVALID|SIZE\s+ERROR|EXCEPTION|OVERFLOW|DEPENDING|UNTIL|VARYING|TIMES|END-OF-PAGE|EOP)(?![\w-])/;
const PROGRAM_END = /(?<![\w-])(?:STOP\s+RUN|GOBACK|EXIT\s+PROGRAM)(?![\w-])|(?<![\w-])EXEC\s+CICS\s+RETURN(?![\w-])/;

/** @param {string} text */
function splitSentences(text) {
    const out = [];
    let rest = text;
    for (let k = findTerminatorPeriod(rest); k >= 0; k = findTerminatorPeriod(rest)) {
        out.push(rest.substring(0, k).trim());
        rest = rest.substring(k + 1);
    }
    out.push(rest.trim());
    return out.filter(Boolean);
}

/**
 * Divide la PROCEDURE DIVISION in blocchi (testa della divisione, SECTION,
 * paragrafi) nell'ordine fisico.
 * @param {string[]} lines
 */
function buildProcedureModel(lines) {
    /** @type {Array<{name: string|null, kind: string, section: string|null, startLine: number, text: string, terminates?: boolean, endsProgram?: boolean, gotos?: Array<{line: number, target: string}>}>} */
    const blocks = [];
    const ctx = new AnalysisContext();
    let current = null;
    let currentSection = null;
    let declEnd = -1;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        const upper = stripLiterals(code.trim().toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER'));
        if (!current) {
            const t = findTerminatorPeriod(upper);
            current = { name: null, kind: 'start', section: null, startLine: i, text: t >= 0 ? upper.substring(t + 1) : '' };
            blocks.push(current);
            continue;
        }
        if (/^END\s+DECLARATIVES\b/.test(upper)) {
            declEnd = i;
            currentSection = null;
            continue;
        }
        if (startsInAreaA(lines, i, code)) {
            const sec = upper.match(/^([A-Z0-9][\w-]*)\s+SECTION\b[^.]*\.?/);
            if (sec && !COBOL_RESERVED_EXTENDED.has(sec[1])) {
                currentSection = sec[1];
                current = { name: sec[1], kind: 'section', section: sec[1], startLine: i, text: upper.substring(sec[0].length) };
                blocks.push(current);
                continue;
            }
            const para = upper.match(/^([A-Z0-9][\w-]*)\.(?=\s|$)/);
            if (para && !COBOL_RESERVED_EXTENDED.has(para[1])) {
                current = { name: para[1], kind: 'paragraph', section: currentSection, startLine: i, text: upper.substring(para[0].length) };
                blocks.push(current);
                continue;
            }
        }
        current.text += ' ' + upper;
    }

    for (const b of blocks) {
        const sentences = splitSentences(b.text);
        const last = sentences.length ? sentences[sentences.length - 1] : '';
        b.terminates = UNCONDITIONAL_TRANSFER.test(last) && !CONDITIONAL_PHRASE.test(last);
        b.endsProgram = PROGRAM_END.test(b.text);
        b.gotos = [];
    }

    const index = new Map();
    blocks.forEach((b, k) => { if (b.name && !index.has(b.name)) index.set(b.name, k); });
    const blockOfLine = (line) => {
        let k = -1;
        for (let j = 0; j < blocks.length && blocks[j].startLine <= line; j++) k = j;
        return k;
    };
    for (const g of collectGoToTargets(lines)) {
        const k = blockOfLine(g.line);
        if (k >= 0) blocks[k].gotos.push(g);
    }

    // Ultimo blocco coperto da un nome: per una SECTION e' il suo ultimo paragrafo.
    const lastOf = (k) => {
        if (blocks[k].kind !== 'section') return k;
        let e = k;
        while (e + 1 < blocks.length && blocks[e + 1].section === blocks[k].name && blocks[e + 1].kind !== 'section') e++;
        return e;
    };
    /** @returns {{s: number, e: number, valid: boolean}|null} */
    const rangeOf = (target, thru) => {
        const s = index.get(target);
        if (s === undefined) return null;
        const ei = index.get(thru || target);
        if (ei === undefined) return { s, e: s, valid: false };
        const e = lastOf(ei);
        return e < s ? { s, e: s, valid: false } : { s, e, valid: true };
    };
    // Bersaglio che chiude il programma (es. GO TO Z9999-ABEND): seguito solo via GO TO.
    const isAbort = (k, seen = new Set()) => {
        if (seen.has(k)) return false;
        seen.add(k);
        if (blocks[k].endsProgram) return true;
        if (!blocks[k].terminates) return false;
        return blocks[k].gotos.some(g => index.has(g.target) && isAbort(index.get(g.target), seen));
    };

    return { blocks, index, declEnd, rangeOf, isAbort };
}

// ---------------------------------------------------------------------------
// unused-paragraph: paragrafo mai raggiunto (PERFORM, range THRU, SECTION
// eseguita, GO TO, ALTER ... PROCEED TO o caduta dal paragrafo precedente).
// ---------------------------------------------------------------------------
function checkUnusedParagraph(lines) {
    const cfg = getRuleConfig('unused-paragraph');
    if (!cfg.enabled) return [];
    const diags = [];
    const { blocks, index, declEnd, rangeOf } = buildProcedureModel(lines);
    if (!blocks.length) return diags;

    const reached = new Array(blocks.length).fill(false);
    const n = blocks.length;

    // Contesti di esecuzione: il flusso principale (senza limite) e ogni range
    // PERFORM (la discesa si ferma alla fine del range, poi si torna alla PERFORM).
    const ranges = [];
    const rangeKeys = new Set();
    const addRange = (s, e) => {
        const key = s + ':' + e;
        if (rangeKeys.has(key)) return;
        rangeKeys.add(key);
        ranges.push({ s, e, seen: new Set() });
    };
    for (const p of collectPerformStatements(lines)) {
        const r = rangeOf(p.target, p.thru);
        if (r) addRange(r.s, r.e);
    }
    blocks.forEach((b, k) => {
        // DECLARATIVES: le sezioni USE le attiva il runtime.
        if (declEnd >= 0 && b.kind === 'section' && b.startLine < declEnd) addRange(k, rangeOf(b.name, null).e);
    });

    const mainSeen = new Set();
    const flowMain = (k) => {
        while (k >= 0 && k < n && !mainSeen.has(k)) {
            mainSeen.add(k);
            reached[k] = true;
            if (blocks[k].terminates) break;
            k++;
        }
    };
    const flowRange = (r, k) => {
        while (k <= r.e && !r.seen.has(k)) {
            r.seen.add(k);
            reached[k] = true;
            if (blocks[k].terminates) break;
            k++;
        }
    };

    flowMain(declEnd >= 0 ? blocks.findIndex(b => b.startLine > declEnd) : 0);
    for (const r of ranges) flowRange(r, r.s);

    // ALTER ... TO PROCEED TO X: sorgente non determinabile, X entra nel flusso principale.
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        if (isSkippable(lines[i])) continue;
        const code = getCodeContent(lines[i]);
        if (!code.trim()) continue;
        ctx.update(lines[i], code);
        if (!ctx.inProcedure) continue;
        const alterRe = /(?<![\w-])ALTER\s+[A-Z0-9][\w-]*\s+TO\s+(?:PROCEED\s+TO\s+)?([A-Z0-9][\w-]*)/g;
        let m;
        while ((m = alterRe.exec(code.toUpperCase())) !== null) {
            if (index.has(m[1])) flowMain(index.get(m[1]));
        }
    }

    // GO TO: seguiti solo se la riga di partenza e' raggiungibile, fino a punto fisso.
    const size = () => mainSeen.size + ranges.reduce((a, r) => a + r.seen.size, 0);
    for (let before = -1; before !== size();) {
        before = size();
        blocks.forEach((b, src) => {
            for (const g of b.gotos) {
                const t = index.get(g.target);
                if (t === undefined) continue;
                if (mainSeen.has(src)) flowMain(t);
                for (const r of ranges) {
                    if (!r.seen.has(src)) continue;
                    if (t >= r.s && t <= r.e) flowRange(r, t);
                    else flowMain(t);
                }
            }
        });
    }

    blocks.forEach((b, k) => {
        if (b.kind !== 'paragraph' || reached[k]) return;
        diags.push(makeDiag(b.startLine, cfg.severity, 'unused-paragraph',
            msg('unusedParagraph', b.name),
            undefined, undefined, b.name));
    });
    return diags;
}

// ---------------------------------------------------------------------------
// perform-range-exit: un GO TO dentro il range eseguito da una PERFORM che
// salta FUORI dal range (es. THRU dimenticato): il controllo non torna piu'
// dopo la PERFORM. Esclusi i salti verso paragrafi che chiudono il programma.
// ---------------------------------------------------------------------------
function checkPerformRangeExit(lines) {
    const cfg = getRuleConfig('perform-range-exit');
    if (!cfg.enabled) return [];
    const diags = [];
    const { blocks, index, rangeOf, isAbort } = buildProcedureModel(lines);
    if (!blocks.length) return diags;

    for (const p of collectPerformStatements(lines)) {
        const r = rangeOf(p.target, p.thru);
        if (!r || !r.valid) continue;
        let hit = null;
        for (let k = r.s; k <= r.e && !hit; k++) {
            for (const g of blocks[k].gotos) {
                const t = index.get(g.target);
                if (t === undefined || (t >= r.s && t <= r.e) || isAbort(t)) continue;
                hit = g;
                break;
            }
        }
        if (hit) {
            diags.push(makeDiag(p.line, cfg.severity, 'perform-range-exit',
                msg('performRangeExit', p.target, p.thru, hit.target, hit.line + 1),
                undefined, undefined, p.target));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// perform-thru-mismatch: lo stesso paragrafo eseguito sia con PERFORM ... THRU
// sia con PERFORM secco (THRU probabilmente dimenticato).
// ---------------------------------------------------------------------------
function checkPerformThruMismatch(lines) {
    const cfg = getRuleConfig('perform-thru-mismatch');
    if (!cfg.enabled) return [];
    const diags = [];
    const byTarget = new Map();
    for (const p of collectPerformStatements(lines)) {
        const list = byTarget.get(p.target) || [];
        list.push(p);
        byTarget.set(p.target, list);
    }
    for (const [target, list] of byTarget) {
        const withThru = list.find(p => p.thru);
        if (!withThru) continue;
        for (const p of list) {
            if (p.thru) continue;
            diags.push(makeDiag(p.line, cfg.severity, 'perform-thru-mismatch',
                msg('performThruMismatch', target, withThru.thru, withThru.line + 1),
                undefined, undefined, target));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// unused-variable
// ---------------------------------------------------------------------------
/**
 * Raccoglie i nomi referenziati nelle clausole USING/FROM/TO delle voci
 * SCREEN SECTION: collegano il campo video a un item del programma, quindi
 * l'item e' effettivamente usato anche se non compare (ancora) nella
 * PROCEDURE DIVISION.
 * @param {string[]} lines
 * @returns {string[]}
 */
function collectScreenFieldRefs(lines) {
    const refs = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inScreenSection) continue;
        const upper = stripLiterals(code).toUpperCase();
        const re = /\b(?:USING|FROM|TO)\s+([A-Z0-9][\w-]*)/g;
        let m;
        while ((m = re.exec(upper)) !== null) {
            if (!COBOL_RESERVED_EXTENDED.has(m[1])) refs.push(m[1]);
        }
    }
    return refs;
}

/**
 * Uso dei nomi nel programma che include una copybook: riferimenti (PROCEDURE,
 * DEPENDING ON, SCREEN, copy di procedure) e, per la copy in esame, le REPLACING
 * con cui il programma la include (un campo puo' comparire col nome sostituito).
 * Calcolato col source format del programma, non quello della copy.
 * @param {string[]} parentLines
 * @param {string|undefined} workspaceRoot
 * @param {string} copyName
 * @param {number} [copyLine] - riga 0-based della COPY di primo livello da cui la copy e' stata aperta; se non
 *   corrisponde a nessuna inclusione (o e' < 0) valgono tutte le inclusioni
 * @returns {{refs: Set<string>, stagesList: Array<Array<Array<{from: string, to: string, mode: string}>>>} | null} null se il "programma" e' a sua volta una copy
 */
function collectParentUsage(parentLines, workspaceRoot, copyName, copyLine) {
    const savedFormat = currentSourceFormat;
    const savedIsCopybook = currentIsCopybook;
    currentSourceFormat = detectSourceFormat(parentLines);
    currentIsCopybook = detectCopybook(parentLines);
    try {
        if (detectCopyFile(parentLines)) return null;
        const refs = new Set(extractVariableRefs(parentLines).map(r => r.name));
        for (const item of parseDataItems(parentLines)) {
            if (item.dependingOn) refs.add(item.dependingOn);
        }
        for (const n of collectScreenFieldRefs(parentLines)) refs.add(n);

        const stagesList = [];
        const target = copyName.toUpperCase();
        const tree = collectCopyTree(parentLines, workspaceRoot);
        const matches = tree.filter(cp => cp.name === target);
        const specific = copyLine !== undefined && copyLine >= 0 ? matches.filter(cp => cp.line === copyLine) : [];
        for (const cp of (specific.length > 0 ? specific : matches)) stagesList.push(cp.stages);
        for (const cp of tree) {
            const hasData = cp.lines.some(l => !isSkippable(l)
                && isDataItemStart(getCodeContent(l).trim().toUpperCase()));
            if (hasData) continue;
            // Copy di procedure: i suoi riferimenti sono usi nel programma.
            const asProc = ['       PROCEDURE DIVISION.', ...cp.lines];
            for (const r of extractVariableRefs(asProc)) {
                refs.add(applyCopyStages(r.name, cp.stages));
            }
        }
        return { refs, stagesList };
    } finally {
        currentSourceFormat = savedFormat;
        currentIsCopybook = savedIsCopybook;
    }
}

/**
 * @param {string[]} lines
 * @param {string} [workspaceRoot]
 * @param {{refs: Set<string>, stagesList: Array<Array<Array<{from: string, to: string, mode: string}>>>}} [usage] - uso nel programma che include la copy
 */
function checkUnusedVariable(lines, workspaceRoot, usage) {
    const cfg = getRuleConfig('unused-variable');
    if (!cfg.enabled) return [];
    const diags = [];

    // Raccoglie variabili WS con riga e livello, oltre alla gerarchia
    // discendenti/antenati (a QUALSIASI livello, non solo il gruppo 01: es.
    // un REDEFINES di livello 05/10 con propri sotto-campi).
    const wsVars = new Map(); // name -> {line, level}
    const itemDescendants = new Map(); // name -> Set di nomi discendenti (ogni profondita')
    const itemAncestors = new Map(); // name -> [nomi antenati, dal piu' esterno al piu' vicino]
    const groupStack = []; // pila dei gruppi ancora "aperti" {name, level}
    const ctx = new AnalysisContext();

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inWorkingStorage) continue;
        const upper = code.trim().toUpperCase();
        const levelMatch = isDataItemStart(upper);
        if (!levelMatch) continue;
        const level = levelMatch.level;
        const name = levelMatch.name.replace(/\.$/, '');
        if (name === 'FILLER') continue;
        wsVars.set(name, { line: i, level });

        // Chiude i gruppi che non contengono piu' l'item corrente (77 e 78 sono indipendenti)
        while (groupStack.length && (level === 77 || level === 78 || groupStack[groupStack.length - 1].level >= level)) {
            groupStack.pop();
        }
        itemAncestors.set(name, groupStack.map(g => g.name));
        for (const anc of groupStack) {
            itemDescendants.get(anc.name).add(name);
        }
        itemDescendants.set(name, new Set());
        groupStack.push({ name, level });
    }

    if (wsVars.size === 0) return diags;

    // Riferimenti nella PROCEDURE
    const procRefs = new Set(extractVariableRefs(lines).map(r => r.name));

    // Riferimenti nella DATA DIVISION stessa (es. OCCURS ... DEPENDING ON obj):
    // l'oggetto e' effettivamente usato per governare la tabella, anche se non
    // compare (ancora) nella PROCEDURE DIVISION.
    for (const item of parseDataItems(lines)) {
        if (item.dependingOn) procRefs.add(item.dependingOn);
    }

    // Riferimenti nella SCREEN SECTION (USING/FROM/TO): collegano il campo
    // video a un item del programma, e' un uso a tutti gli effetti.
    for (const name of collectScreenFieldRefs(lines)) procRefs.add(name);

    // Copybook aperta dal programma: un campo e' usato se il programma usa il
    // nome (eventualmente sostituito dalle REPLACING della COPY).
    if (usage) {
        for (const name of wsVars.keys()) {
            if (usage.stagesList.some(st => usage.refs.has(applyCopyStages(name, st)))) procRefs.add(name);
        }
    }

    // Gruppi REDEFINES: campi che condividono lo stesso storage. Se si usa
    // SOLO la vista ridefinita (o viceversa solo l'originale), l'altro non va
    // segnalato come unused-variable (e' la stessa area di memoria, letta/
    // scritta sotto un nome diverso). Unisce in un unico insieme ogni catena
    // di REDEFINES sullo stesso campo (anche multipli).
    const redefinesGroups = new Map(); // name -> Set condiviso di tutti i nomi collegati
    for (const item of parseDataItems(lines)) {
        if (!item.redefines) continue;
        const a = item.name, b = item.redefines;
        let group = redefinesGroups.get(a) || redefinesGroups.get(b);
        if (!group) group = new Set();
        group.add(a); group.add(b);
        for (const n of group) redefinesGroups.set(n, group);
    }

    for (const [name, { line, level }] of wsVars) {
        if (procRefs.has(name)) continue;

        if (level === 88) {
            // Un nome di condizione va segnalato in modo indipendente dal
            // campo genitore: usare/valorizzare il genitore altrove (es. MOVE)
            // non equivale a testare questa condizione (IF/WHEN/SET ... TO TRUE).
            diags.push(makeDiag(line, cfg.severity, 'unused-variable',
                msg('unusedVariable', name),
                undefined, undefined, name));
            continue;
        }

        // Gruppo (a qualsiasi livello) con almeno un sotto-campo USATO: non
        // segnalare il gruppo stesso, e' di fatto utilizzato tramite esso e
        // cancellarlo romperebbe la struttura del record. Se invece NESSUN
        // discendente e' usato, il gruppo e' davvero morto quanto i suoi
        // campi e va segnalato anch'esso.
        const descendants = itemDescendants.get(name);
        if (descendants && descendants.size > 0 && [...descendants].some(d => procRefs.has(d))) continue;

        // Elementare: non segnalare se un antenato (a qualsiasi livello,
        // non solo il gruppo 01) e' usato per intero.
        const ancestors = itemAncestors.get(name) || [];
        if (ancestors.some(a => procRefs.has(a))) continue;

        // REDEFINES: non segnalare se e' usato un altro campo della stessa
        // catena REDEFINES (stesso storage condiviso sotto un altro nome),
        // anche tramite i suoi discendenti.
        const redefGroup = redefinesGroups.get(name);
        if (redefGroup) {
            let usedViaRedefines = false;
            for (const other of redefGroup) {
                if (other === name) continue;
                if (procRefs.has(other)) { usedViaRedefines = true; break; }
                const otherDescendants = itemDescendants.get(other);
                if (otherDescendants && [...otherDescendants].some(d => procRefs.has(d))) { usedViaRedefines = true; break; }
            }
            if (usedViaRedefines) continue;
        }

        diags.push(makeDiag(line, cfg.severity, 'unused-variable',
            msg('unusedVariable', name),
            undefined, undefined, name));
    }
    return diags;
}

// ---------------------------------------------------------------------------
// duplicate-variable
// ---------------------------------------------------------------------------
function checkDuplicateVariable(lines, workspaceRoot) {
    const cfg = getRuleConfig('duplicate-variable');
    if (!cfg.enabled) return [];
    const diags = [];

    // Rileva blocchi $IF/$ELSE/$END per le definizioni condizionali
    // Le variabili definite in rami diversi di $IF/$ELSE non sono duplicati
    const ifElseRanges = []; // [{ifStart, elseStart, endLine}]
    let currentIfStart = -1;
    let currentElseStart = -1;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const trimmed = raw.replace(/^.{0,6}/, '').trim().toUpperCase();
        if (/^\$IF\b/.test(trimmed)) {
            currentIfStart = i;
            currentElseStart = -1;
        } else if (/^\$ELSE\b/.test(trimmed) && currentIfStart >= 0) {
            currentElseStart = i;
        } else if (/^\$END\b/.test(trimmed) && currentIfStart >= 0) {
            ifElseRanges.push({ ifStart: currentIfStart, elseStart: currentElseStart, endLine: i });
            currentIfStart = -1;
            currentElseStart = -1;
        }
    }

    // Definizioni dal programma
    const progDefs = new Map(); // name -> [{line, parent}, ...]
    const ctx = new AnalysisContext();
    let groupStack = []; // pila dei gruppi ancora "aperti" {name, level}, per risalire al genitore immediato
    let prevSection = null; // 'ws' | 'linkage' | 'file' | null, per azzerare lo stack al cambio sezione
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection) {
            const section = ctx.inWorkingStorage ? 'ws' : (ctx.inLinkage ? 'linkage' : 'file');
            if (section !== prevSection) { groupStack = []; prevSection = section; }
            const upper = code.trim().toUpperCase();
            const levelMatch = isDataItemStart(upper);
            if (levelMatch) {
                const name = levelMatch.name.replace(/\.$/, '');
                const level = levelMatch.level;
                while (groupStack.length && groupStack[groupStack.length - 1].level >= level) {
                    groupStack.pop();
                }
                const parent = groupStack.length ? groupStack[groupStack.length - 1].name : null;
                groupStack.push({ name, level });
                if (name === 'FILLER') continue;
                const list = progDefs.get(name) || [];
                list.push({ line: i, parent });
                progDefs.set(name, list);
            }
        } else {
            prevSection = null;
        }
    }

    // Helper: verifica se due righe sono in rami diversi dello stesso $IF/$ELSE/$END
    function areInDifferentBranches(line1, line2) {
        for (const range of ifElseRanges) {
            if (range.elseStart < 0) continue; // niente $ELSE, non e' un caso di rami diversi
            const inIfBranch1 = line1 > range.ifStart && line1 < (range.elseStart >= 0 ? range.elseStart : range.endLine);
            const inElseBranch1 = range.elseStart >= 0 && line1 > range.elseStart && line1 < range.endLine;
            const inIfBranch2 = line2 > range.ifStart && line2 < (range.elseStart >= 0 ? range.elseStart : range.endLine);
            const inElseBranch2 = range.elseStart >= 0 && line2 > range.elseStart && line2 < range.endLine;
            if ((inIfBranch1 && inElseBranch2) || (inElseBranch1 && inIfBranch2)) return true;
        }
        return false;
    }

    // Definizioni dalle copy
    const copyVarSources = new Map(); // name -> [copyName, ...]
    const copyStmtLines = new Map(); // copyName -> riga (0-based) della COPY di primo livello
    for (const cp of collectCopyTree(lines, workspaceRoot)) {
        if (!copyStmtLines.has(cp.name)) copyStmtLines.set(cp.name, cp.line);
        for (const sym of loadCopySymbols(cp)) {
            const list = copyVarSources.get(sym) || [];
            list.push(cp.name);
            copyVarSources.set(sym, list);
        }
    }

    // 1. Duplicati nel programma
    for (const [name, defList] of progDefs) {
        if (defList.length > 1) {
            for (let k = 1; k < defList.length; k++) {
                // Salta se le definizioni duplicate sono in rami diversi di $IF/$ELSE/$END
                let isConditionalDup = false;
                for (let m = 0; m < k; m++) {
                    if (areInDifferentBranches(defList[m].line, defList[k].line)) {
                        isConditionalDup = true;
                        break;
                    }
                }
                if (isConditionalDup) continue;

                // Nomi qualificabili (COBOL valido): entrambe le occorrenze sono
                // sotto-campi di un gruppo, con genitore immediato diverso
                // (es. CAMPO OF GRP-A / CAMPO OF GRP-B). Non e' un vero duplicato,
                // basta la qualificazione OF per distinguerli.
                let isQualifiable = false;
                for (let m = 0; m < k; m++) {
                    if (defList[m].parent && defList[k].parent && defList[m].parent !== defList[k].parent) {
                        isQualifiable = true;
                        break;
                    }
                }
                if (isQualifiable) continue;

                const msgText = copyVarSources.has(name)
                    ? msg('duplicateVarProgramAndCopy', name, defList[0].line + 1, copyVarSources.get(name).join(', '))
                    : msg('duplicateVarProgram', name, defList[0].line + 1);
                diags.push(makeDiag(defList[k].line, cfg.severity, 'duplicate-variable', msgText,
                    undefined, undefined, name));
            }
        }
    }

    // 2. Definita nel programma E in una copy
    for (const [name, defList] of progDefs) {
        if (defList.length > 1) continue;
        if (copyVarSources.has(name)) {
            const copies = copyVarSources.get(name);
            diags.push(makeDiag(defList[0].line, cfg.severity, 'duplicate-variable',
                msg('duplicateVarProgAndCopy', name, defList[0].line + 1, copies.join(', ')),
                undefined, undefined, name));
        }
    }

    // 3. Definita in piu' copy diverse
    for (const [name, copies] of copyVarSources) {
        if (progDefs.has(name)) continue;
        if (copies.length > 1) {
            const stmtLine = copyStmtLines.get(copies[0]) || 0;
            diags.push(makeDiag(stmtLine, cfg.severity, 'duplicate-variable',
                msg('duplicateVarCopies', name, copies.join(', ')),
                undefined, undefined, name));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// variable-name-length (max 30 caratteri in Micro Focus COBOL)
// ---------------------------------------------------------------------------
function checkVariableNameLength(lines) {
    const cfg = getRuleConfig('variable-name-length');
    if (!cfg.enabled) return [];
    const MAX_NAME_LENGTH = 30;
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) continue;
        const upper = code.trim().toUpperCase();
        const levelMatch = isDataItemStart(upper);
        if (levelMatch) {
            const name = levelMatch.name.replace(/\.$/, '');
            if (name === 'FILLER') continue;
            if (name.length > MAX_NAME_LENGTH) {
                diags.push(makeDiag(i, cfg.severity, 'variable-name-length',
                    msg('variableNameLength', name, name.length, MAX_NAME_LENGTH),
                    undefined, undefined, name));
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// missing-level (variabile senza livello nella DATA DIVISION)
// ---------------------------------------------------------------------------
function checkMissingLevel(lines) {
    const cfg = getRuleConfig('missing-level');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    let prevLineHasPeriod = true; // assume inizio

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) {
            prevLineHasPeriod = true;
            continue;
        }

        const upper = code.trim().toUpperCase();

        // Skip COPY, FD, SD, directives
        if (upper.startsWith('COPY ') || upper.startsWith('FD ') ||
            upper.startsWith('SD ') || upper.includes('SECTION')) {
            prevLineHasPeriod = findTerminatorPeriod(stripLiterals(upper)) >= 0;
            continue;
        }

        // Se la riga precedente non ha un punto, questa potrebbe essere continuazione
        if (!prevLineHasPeriod) {
            prevLineHasPeriod = findTerminatorPeriod(stripLiterals(upper)) >= 0;
            continue;
        }

        // Se inizia con un numero di livello, OK
        if (/^\s*\d{1,2}\s+/.test(upper)) {
            prevLineHasPeriod = findTerminatorPeriod(stripLiterals(upper)) >= 0;
            continue;
        }

        // Se inizia con un nome variabile (lettera) senza livello, errore
        if (/^[A-Z][A-Z0-9-]*/.test(upper)) {
            // Verifica che non sia una keyword di continuazione (VALUE, PIC, OCCURS, etc.)
            const firstWord = upper.split(/\s+/)[0].replace(/\.$/, '');
            if (!COBOL_RESERVED_EXTENDED.has(firstWord)) {
                diags.push(makeDiag(i, cfg.severity, 'missing-level',
                    msg('missingLevel', firstWord),
                    undefined, undefined, firstWord));
            }
        } else if (/^['"]/.test(upper)) {
            // Letterale isolato dopo un punto terminatore: non e' una voce dati
            // valida (manca il numero di livello). La continuazione valida di un
            // VALUE non arriva qui perche' la riga precedente non ha il punto.
            diags.push(makeDiag(i, cfg.severity, 'missing-level',
                msg('orphanLiteral')));
        }

        prevLineHasPeriod = findTerminatorPeriod(stripLiterals(upper)) >= 0;
    }
    return diags;
}

// ---------------------------------------------------------------------------
// chars-after-period (contenuto dopo il punto terminatore)
// ---------------------------------------------------------------------------

// Paragrafi della ENVIRONMENT DIVISION: il punto che ne chiude l'header NON e'
// il terminatore di una frase, quindi la entry puo' iniziare sulla stessa riga
// (es. "SPECIAL-NAMES. DECIMAL-POINT IS COMMA").
const ENV_DIVISION_PARAGRAPHS = new Set([
    'SOURCE-COMPUTER', 'OBJECT-COMPUTER', 'SPECIAL-NAMES', 'REPOSITORY',
    'FILE-CONTROL', 'I-O-CONTROL'
]);

// Verbi che possono aprire un nuovo statement: in PROCEDURE DIVISION una
// seconda frase sulla stessa riga dopo il punto terminatore e' COBOL valido.
const STATEMENT_START_VERBS = new Set([
    'ACCEPT', 'ADD', 'ALTER', 'CALL', 'CANCEL', 'CHAIN', 'CLOSE', 'COMPUTE',
    'CONTINUE', 'DELETE', 'DISABLE', 'DISPLAY', 'DIVIDE', 'ENABLE', 'ENTER',
    'ENTRY', 'EVALUATE', 'EXAMINE', 'EXEC', 'EXHIBIT', 'EXIT', 'FREE', 'GENERATE', 'GO',
    'GOBACK', 'IF', 'INITIALIZE', 'INITIATE', 'INSPECT', 'INVOKE', 'MERGE',
    'MOVE', 'MULTIPLY', 'NEXT', 'OPEN', 'PERFORM', 'READ', 'READY', 'RECEIVE',
    'RELEASE', 'RESET', 'RETURN', 'REWRITE', 'SEARCH', 'SEND', 'SERVICE',
    'SET', 'SORT', 'START', 'STOP', 'STRING', 'SUBTRACT', 'SUPPRESS',
    'TERMINATE', 'UNLOCK', 'UNSTRING', 'USE', 'WRITE'
]);

/**
 * Verifica se il contenuto che segue un punto terminatore sulla stessa riga e'
 * l'inizio di una nuova entry COBOL valida: il COBOL non impone una entry per
 * riga, quindi va segnalato solo il contenuto che non puo' aprire nulla di
 * valido nella divisione corrente.
 * @param {string} after - testo dopo il punto (gia' maiuscolo, senza letterali)
 * @param {string} division - divisione corrente
 * @returns {boolean}
 */
function isValidEntryAfterPeriod(after, division) {
    const text = after.replace(/^\s+/, '');
    if (!text) return true;
    // Direttive/statement del compilatore: validi in qualunque divisione.
    if (/^(?:COPY|REPLACE|EJECT|SKIP[123]|TITLE)\b/.test(text)) return true;
    const word = (text.match(/^[A-Z0-9][\w-]*/) || [''])[0];
    switch (division) {
        case 'PROCEDURE':
            return STATEMENT_START_VERBS.has(word);
        case 'DATA':
            // Nuova data description entry o descrizione di file.
            return /^\d{1,2}\s+[A-Z]/.test(text) || /^(?:FD|SD|RD|CD)\s+[A-Z]/.test(text);
        case 'ENVIRONMENT':
            return word === 'SELECT' || ENV_DIVISION_PARAGRAPHS.has(word);
        default:
            // Copybook o frammento senza header di divisione: puo' contenere
            // sia tracciati dati sia statement.
            return /^\d{1,2}\s+[A-Z]/.test(text) || STATEMENT_START_VERBS.has(word);
    }
}

function checkCharsAfterPeriod(lines) {
    const cfg = getRuleConfig('chars-after-period');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();

    // I paragrafi della IDENTIFICATION DIVISION contengono testo libero (anche
    // con punti), quindi l'intera riga e' esente dal controllo.
    const idDivisionClauses = new Set([
        'PROGRAM-ID', 'AUTHOR', 'INSTALLATION', 'DATE-WRITTEN',
        'DATE-COMPILED', 'SECURITY', 'REMARKS'
    ]);

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);

        const upperCode = code.toUpperCase();

        // In IDENTIFICATION DIVISION sono valide righe tipo:
        // PROGRAM-ID. NOME.
        // AUTHOR. COGNOME.
        const idClauseMatch = upperCode.trim().match(/^([A-Z-]+)\./);
        const isValidIdClauseLine =
            !!idClauseMatch
            && ctx.currentDivision === 'IDENTIFICATION'
            && idDivisionClauses.has(idClauseMatch[1]);

        // 1) Se c'e' un punto TERMINATORE (seguito da spazio o fine riga) nella
        // parte di codice, dopo di esso devono esserci solo spazi. I punti
        // interni ai letterali numerici (es. VALUE 12.50) e quelli usati come
        // carattere di edit nelle PICTURE (es. ZZ,ZZ9.99) NON sono terminatori
        // perche' seguiti da una cifra, quindi vengono ignorati.
        if (!isValidIdClauseLine) {
            const codeNoLit = stripLiterals(upperCode);

            // Il punto che chiude l'header di una division/section/paragrafo
            // (in Area A) non e' il terminatore di una frase: la entry
            // successiva puo' stare sulla stessa riga, sia nella PROCEDURE
            // DIVISION (idioma comune "EX-ELABORA. EXIT.") sia nella
            // ENVIRONMENT DIVISION ("SPECIAL-NAMES. DECIMAL-POINT IS COMMA").
            let searchStart = 0;
            if (/^[A-Z0-9]/.test(codeNoLit)) {
                const divSectMatch = codeNoLit.match(
                    /^[A-Z0-9][\w-]*(?:\s+[A-Z0-9][\w-]*)*?\s+(?:DIVISION|SECTION)[^.]*\.(?=\s|$)/);
                const paraMatch = codeNoLit.match(/^([A-Z0-9][\w-]*)\.(?=\s|$)/);
                if (divSectMatch) {
                    searchStart = divSectMatch[0].length;
                } else if (paraMatch
                    && (ctx.currentDivision === 'PROCEDURE'
                        || ENV_DIVISION_PARAGRAPHS.has(paraMatch[1]))) {
                    searchStart = paraMatch[0].length;
                }
            }

            const relIdx = findTerminatorPeriod(codeNoLit.substring(searchStart));
            const periodIdx = relIdx >= 0 ? searchStart + relIdx : -1;
            if (periodIdx >= 0) {
                const afterPeriodRaw = codeNoLit.substring(periodIdx + 1);
                if (/\S/.test(afterPeriodRaw)
                    && !isValidEntryAfterPeriod(afterPeriodRaw, ctx.currentDivision)) {
                    const nonSpaceOffset = afterPeriodRaw.search(/\S/);
                    const colStart = 7 + periodIdx + 1 + (nonSpaceOffset >= 0 ? nonSpaceOffset : 0);
                    const colEnd = colStart + 1;
                    diags.push(makeDiag(i, cfg.severity, 'chars-after-period',
                        msg('charsAfterPeriod'),
                        colStart, colEnd));
                }
            }
        }

        // 2) In variable/free intercetta code tail tipico da formato fixed
        // (es. spazi + 8 cifre + punto finale), che genera token non validi.
        if (currentSourceFormat !== 'fixed') {
            const tailLikeSequence = upperCode.match(/\s{2,}\d{6,8}\s*\.?\s*$/);
            if (tailLikeSequence) {
                const startIdx = tailLikeSequence.index || 0;
                const colStart = 7 + startIdx;
                const colEnd = 7 + upperCode.length;
                diags.push(makeDiag(i, cfg.severity, 'chars-after-period',
                    msg('charsAfterPeriodSeq'),
                    colStart, colEnd));
            }
        }

    }
    return diags;
}

// ---------------------------------------------------------------------------
// compute-multiline-asterisk (COMPUTE su piu' righe con riga che termina con *)
// ---------------------------------------------------------------------------
function checkComputeMultilineAsterisk(lines) {
    const cfg = getRuleConfig('compute-multiline-asterisk');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    let inCompute = false;
    let computeStartLine = -1;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) { inCompute = false; continue; }
        if (ctx.inExecBlock) { inCompute = false; continue; }

        const upper = code.trim().toUpperCase();
        const withoutLit = stripLiterals(upper);

        // Detect inizio COMPUTE
        if (/^\s*COMPUTE\b/.test(upper)) {
            inCompute = true;
            computeStartLine = i;
        }

        if (inCompute) {
            // Se la riga (senza literal) termina con * (operatore moltiplicazione)
            // e NON termina con punto (non e' l'ultima riga della COMPUTE)
            const trimmedCode = withoutLit.trimEnd().replace(/\.$/, '').trimEnd();
            if (trimmedCode.endsWith('*') && !withoutLit.trimEnd().endsWith('.')) {
                diags.push(makeDiag(i, cfg.severity, 'compute-multiline-asterisk',
                    msg('computeAsterisk')));
            }

            // Fine della COMPUTE (punto o END-COMPUTE)
            if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-COMPUTE\b/.test(upper)) {
                inCompute = false;
            }
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// Helper: raccoglie i tipi delle variabili dichiarate nella DATA DIVISION.
// Restituisce due insiemi (nomi in maiuscolo): variabili alfanumeriche (PIC X/A)
// e variabili numeriche (PIC 9/S/V/P, numeric-edited).
// ---------------------------------------------------------------------------
function collectDataItemTypes(lines, isCopy) {
    const alphanumericVars = new Set();
    const numericVars = new Set();
    const dataCtx = new AnalysisContext();
    let di = 0;
    while (di < lines.length) {
        const raw = lines[di];
        if (isSkippable(raw)) { di++; continue; }
        const code = getCodeContent(raw);
        if (!code.trim()) { di++; continue; }
        if (!isCopy) dataCtx.update(raw, code);
        if (!isCopy && !(dataCtx.inWorkingStorage || dataCtx.inLinkage || dataCtx.inFileSection)) { di++; continue; }

        const upper = code.trim().toUpperCase();
        const levelMatch = isDataItemStart(upper);
        if (!levelMatch) { di++; continue; }

        const level = levelMatch.level;
        const name = levelMatch.name.replace(/\.$/, '');
        if (name === 'FILLER' || level === 88 || level === 66) { di++; continue; }

        // Accumula righe di continuazione fino al punto
        let fullStmt = code;
        let j = di + 1;
        if (!fullStmt.trimEnd().endsWith('.')) {
            while (j < lines.length) {
                if (isSkippable(lines[j])) { j++; continue; }
                const nextCode = getCodeContent(lines[j]);
                if (!nextCode.trim()) { j++; continue; }
                const nextUpper = nextCode.trim().toUpperCase();
                if (isDataItemStart(nextUpper)) break;
                fullStmt += ' ' + nextCode.trim();
                j++;
                if (fullStmt.trimEnd().endsWith('.')) break;
            }
        }
        di = j > di + 1 ? j : di + 1;

        const fullUpper = fullStmt.toUpperCase();
        const picMatch = fullUpper.match(/\bPIC(?:TURE)?\s+(?:IS\s+)?(\S+)/);
        if (!picMatch) continue;
        const pic = picMatch[1].replace(/[.,;]$/, '').toUpperCase();

        // Determina se alfanumerico: PIC contiene X o A
        // Numerico: PIC contiene solo 9, S, V, Z, P, etc.
        if (/[XA]/.test(pic.replace(/\([^)]*\)/g, ''))) {
            alphanumericVars.add(name);
        } else {
            numericVars.add(name);
        }
    }

    return { alphanumericVars, numericVars };
}

/**
 * Come collectDataItemTypes, ma espande anche le COPY (con REPLACING) per
 * classificare le variabili definite nelle copybook.
 * @param {string[]} lines
 * @param {string} [workspaceRoot]
 * @returns {{alphanumericVars: Set<string>, numericVars: Set<string>}}
 */
function collectDataItemTypesWithCopy(lines, workspaceRoot) {
    const { alphanumericVars, numericVars } = collectDataItemTypes(lines, false);
    for (const cp of collectCopyTree(lines, workspaceRoot)) {
        const copyTypes = collectDataItemTypes(cp.lines, true);
        for (const n of copyTypes.alphanumericVars) alphanumericVars.add(applyCopyStages(n, cp.stages));
        for (const n of copyTypes.numericVars) numericVars.add(applyCopyStages(n, cp.stages));
    }
    return { alphanumericVars, numericVars };
}

// ---------------------------------------------------------------------------
// alphanumeric-in-compute (variabili alfanumeriche in operazioni matematiche)
// ---------------------------------------------------------------------------
function checkAlphanumericInCompute(lines, workspaceRoot) {
    const cfg = getRuleConfig('alphanumeric-in-compute');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();

    // Raccogli i tipi delle variabili (PIC X = alfanumerico), copybook incluse
    const { alphanumericVars } = collectDataItemTypesWithCopy(lines, workspaceRoot);

    if (alphanumericVars.size === 0) return diags;

    // Analizza le istruzioni matematiche nella PROCEDURE DIVISION
    const mathVerbs = /^\s*(COMPUTE|ADD|SUBTRACT|MULTIPLY|DIVIDE)\b/;
    let inMath = false;
    let mathStartLine = -1;
    let mathStmt = '';
    let mathVerb = '';
    /** @type {Array<{line: number, text: string}>} */
    let mathLines = [];

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) { inMath = false; continue; }
        if (ctx.inExecBlock) { inMath = false; continue; }

        const upper = code.trim().toUpperCase();
        const withoutLit = stripLiterals(upper);

        if (!inMath) {
            const verbMatch = mathVerbs.exec(upper);
            if (verbMatch) {
                inMath = true;
                mathStartLine = i;
                mathStmt = upper;
                mathVerb = verbMatch[1];
                mathLines = [{ line: i, text: withoutLit }];
                if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-COMPUTE\b|\bEND-ADD\b|\bEND-SUBTRACT\b|\bEND-MULTIPLY\b|\bEND-DIVIDE\b/.test(upper)) {
                    // Istruzione su una riga
                    inMath = false;
                    _checkMathStatement(mathStmt, mathVerb, mathStartLine, alphanumericVars, diags, cfg, mathLines);
                }
            }
        } else {
            // Un nuovo verbo COBOL o uno scope terminator non-math termina implicitamente l'istruzione matematica
            const newVerbOrTerminator = /^\s*(MOVE|DISPLAY|SET|PERFORM|IF|EVALUATE|READ|WRITE|OPEN|CLOSE|CALL|GO|STOP|EXIT|STRING|UNSTRING|INSPECT|ACCEPT|INITIALIZE|SEARCH|DELETE|REWRITE|START|RETURN|RELEASE|SORT|MERGE|ALTER|CANCEL|CONTINUE|GOBACK|EXEC|COPY|WHEN|ELSE|END-IF|END-EVALUATE|END-PERFORM|END-READ|END-WRITE|END-CALL|END-STRING|END-UNSTRING|END-SEARCH|END-RETURN|END-START|END-DELETE|END-REWRITE|END-ACCEPT|END-DISPLAY|END-EXEC)\b/;
            // Anche un nuovo verbo matematico chiude l'istruzione precedente,
            // altrimenti due COMPUTE senza punto finale si fondono in una sola.
            if (newVerbOrTerminator.test(upper) || mathVerbs.test(upper)) {
                // Termina l'istruzione math corrente senza includere questa riga
                inMath = false;
                _checkMathStatement(mathStmt, mathVerb, mathStartLine, alphanumericVars, diags, cfg, mathLines);
                // Ri-processa la riga corrente come potenziale nuova istruzione math
                const verbMatch2 = mathVerbs.exec(upper);
                if (verbMatch2) {
                    inMath = true;
                    mathStartLine = i;
                    mathStmt = upper;
                    mathVerb = verbMatch2[1];
                    mathLines = [{ line: i, text: withoutLit }];
                    if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-COMPUTE\b|\bEND-ADD\b|\bEND-SUBTRACT\b|\bEND-MULTIPLY\b|\bEND-DIVIDE\b/.test(upper)) {
                        inMath = false;
                        _checkMathStatement(mathStmt, mathVerb, mathStartLine, alphanumericVars, diags, cfg, mathLines);
                    }
                }
            } else {
                mathStmt += ' ' + upper;
                mathLines.push({ line: i, text: withoutLit });
                if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-COMPUTE\b|\bEND-ADD\b|\bEND-SUBTRACT\b|\bEND-MULTIPLY\b|\bEND-DIVIDE\b/.test(upper)) {
                    inMath = false;
                    _checkMathStatement(mathStmt, mathVerb, mathStartLine, alphanumericVars, diags, cfg, mathLines);
                }
            }
        }
    }
    return diags;
}

/**
 * Funzioni intrinseche che restituiscono un valore NUMERICO pur accettando
 * argomenti alfanumerici: i loro argomenti non vanno segnalati.
 */
const NUMERIC_RESULT_FUNCTIONS = new Set([
    'LENGTH', 'BYTE-LENGTH', 'LENGTH-AN', 'STORED-CHAR-LENGTH',
    'NUMVAL', 'NUMVAL-C', 'NUMVAL-F', 'ORD',
    'ULENGTH', 'UPOS', 'UWIDTH'
]);

/**
 * Restituisce i nomi usati come argomento (a qualsiasi livello di annidamento)
 * di una funzione che produce comunque un risultato numerico.
 */
function _collectNumericFunctionArgs(cleaned) {
    const protectedNames = new Set();
    const addTokens = (text) => {
        const toks = text.match(/(?<![A-Z0-9-])([A-Z][A-Z0-9-]*[A-Z0-9]|[A-Z][A-Z0-9]|[A-Z])(?![A-Z0-9-])/g) || [];
        for (const t of toks) {
            if (!COBOL_RESERVED_EXTENDED.has(t)) protectedNames.add(t);
        }
    };

    const fnRegex = /\bFUNCTION\s+([A-Z][A-Z0-9-]*)\s*\(/g;
    let m;
    while ((m = fnRegex.exec(cleaned)) !== null) {
        if (!NUMERIC_RESULT_FUNCTIONS.has(m[1])) continue;
        // Scansione a parentesi bilanciate per gestire funzioni annidate
        let depth = 0;
        let start = fnRegex.lastIndex;
        let end = -1;
        for (let i = start - 1; i < cleaned.length; i++) {
            const ch = cleaned[i];
            if (ch === '(') depth++;
            else if (ch === ')') {
                depth--;
                if (depth === 0) { end = i; break; }
            }
        }
        if (end < 0) end = cleaned.length;
        addTokens(cleaned.slice(start, end));
    }

    // Registro speciale LENGTH OF <nome>
    const lengthOfRegex = /\bLENGTH\s+OF\s+([A-Z][A-Z0-9-]*)/g;
    while ((m = lengthOfRegex.exec(cleaned)) !== null) {
        addTokens(m[1]);
    }
    return protectedNames;
}

/**
 * Verifica se una istruzione matematica usa variabili alfanumeriche.
 */
function _checkMathStatement(stmt, verb, lineNum, alphanumericVars, diags, cfg, stmtLines) {
    const cleaned = stripLiterals(stmt);

    // Variabili protette perche' argomento di una funzione che RESTITUISCE un numero
    // anche se riceve un alfanumerico (LENGTH, NUMVAL, ORD, ...): l'uso e' legittimo.
    const numvalProtected = _collectNumericFunctionArgs(cleaned);

    // Estrai i token che potrebbero essere variabili
    const tokens = cleaned.match(/(?<![A-Z0-9-])([A-Z][A-Z0-9-]*[A-Z0-9])(?![A-Z0-9-])/g) || [];
    const shortTokens = cleaned.match(/(?<![A-Z0-9-])([A-Z][A-Z0-9])(?![A-Z0-9-])/g) || [];
    const singleTokens = cleaned.match(/(?<![A-Z0-9-])([A-Z])(?![A-Z0-9-])/g) || [];

    // Segnala sulla riga fisica in cui compare il nome, non sulla prima riga
    // dell'istruzione (che puo' essere molte righe piu' su).
    const lineOf = (token) => {
        if (!stmtLines) return lineNum;
        const re = new RegExp(`(?<![A-Z0-9-])${token.replace(/[-]/g, '\\-')}(?![A-Z0-9-])`);
        const hit = stmtLines.find(l => re.test(l.text));
        return hit ? hit.line : lineNum;
    };

    const reported = new Set();
    for (const token of [...tokens, ...shortTokens, ...singleTokens]) {
        if (COBOL_RESERVED_EXTENDED.has(token)) continue;
        if (reported.has(token)) continue;
        if (numvalProtected.has(token)) continue;
        if (alphanumericVars.has(token)) {
            diags.push(makeDiag(lineOf(token), cfg.severity, 'alphanumeric-in-compute',
                msg('alphanumericInCompute', token, verb),
                undefined, undefined, token));
            reported.add(token);
        }
    }
}

// ---------------------------------------------------------------------------
// move-alphanumeric-to-numeric (MOVE di un valore alfanumerico in var numerica)
// ---------------------------------------------------------------------------

// Costanti figurative di tipo alfanumerico (spostarle in una variabile numerica
// e' un errore di tipo). ZERO/ZEROS/ZEROES sono compatibili col numerico e quindi
// NON sono incluse.
const FIGURATIVE_ALPHA = new Set([
    'SPACE', 'SPACES', 'HIGH-VALUE', 'HIGH-VALUES',
    'LOW-VALUE', 'LOW-VALUES', 'QUOTE', 'QUOTES',
]);

/** Istruzioni che non cambiano il valore di alcun campo. */
const READ_ONLY_VERBS = new Set(['CONTINUE', 'DISPLAY', 'EXIT', 'GO', 'GOBACK', 'NEXT', 'STOP']);
const ARITHMETIC_OR_SET_VERBS = new Set(['ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'COMPUTE', 'SET']);
/** Parole di una frase condizionale (AT END, INVALID KEY, ...): cio' che segue puo' non essere eseguito. */
const HANDLER_WORDS = new Set(['AT', 'END', 'INVALID', 'EXCEPTION', 'OVERFLOW', 'ERROR', 'EOP', 'END-OF-PAGE']);

/**
 * Operandi che una condizione garantisce numerici.
 * @param {string[]} cond - parole della condizione
 * @param {boolean} whenTrue - true: condizione vera (X NUMERIC in AND);
 *                             false: condizione falsa (X NOT NUMERIC in OR)
 * @returns {string[]}
 */
function numericOperands(cond, whenTrue) {
    const split = (op) => {
        const parts = [[]];
        let depth = 0;
        for (const w of cond) {
            if (w === '(') depth++;
            if (w === ')') depth--;
            if (w === op && depth === 0) parts.push([]);
            else parts[parts.length - 1].push(w);
        }
        return parts;
    };
    if (split(whenTrue ? 'OR' : 'AND').length > 1) return [];
    const re = whenTrue ? /^(.+?)(?: IS)? NUMERIC$/ : /^(.+?)(?: IS)? NOT NUMERIC$/;
    return split(whenTrue ? 'AND' : 'OR')
        .map(p => (p.join(' ').match(re) || [])[1])
        .filter(x => x && !/(?:^| )NOT(?: |$)/.test(x));
}

/**
 * Righe che iniziano con una MOVE la cui sorgente e' gia' stata verificata con
 * NUMERIC: nel ramo IF X NUMERIC, nel ramo ELSE di IF X NOT NUMERIC, oppure dopo
 * un IF X NOT NUMERIC che esce (GO TO, GOBACK, ...). Il controllo vale solo per lo
 * stesso identico operando (indici e reference modification compresi) e si perde
 * appena il campo puo' essere cambiato: nel dubbio la MOVE viene segnalata.
 * @param {string[]} lines
 * @param {(name: string) => boolean} isElementary - il nome e' un campo elementare noto?
 * @returns {Set<number>}
 */
function collectNumericGuardedMoves(lines, isElementary) {
    const guarded = new Set();
    /** @type {Array<{w: string, line: number, first: boolean}>} */
    const words = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        if (isSkippable(lines[i])) continue;
        const code = getCodeContent(lines[i]);
        ctx.update(lines[i], code);
        if (!ctx.inProcedure) continue;
        const text = maskLiterals(code.toUpperCase()).replace(/\*>.*$/, '');
        const found = text.match(/[A-Z0-9_][A-Z0-9_-]*|\.(?=\s|$)|[^\sA-Z0-9_,;]/g) || [];
        found.forEach((w, k) => words.push({ w, line: i, first: k === 0 }));
    }
    if (!words.some(x => x.w === 'NUMERIC')) return guarded;

    // Blocco: known = operandi numerici certi in quel punto; exits = il ramo THEN esce;
    // handler = contiene una frase condizionale, quindi un'uscita non e' garantita.
    const newBlock = (type, cond, known) => ({ type, cond, known: new Set(known), inElse: false, exits: false, handler: false });
    let stack = [newBlock('BASE', [], [])];
    const top = () => stack[stack.length - 1];
    const forgetAll = () => stack.forEach(b => b.known.clear());
    const forget = (names) => {
        for (const b of stack) {
            for (const operand of [...b.known]) {
                if (operand.split(' ').some(w => names.includes(w))) b.known.delete(operand);
            }
        }
    };
    const closeTop = () => {
        const b = stack.pop();
        if (b.type !== 'IF' || b.inElse || !b.exits || b.handler || top().handler) return;
        for (const x of numericOperands(b.cond, false)) top().known.add(x);
    };
    const findOpen = (test) => {
        for (let j = stack.length - 1; j > 0; j--) if (test(stack[j])) return j;
        return -1;
    };
    const isBoundary = (w) => STATEMENT_START_VERBS.has(w) || /^(?:\.|THEN|ELSE|WHEN|COPY|END-.+)$/.test(w);

    for (let i = 0; i < words.length; i++) {
        const { w, line, first } = words[i];
        const readOperands = () => {
            const out = [];
            while (i + 1 < words.length && !isBoundary(words[i + 1].w)) out.push(words[++i].w);
            return out;
        };

        if (w === 'EXIT' && words[i + 1] && words[i + 1].w === 'PERFORM') {
            i++; // EXIT PERFORM [CYCLE]: PERFORM non apre un'istruzione
            readOperands();
            top().exits = true;
        } else if (w === '.') {
            while (stack.length > 1) closeTop();
            top().handler = false;
            const name = words[i + 1];
            const after = words[i + 2];
            if (name && after && (after.w === '.' || after.w === 'SECTION') && !COBOL_RESERVED_EXTENDED.has(name.w)) {
                forgetAll(); // paragrafo: ci si arriva anche da altri punti
            }
        } else if (w === 'IF') {
            const cond = readOperands();
            stack.push(newBlock('IF', cond, numericOperands(cond, true)));
        } else if (w === 'ELSE') {
            const j = findOpen(b => b.type === 'IF' && !b.inElse);
            if (j < 0) continue;
            stack.length = j + 1;
            top().inElse = true;
            top().known = new Set(numericOperands(top().cond, false));
        } else if (w === 'END-IF') {
            const j = findOpen(b => b.type === 'IF');
            if (j < 0) continue;
            stack.length = j + 1;
            closeTop();
        } else if (w === 'EVALUATE' || w === 'SEARCH') {
            readOperands();
            if (w === 'SEARCH') forgetAll();
            stack.push(newBlock(w, [], []));
        } else if (w === 'WHEN') {
            readOperands();
            const j = findOpen(b => b.type === 'EVALUATE' || b.type === 'SEARCH');
            if (j < 0) continue;
            stack.length = j + 1;
            top().known.clear();
        } else if (w === 'END-EVALUATE' || w === 'END-SEARCH') {
            const j = findOpen(b => 'END-' + b.type === w);
            if (j > 0) stack.length = j;
        } else if (w === 'MOVE') {
            const operands = readOperands();
            const to = operands.indexOf('TO');
            const source = operands.slice(0, Math.max(to, 0)).join(' ');
            if (first && stack.some(b => b.known.has(source))) guarded.add(line);
            const targets = operands.slice(to + 1).join(' ')
                .replace(/\([^)]*\)/g, ' ').replace(/ (?:OF|IN) \S+/g, ' ')
                .split(/\s+/).filter(x => x && !COBOL_RESERVED_EXTENDED.has(x));
            // Un gruppo (o un nome sconosciuto) puo' contenere il campo controllato
            if (to < 0 || !targets.every(isElementary)) forgetAll();
            else forget(targets);
        } else if (ARITHMETIC_OR_SET_VERBS.has(w)) {
            const operands = readOperands();
            if (operands.includes('ERROR')) { top().handler = true; forgetAll(); }
            forget(operands.filter(x => /[A-Z]/.test(x)));
        } else if (READ_ONLY_VERBS.has(w)) {
            const operands = readOperands();
            if (operands.some(x => HANDLER_WORDS.has(x))) { top().handler = true; forgetAll(); }
            const leaves = w === 'GOBACK' || (w === 'GO' && !operands.includes('DEPENDING')) ||
                (w === 'STOP' && operands[0] === 'RUN') || (w === 'EXIT' && operands.length > 0);
            if (leaves) top().exits = true;
        } else if (w === 'EXEC') {
            while (i + 1 < words.length && words[i].w !== 'END-EXEC') i++;
            forgetAll();
        } else if (w !== 'THEN' && isBoundary(w)) {
            // Tutto il resto (PERFORM, CALL, READ, ...) puo' cambiare il campo
            const operands = readOperands();
            if (w === 'END-PERFORM' || operands.some(x => HANDLER_WORDS.has(x))) top().handler = true;
            forgetAll();
        }
    }
    return guarded;
}

function checkMoveAlphaToNumeric(lines, workspaceRoot) {
    const cfg = getRuleConfig('move-alphanumeric-to-numeric');
    if (!cfg.enabled) return [];
    const diags = [];

    const { alphanumericVars, numericVars } = collectDataItemTypesWithCopy(lines, workspaceRoot);
    if (numericVars.size === 0) return diags;

    const guardedLines = collectNumericGuardedMoves(lines, n => alphanumericVars.has(n) || numericVars.has(n));
    const ctx = new AnalysisContext();
    let inMove = false;
    let moveStartLine = -1;
    let moveStmt = '';

    const flush = () => {
        if (inMove && moveStmt) {
            _checkMoveStatement(moveStmt, moveStartLine, alphanumericVars, numericVars, diags, cfg,
                guardedLines.has(moveStartLine));
        }
        inMove = false;
        moveStmt = '';
    };

    // Un nuovo verbo COBOL o uno scope terminator termina l'istruzione MOVE corrente
    const newVerbOrTerminator = /^\s*(MOVE|DISPLAY|SET|PERFORM|IF|EVALUATE|READ|WRITE|OPEN|CLOSE|CALL|GO|STOP|EXIT|STRING|UNSTRING|INSPECT|ACCEPT|INITIALIZE|SEARCH|DELETE|REWRITE|START|RETURN|RELEASE|SORT|MERGE|ALTER|CANCEL|CONTINUE|GOBACK|EXEC|COPY|WHEN|ELSE|COMPUTE|ADD|SUBTRACT|MULTIPLY|DIVIDE|END-IF|END-EVALUATE|END-PERFORM|END-READ|END-WRITE|END-CALL|END-STRING|END-UNSTRING|END-SEARCH|END-RETURN|END-START|END-DELETE|END-REWRITE|END-ACCEPT|END-DISPLAY|END-EXEC|END-MOVE)\b/;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) { flush(); continue; }

        const upper = code.trim().toUpperCase();
        const withoutLit = stripLiterals(upper);

        if (!inMove) {
            if (/^\s*MOVE\b/.test(upper)) {
                inMove = true;
                moveStartLine = i;
                moveStmt = upper;
                if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-MOVE\b/.test(upper)) flush();
            }
        } else if (newVerbOrTerminator.test(upper)) {
            // Termina l'istruzione MOVE corrente senza includere questa riga
            flush();
            // Ri-processa la riga corrente come potenziale nuova MOVE
            if (/^\s*MOVE\b/.test(upper)) {
                inMove = true;
                moveStartLine = i;
                moveStmt = upper;
                if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-MOVE\b/.test(upper)) flush();
            }
        } else {
            moveStmt += ' ' + upper;
            if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-MOVE\b/.test(upper)) flush();
        }
    }
    flush();
    return diags;
}

/**
 * Verifica se una literal alfanumerica contiene solo cifre (eventualmente con
 * segno e separatore decimale): in tal caso il MOVE verso un campo numerico
 * e' lecito e non viene segnalato.
 * @param {string} content - contenuto della literal (senza apici)
 * @returns {boolean}
 */
function _isNumericLiteralContent(content) {
    return /^[+-]?\d+([.,]\d+)?$/.test(content.trim());
}

/**
 * Analizza una singola istruzione MOVE per individuare lo spostamento di un
 * valore alfanumerico in una o piu' variabili numeriche. Una variabile alfanumerica
 * e' COBOL valido ma rischioso (variableSeverity) e non viene segnalata se e' gia'
 * stata verificata con NUMERIC (guarded); una costante non numerica e' un errore.
 */
function _checkMoveStatement(stmt, lineNum, alphanumericVars, numericVars, diags, cfg, guarded) {
    // Eccezione: FUNCTION NUMVAL / NUMVAL-C converte l'alfanumerico in numerico,
    // quindi l'uso e' legittimo.
    if (/\bFUNCTION\s+NUMVAL(?:-C)?\b/.test(stmt)) return;

    // Rimuovi il verbo MOVE iniziale, eventuale END-MOVE e il punto finale.
    let body = stmt.replace(/^\s*MOVE\s+/, '').replace(/\bEND-MOVE\b/g, '').trim();
    body = body.replace(/\.\s*$/, '').trim();

    // Salta MOVE CORRESPONDING/CORR (spostamento per nome di gruppo).
    if (/^(CORRESPONDING|CORR)\b/.test(body)) return;

    // Maschera le literal per individuare correttamente il separatore TO
    // (una literal potrebbe contenere la parola TO).
    const literals = [];
    const masked = body.replace(/'[^']*'|"[^"]*"/g, (m) => {
        literals.push(m);
        return `@LIT${literals.length - 1}@`;
    });

    // Divide su " TO " (sorgente prima, destinazioni dopo).
    const toMatch = masked.match(/^([\s\S]*?)\s+TO\s+([\s\S]+)$/);
    if (!toMatch) return;
    let srcPart = toMatch[1].trim();
    const destMasked = toMatch[2].trim();

    // Rimuovi un eventuale 'ALL' iniziale dalla sorgente.
    srcPart = srcPart.replace(/^ALL\s+/, '').trim();

    // Determina se la sorgente e' un valore alfanumerico e la sua etichetta.
    let isAlpha = false;
    let isVariable = false;
    let srcLabel = srcPart;

    const litRef = srcPart.match(/^@LIT(\d+)@$/);
    if (litRef) {
        const literal = literals[parseInt(litRef[1], 10)];
        srcLabel = literal;
        const inner = literal.slice(1, -1);
        // Literal non numerica (contiene lettere/simboli) -> alfanumerica.
        if (!_isNumericLiteralContent(inner)) isAlpha = true;
    } else if (FIGURATIVE_ALPHA.has(srcPart)) {
        isAlpha = true;
        srcLabel = srcPart;
    } else {
        // Identificatore: prendi il nome base (prima di subscript/reference mod).
        const idMatch = srcPart.match(/^([A-Z][A-Z0-9-]*[A-Z0-9]|[A-Z])/);
        if (idMatch && alphanumericVars.has(idMatch[1])) {
            isAlpha = true;
            isVariable = true;
            srcLabel = idMatch[1];
        }
    }

    if (!isAlpha || (isVariable && guarded)) return;

    // Estrai le variabili di destinazione (ignorando le maschere literal e i subscript/indici).
    // I subscript/indici di tabella sono tra parentesi: MOVE X TO TAB(I2) -> I2 e' l'indice,
    // non la destinazione. Stessa cosa per la reference modification (VAR(1:5)).
    const destClean = destMasked.replace(/@LIT\d+@/g, '').replace(/\([^)]*\)/g, '');
    const destTokens = destClean.match(/(?<![A-Z0-9-])([A-Z][A-Z0-9-]*[A-Z0-9]|[A-Z])(?![A-Z0-9-])/g) || [];

    const reported = new Set();
    for (const dest of destTokens) {
        if (COBOL_RESERVED_EXTENDED.has(dest)) continue;
        if (reported.has(dest)) continue;
        if (numericVars.has(dest)) {
            diags.push(makeDiag(lineNum, isVariable ? cfg.variableSeverity : cfg.severity, 'move-alphanumeric-to-numeric',
                msg(isVariable ? 'moveAlphaVarToNumeric' : 'moveAlphaToNumeric', srcLabel, dest),
                undefined, undefined, dest));
            reported.add(dest);
        }
    }
}

// ---------------------------------------------------------------------------
// duplicate-paragraph (paragrafi con nome duplicato nella stessa sezione)
// ---------------------------------------------------------------------------
function checkDuplicateParagraph(lines) {
    const cfg = getRuleConfig('duplicate-paragraph');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    // I nomi paragrafo devono essere univoci nella stessa SECTION; lo stesso
    // nome puo' esistere in sezioni diverse (qualificato con IN/OF), quindi lo
    // scope viene azzerato a ogni cambio di sezione della PROCEDURE DIVISION.
    let seen = new Map(); // nome -> prima riga (0-based)
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure) continue;
        // Header di paragrafo/sezione: iniziano in Area A
        if (!startsInAreaA(lines, i, code)) continue;
        const upper = code.trim().toUpperCase().replace(/<[^>]*>/g, 'PLACEHOLDER');
        if (/^([A-Z0-9][\w-]*)\s+SECTION\s*\.\s*$/.test(upper)) { seen = new Map(); continue; }
        const paraMatch = upper.match(/^([A-Z0-9][\w-]*)\s*\./);
        if (!paraMatch) continue;
        const name = paraMatch[1];
        if (COBOL_RESERVED_EXTENDED.has(name) || /^\d+$/.test(name)) continue;
        if (seen.has(name)) {
            diags.push(makeDiag(i, cfg.severity, 'duplicate-paragraph',
                msg('duplicateParagraph', name, seen.get(name) + 1),
                undefined, undefined, name));
        } else {
            seen.set(name, i);
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// alter-statement (uso di ALTER, pericoloso: auto-modifica del GO TO a runtime)
// ---------------------------------------------------------------------------
function checkAlterStatement(lines) {
    const cfg = getRuleConfig('alter-statement');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;
        const upper = code.toUpperCase();
        // ALTER <procedura> TO [PROCEED TO] <procedura>: la parola ALTER e' usata
        // solo come verbo, quindi la riconosciamo come token isolato.
        const m = upper.match(/(?<![\w-])ALTER\s+[A-Z0-9][\w-]*\s+TO\b/);
        if (m) {
            const idx = upper.indexOf('ALTER', m.index);
            const colStart = 7 + idx;
            diags.push(makeDiag(i, cfg.severity, 'alter-statement',
                msg('alterStatement'), colStart, colStart + 5));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// next-sentence (NEXT SENTENCE deprecato: usare CONTINUE)
// ---------------------------------------------------------------------------
function checkNextSentence(lines) {
    const cfg = getRuleConfig('next-sentence');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;
        const upper = code.toUpperCase();
        const m = /(?<![\w-])NEXT\s+SENTENCE(?![\w-])/.exec(upper);
        if (m) {
            const colStart = 7 + m.index;
            diags.push(makeDiag(i, cfg.severity, 'next-sentence',
                msg('nextSentence'), colStart, colStart + m[0].length));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// evaluate-without-when-other (EVALUATE senza ramo di default WHEN OTHER)
// ---------------------------------------------------------------------------
function checkEvaluateWithoutWhenOther(lines) {
    const cfg = getRuleConfig('evaluate-without-when-other');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    // Stack per gestire EVALUATE annidati. Vengono valutati solo i blocchi
    // chiusi esplicitamente da END-EVALUATE (stile enforce-ato da end-structure);
    // gli EVALUATE terminati da punto non vengono segnalati (evita falsi positivi).
    const stack = [];
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;
        const upper = code.toUpperCase();
        if (stack.length && /(?<![\w-])WHEN\s+OTHER(?![\w-])/.test(upper)) {
            stack[stack.length - 1].hasOther = true;
        }
        if (/(?<![\w-])END-EVALUATE(?![\w-])/.test(upper)) {
            const top = stack.pop();
            if (top && !top.hasOther) {
                diags.push(makeDiag(top.line, cfg.severity, 'evaluate-without-when-other',
                    msg('evaluateWithoutWhenOther'), top.col, top.col + 8));
            }
        }
        const em = /(?<![\w-])EVALUATE(?![\w-])/.exec(upper);
        if (em) {
            stack.push({ line: i, hasOther: false, col: 7 + em.index });
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// perform-varying-without-until (PERFORM VARYING senza UNTIL: rischio loop)
// ---------------------------------------------------------------------------
const PV_BODY_VERB = /^(MOVE|ADD|SUBTRACT|MULTIPLY|DIVIDE|COMPUTE|IF|EVALUATE|DISPLAY|ACCEPT|PERFORM|CALL|READ|WRITE|REWRITE|DELETE|OPEN|CLOSE|STRING|UNSTRING|INSPECT|INITIALIZE|SET|GO|STOP|GOBACK|EXIT|CONTINUE|SEARCH|START|RETURN|RELEASE|SORT|MERGE|CANCEL|EXEC|NEXT)\b/;

function checkPerformVaryingWithoutUntil(lines) {
    const cfg = getRuleConfig('perform-varying-without-until');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) continue;
        const upper = code.trim().toUpperCase();
        if (!/^PERFORM\b/.test(upper)) continue;
        if (!/(?<![\w-])VARYING(?![\w-])/.test(upper)) continue;
        if (/(?<![\w-])UNTIL(?![\w-])/.test(upper)) continue;
        // UNTIL non sulla riga: scorri le continuazioni finche' non lo trovi o
        // finche' inizia il corpo del loop (verbo) / END-PERFORM / fine frase.
        let found = false;
        let stop = /\.\s*$/.test(upper) || /(?<![\w-])END-PERFORM(?![\w-])/.test(upper);
        let j = i + 1;
        while (!stop && j < lines.length) {
            if (isSkippable(lines[j])) { j++; continue; }
            const c2 = getCodeContent(lines[j]);
            if (!c2.trim()) { j++; continue; }
            const u2 = c2.trim().toUpperCase();
            if (/(?<![\w-])UNTIL(?![\w-])/.test(u2)) { found = true; break; }
            if (/(?<![\w-])END-PERFORM(?![\w-])/.test(u2)) break;
            if (PV_BODY_VERB.test(u2)) break;
            if (/\.\s*$/.test(u2)) break;
            j++;
        }
        if (!found) {
            const lead = code.length - code.trimStart().length;
            const idx = upper.indexOf('VARYING');
            const colStart = 7 + lead + idx;
            diags.push(makeDiag(i, cfg.severity, 'perform-varying-without-until',
                msg('performVaryingWithoutUntil'), colStart, colStart + 7));
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// level-88-without-parent (livello 88 senza un campo padre a cui riferirsi)
// ---------------------------------------------------------------------------
function checkLevel88WithoutParent(lines) {
    const cfg = getRuleConfig('level-88-without-parent');
    if (!cfg.enabled) return [];
    const diags = [];
    const ctx = new AnalysisContext();
    let hasParent = false; // esiste un data item (non-88) precedente nella sezione
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        const upper = code.trim().toUpperCase();
        // Un nuovo header di sezione o una FD/SD/RD azzerano il contesto: il
        // primo 01 successivo diventa il potenziale padre.
        if (/^[A-Z0-9][\w-]*\s+SECTION\s*\.\s*$/.test(upper) ||
            /^(WORKING-STORAGE|LINKAGE|FILE|LOCAL-STORAGE|COMMUNICATION|REPORT|SCREEN)\s+SECTION\b/.test(upper) ||
            /^(FD|SD|RD)\b/.test(upper)) {
            hasParent = false;
            continue;
        }
        if (!(ctx.inWorkingStorage || ctx.inLinkage || ctx.inFileSection)) continue;
        const lm = isDataItemStart(upper);
        if (!lm) continue;
        const level = lm.level;
        const name = lm.name.replace(/\.$/, '');
        if (level === 88) {
            if (!hasParent) {
                diags.push(makeDiag(i, cfg.severity, 'level-88-without-parent',
                    msg('level88WithoutParent', name), undefined, undefined, name));
            }
        } else if ((level >= 1 && level <= 49) || level === 66 || level === 77) {
            hasParent = true;
        }
    }
    return diags;
}

// ---------------------------------------------------------------------------
// move-truncation (MOVE verso un campo con PIC piu' piccola: troncamento)
// ---------------------------------------------------------------------------

/**
 * Espande le ripetizioni PIC del tipo X(10) -> XXXXXXXXXX (con cap di sicurezza).
 * @param {string} pic
 * @returns {string}
 */
function _expandPicRepeats(pic) {
    return pic.replace(/([A-Z9$*.,+\-\/B0])\((\d+)\)/g, (m, ch, n) => {
        const count = Math.min(parseInt(n, 10), 1000000);
        return ch.repeat(count);
    });
}

/**
 * Analizza una clausola PIC e ne ricava categoria e dimensione. Volutamente
 * conservativa: classifica solo PIC "pure" (solo X, solo A, o solo 9/S/V) per
 * evitare falsi positivi sui campi con editing (Z, *, +, -, $, ., ...).
 * @param {string} picRaw
 * @returns {{category:'alpha', size:number}|{category:'num', intDigits:number, fracDigits:number}|{category:'other'}}
 */
function parsePicInfo(picRaw) {
    let pic = picRaw.toUpperCase().replace(/\.$/, '');
    const picText = pic;
    pic = _expandPicRepeats(pic);
    if (/^X+$/.test(pic)) return { category: 'alpha', size: pic.length, pic: picText };
    if (/^A+$/.test(pic)) return { category: 'alpha', size: pic.length, pic: picText };
    const p = pic.replace(/^S/, '');
    if (/^9+$/.test(p)) return { category: 'num', intDigits: p.length, fracDigits: 0, pic: picText };
    const vm = p.match(/^(9*)V(9*)$/);
    if (vm) return { category: 'num', intDigits: vm[1].length, fracDigits: vm[2].length, pic: picText };
    return { category: 'other' };
}

/**
 * Raccoglie la mappa nome -> info PIC delle variabili elementari (escludendo
 * gruppi, 88, 66, FILLER, OCCURS ed editing). Serve per move-truncation.
 * @param {string[]} lines
 * @param {boolean} isCopy
 * @returns {Map<string, object>}
 */
function collectDataItemPics(lines, isCopy) {
    const map = new Map();
    const dataCtx = new AnalysisContext();
    let di = 0;
    while (di < lines.length) {
        const raw = lines[di];
        if (isSkippable(raw)) { di++; continue; }
        const code = getCodeContent(raw);
        if (!code.trim()) { di++; continue; }
        if (!isCopy) dataCtx.update(raw, code);
        if (!isCopy && !(dataCtx.inWorkingStorage || dataCtx.inLinkage || dataCtx.inFileSection)) { di++; continue; }

        const upper = code.trim().toUpperCase();
        const levelMatch = isDataItemStart(upper);
        if (!levelMatch) { di++; continue; }
        const level = levelMatch.level;
        const name = levelMatch.name.replace(/\.$/, '');
        if (name === 'FILLER' || level === 88 || level === 66) { di++; continue; }

        let fullStmt = code;
        let j = di + 1;
        if (!fullStmt.trimEnd().endsWith('.')) {
            while (j < lines.length) {
                if (isSkippable(lines[j])) { j++; continue; }
                const nextCode = getCodeContent(lines[j]);
                if (!nextCode.trim()) { j++; continue; }
                const nextUpper = nextCode.trim().toUpperCase();
                if (isDataItemStart(nextUpper)) break;
                fullStmt += ' ' + nextCode.trim();
                j++;
                if (fullStmt.trimEnd().endsWith('.')) break;
            }
        }
        di = j > di + 1 ? j : di + 1;

        const fullUpper = fullStmt.toUpperCase();
        if (/\bOCCURS\b/.test(fullUpper)) continue; // subscript: risoluzione ambigua
        const picMatch = fullUpper.match(/\bPIC(?:TURE)?\s+(?:IS\s+)?(\S+)/);
        if (!picMatch) continue;
        const info = parsePicInfo(picMatch[1].replace(/[.,;]$/, ''));
        if (info.category === 'other') continue;
        if (!map.has(name)) map.set(name, info);
    }
    return map;
}

/**
 * Come collectDataItemPics, ma espande anche le COPY (con REPLACING).
 * @param {string[]} lines
 * @param {string} [workspaceRoot]
 * @returns {Map<string, object>}
 */
function collectDataItemPicsWithCopy(lines, workspaceRoot) {
    const map = collectDataItemPics(lines, false);
    for (const cp of collectCopyTree(lines, workspaceRoot)) {
        for (const [n, info] of collectDataItemPics(cp.lines, true)) {
            const nn = applyCopyStages(n, cp.stages);
            if (!map.has(nn)) map.set(nn, info);
        }
    }
    return map;
}

function checkMoveTruncation(lines, workspaceRoot) {
    const cfg = getRuleConfig('move-truncation');
    if (!cfg.enabled) return [];
    const diags = [];
    const picMap = collectDataItemPicsWithCopy(lines, workspaceRoot);
    if (picMap.size === 0) return diags;

    const ctx = new AnalysisContext();
    let inMove = false;
    let moveStartLine = -1;
    let moveStmt = '';

    const flush = () => {
        if (inMove && moveStmt) {
            _checkMoveTruncationStatement(moveStmt, moveStartLine, picMap, diags, cfg);
        }
        inMove = false;
        moveStmt = '';
    };

    const newVerbOrTerminator = /^\s*(MOVE|DISPLAY|SET|PERFORM|IF|EVALUATE|READ|WRITE|OPEN|CLOSE|CALL|GO|STOP|EXIT|STRING|UNSTRING|INSPECT|ACCEPT|INITIALIZE|SEARCH|DELETE|REWRITE|START|RETURN|RELEASE|SORT|MERGE|ALTER|CANCEL|CONTINUE|GOBACK|EXEC|COPY|WHEN|ELSE|COMPUTE|ADD|SUBTRACT|MULTIPLY|DIVIDE|END-IF|END-EVALUATE|END-PERFORM|END-READ|END-WRITE|END-CALL|END-STRING|END-UNSTRING|END-SEARCH|END-RETURN|END-START|END-DELETE|END-REWRITE|END-ACCEPT|END-DISPLAY|END-EXEC|END-MOVE)\b/;

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (isSkippable(raw)) continue;
        const code = getCodeContent(raw);
        if (!code.trim()) continue;
        ctx.update(raw, code);
        if (!ctx.inProcedure || ctx.inExecBlock) { flush(); continue; }

        const upper = code.trim().toUpperCase();
        const withoutLit = stripLiterals(upper);

        if (!inMove) {
            if (/^\s*MOVE\b/.test(upper)) {
                inMove = true;
                moveStartLine = i;
                moveStmt = upper;
                if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-MOVE\b/.test(upper)) flush();
            }
        } else if (newVerbOrTerminator.test(upper)) {
            flush();
            if (/^\s*MOVE\b/.test(upper)) {
                inMove = true;
                moveStartLine = i;
                moveStmt = upper;
                if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-MOVE\b/.test(upper)) flush();
            }
        } else {
            moveStmt += ' ' + upper;
            if (findTerminatorPeriod(withoutLit) >= 0 || /\bEND-MOVE\b/.test(upper)) flush();
        }
    }
    flush();
    return diags;
}

/**
 * Analizza una singola istruzione MOVE cercando il troncamento verso una
 * destinazione con PIC piu' piccola. Considera solo sorgente = identificatore
 * semplice (no literal/subscript/reference-mod) e destinazioni semplici, con
 * sorgente e destinazione della stessa categoria (alfanumerica o numerica).
 */
function _checkMoveTruncationStatement(stmt, lineNum, picMap, diags, cfg) {
    let body = stmt.replace(/^\s*MOVE\s+/, '').replace(/\bEND-MOVE\b/g, '').trim();
    body = body.replace(/\.\s*$/, '').trim();
    if (/^(CORRESPONDING|CORR)\b/.test(body)) return;
    if (/\bFUNCTION\b/.test(body)) return;

    const literals = [];
    const masked = body.replace(/'[^']*'|"[^"]*"/g, (m) => {
        literals.push(m);
        return `@LIT${literals.length - 1}@`;
    });
    const toMatch = masked.match(/^([\s\S]*?)\s+TO\s+([\s\S]+)$/);
    if (!toMatch) return;
    let srcPart = toMatch[1].trim();
    const destMasked = toMatch[2].trim();
    srcPart = srcPart.replace(/^ALL\s+/, '').trim();

    // La sorgente deve essere un identificatore semplice (le literal e i campi
    // con subscript/reference-mod hanno dimensione ambigua: non li trattiamo).
    if (srcPart.includes('(') || /@LIT\d+@/.test(srcPart)) return;
    const srcId = (srcPart.match(/^([A-Z][A-Z0-9-]*[A-Z0-9]|[A-Z])$/) || [])[1];
    if (!srcId) return;
    const srcInfo = picMap.get(srcId);
    if (!srcInfo) return;

    const destParts = destMasked.split(/\s+/).filter(Boolean);
    const reported = new Set();
    for (const dp of destParts) {
        if (dp.includes('(') || /@LIT\d+@/.test(dp)) continue;
        const dm = dp.match(/^([A-Z][A-Z0-9-]*[A-Z0-9]|[A-Z])$/);
        if (!dm) continue;
        const destId = dm[1];
        if (COBOL_RESERVED_EXTENDED.has(destId) || reported.has(destId)) continue;
        const destInfo = picMap.get(destId);
        if (!destInfo) continue;
        if (srcInfo.category !== destInfo.category) continue;
        if (srcInfo.category === 'alpha') {
            if (srcInfo.size > destInfo.size) {
                diags.push(makeDiag(lineNum, cfg.severity, 'move-truncation',
                    msg('moveTruncationAlpha', srcId, srcInfo.pic, srcInfo.size, destId, destInfo.pic, destInfo.size),
                    undefined, undefined, destId));
                reported.add(destId);
            }
        } else if (srcInfo.intDigits > destInfo.intDigits) {
            diags.push(makeDiag(lineNum, cfg.severity, 'move-truncation',
                msg('moveTruncationNumeric', srcId, srcInfo.pic, srcInfo.intDigits, destId, destInfo.pic, destInfo.intDigits),
                undefined, undefined, destId));
            reported.add(destId);
        }
    }
}

// ============================================================================
// Soppressione diagnostiche (commenti magici cobol-lens-disable*)
// ============================================================================

/**
 * Estrae il testo di commento da una riga, ai fini del riconoscimento delle
 * direttive di soppressione. Riconosce sia i commenti a riga intera (indicatore
 * '*' o '/' in colonna 7) sia i commenti inline '*>' (Micro Focus), validi in
 * qualunque colonna.
 * @param {string} line
 * @returns {string|null} il testo del commento, oppure null se la riga non ha commenti
 */
function getSuppressionComment(line) {
    if (isComment(line)) {
        return line.length > 7 ? line.substring(7) : '';
    }
    const idx = line.indexOf('*>');
    if (idx >= 0) return line.substring(idx + 2);
    return null;
}

// Le alternative piu' lunghe vanno prima: 'disable' e' prefisso di
// 'disable-next-line'/'disable-line' e con \b verrebbe altrimenti catturato.
const SUPPRESS_DIRECTIVE_RE = /cobol-lens-(disable-next-line|disable-line|disable|enable)\b([^]*)/i;

/**
 * Estrae i nomi delle regole da un frammento di direttiva. Un separatore '--'
 * introduce un motivo/nota libera che viene ignorato. Nessun id = tutte le regole.
 * @param {string} rest
 * @returns {string[]} elenco di rule id in minuscolo (vuoto = tutte le regole)
 */
function parseSuppressRules(rest) {
    let r = rest || '';
    const dash = r.indexOf('--');
    if (dash >= 0) r = r.substring(0, dash);
    return r.split(/[\s,]+/)
        .map(s => s.trim().toLowerCase().replace(/[.,;:]+$/, ''))
        .filter(Boolean);
}

/**
 * Analizza le direttive di soppressione presenti nel sorgente e restituisce un
 * oggetto con il metodo isSuppressed(line, code).
 *
 * Direttive supportate (dentro un commento):
 *   cobol-lens-disable-next-line [regole...]  -> sopprime sulla riga di codice successiva
 *   cobol-lens-disable-line [regole...]       -> sopprime sulla riga corrente (commento inline)
 *   cobol-lens-disable [regole...]            -> sopprime da qui in poi
 *   cobol-lens-enable [regole...]             -> riabilita da qui in poi
 * Senza regole la direttiva vale per TUTTE le regole.
 * @param {string[]} lines
 * @returns {{ isSuppressed: (line: number, code: string) => boolean }}
 */
function computeSuppressions(lines) {
    const N = lines.length;
    /** @type {Map<number, {all: boolean, rules: Set<string>}>} */
    const lineSuppress = new Map();
    /** @type {Array<{line: number, kind: string, all: boolean, rules: string[]}>} */
    const blockEvents = [];

    const addLine = (line, all, rules) => {
        let entry = lineSuppress.get(line);
        if (!entry) { entry = { all: false, rules: new Set() }; lineSuppress.set(line, entry); }
        if (all) entry.all = true;
        else for (const r of rules) entry.rules.add(r);
    };

    for (let i = 0; i < N; i++) {
        const comment = getSuppressionComment(lines[i]);
        if (comment === null) continue;
        const m = comment.match(SUPPRESS_DIRECTIVE_RE);
        if (!m) continue;
        const kind = m[1].toLowerCase();
        const rules = parseSuppressRules(m[2]);
        const all = rules.length === 0;
        if (kind === 'disable-next-line') {
            // Bersaglio: la prima riga successiva che non sia vuota o di commento.
            let j = i + 1;
            while (j < N && (isBlank(lines[j]) || isComment(lines[j]))) j++;
            if (j < N) addLine(j, all, rules);
        } else if (kind === 'disable-line') {
            addLine(i, all, rules);
        } else {
            blockEvents.push({ line: i, kind, all, rules });
        }
    }

    const blockSuppressedAt = (line, code) => {
        let disabledAll = false;
        const disabledRules = new Set();
        const enabledExc = new Set();
        for (const e of blockEvents) {
            if (e.line > line) break;
            if (e.kind === 'disable') {
                if (e.all) { disabledAll = true; enabledExc.clear(); }
                else for (const r of e.rules) { disabledRules.add(r); enabledExc.delete(r); }
            } else { // enable
                if (e.all) { disabledAll = false; disabledRules.clear(); enabledExc.clear(); }
                else for (const r of e.rules) { disabledRules.delete(r); enabledExc.add(r); }
            }
        }
        if (disabledRules.has(code)) return true;
        if (disabledAll && !enabledExc.has(code)) return true;
        return false;
    };

    return {
        isSuppressed(line, code) {
            const entry = lineSuppress.get(line);
            if (entry) {
                if (entry.all) return true;
                if (entry.rules.has(code)) return true;
            }
            return blockSuppressedAt(line, code);
        }
    };
}

// ============================================================================
// Esecuzione linter
// ============================================================================

/**
 * Esegue tutte le regole del linter su un testo COBOL.
 * @param {string} text - Contenuto del file
 * @param {string} [workspaceRoot] - Root del workspace per risolvere le copy
 * @param {string} [fileBaseName] - Nome del file senza estensione, per il check program-id-filename
 * @param {{copyAware?: boolean, parentText?: string, parentCopyLine?: number, sourcePath?: string}} [opts] - copyAware: le regole che dipendono dal programma
 *   (unused/undefined-*) sono nascoste sulle copybook; parentText: testo del programma da cui la copy e' stata
 *   aperta, con cui unused-variable valuta l'uso dei campi; sourcePath: programma rispetto a cui risolvere
 *   ${fileDirname} nelle cartelle delle copy
 * @returns {vscode.Diagnostic[]}
 */
function runLinter(text, workspaceRoot, fileBaseName, opts) {
    try {
        return withCopySource(opts && opts.sourcePath, () => lintSource(text, workspaceRoot, fileBaseName, opts));
    } finally {
        // Anche su eccezione: la cache non deve mai sopravvivere al run
        lineCache = null;
    }
}

/**
 * @param {string} text
 * @param {string} [workspaceRoot]
 * @param {string} [fileBaseName]
 * @param {{copyAware?: boolean, parentText?: string, parentCopyLine?: number}} [opts]
 * @returns {vscode.Diagnostic[]}
 */
function lintSource(text, workspaceRoot, fileBaseName, opts) {
    // Verifica se il linter e' abilitato
    const config = vscode.workspace.getConfiguration('cobolLens.linter');
    if (!config.get('enabled', true)) return [];

    // Imposta la lingua per tutti i messaggi di questa esecuzione
    setLang(getLang());

    const lines = text.split(/\r?\n/);

    // Rileva il source format e imposta la variabile globale
    currentSourceFormat = detectSourceFormat(lines);
    lineCache = { format: currentSourceFormat, skip: new Map(), code: new Map() };

    // Rileva se il file e' una copybook di dati: in tal caso le regole sui
    // dati devono trattare l'intero file come contesto di sezione dati.
    currentIsCopybook = detectCopybook(lines);

    // Copybook (dati o procedure): le regole che richiedono il programma intero
    // (unused/undefined-*) sono mute; unused-variable torna attiva se si conosce
    // il programma da cui la copy e' stata aperta.
    const isCopyFile = !!(opts && opts.copyAware) && detectCopyFile(lines);
    const usage = (isCopyFile && opts && opts.parentText && fileBaseName)
        ? collectParentUsage(opts.parentText.split(/\r?\n/), workspaceRoot, fileBaseName, opts.parentCopyLine)
        : null;

    /** @type {vscode.Diagnostic[]} */
    const allDiags = [];

    // Regole base (solo lines)
    // In formato 'variable' o 'free': disabilita col72, chars-after-period, invalid-column-7
    const basicChecks = [
        checkNoGoto, checkNoAtEnd, checkNoLevel7778,
        checkUppercase, checkDivisionSeparator, checkPicAlignment,
        checkSelectCol12, checkAssignCol29, checkWsLevels,
        checkNoElseIf, checkMoveToAlignment, checkWsLevelSpacing,
        checkEndStructure, checkStringDelimited, checkParagraphNaming,
        checkMissingPeriod, checkPicMissing,
        checkSectionOrder, checkEmptyParagraph,
        checkConsecutivePerformSpacing, checkMissingFileStatus,
        checkMissingStopRun, checkPerformThruOrder,
        checkUnusedParagraph,
        checkAndOrIf, checkRedefinesSize,
        checkVariableNameLength, checkMissingLevel,
        checkCharsAfterPeriod,
        checkComputeMultilineAsterisk,
        checkDuplicateParagraph, checkAlterStatement,
        checkNextSentence, checkEvaluateWithoutWhenOther,
        checkPerformVaryingWithoutUntil, checkLevel88WithoutParent,
        checkOdoNotLast, checkConsecutivePeriods,
        checkPerformRangeExit, checkPerformThruMismatch,
    ];

    // Controlli validi solo in formato fixed
    if (currentSourceFormat === 'fixed') {
        basicChecks.push(checkCol72);
        basicChecks.push(checkInvalidColumn7);
    } else if (currentSourceFormat === 'variable') {
        // In variable format: col 7 indicator esiste ancora
        basicChecks.push(checkInvalidColumn7);
    }
    // In free format: nessuno di questi tre

    for (const check of basicChecks) {
        if (isCopyFile && check === checkUnusedParagraph) continue;
        allDiags.push(...check(lines));
    }

    // Regole che richiedono workspaceRoot
    allDiags.push(...checkMismatchedCopy(lines, workspaceRoot));
    if (!isCopyFile) {
        allDiags.push(...checkUndefinedVariables(lines, workspaceRoot));
        allDiags.push(...checkUndefinedParagraph(lines, workspaceRoot));
    }
    // Programma intero: sempre. Copy: solo se il programma di partenza include
    // davvero questa copy (altrimenti l'uso non e' valutabile).
    if (!isCopyFile) {
        allDiags.push(...checkUnusedVariable(lines, workspaceRoot));
    } else if (usage && usage.stagesList.length > 0) {
        allDiags.push(...checkUnusedVariable(lines, workspaceRoot, usage));
    }
    allDiags.push(...checkDuplicateVariable(lines, workspaceRoot));
    allDiags.push(...checkUnsubscriptedOccurs(lines, workspaceRoot));
    allDiags.push(...checkAlphanumericInCompute(lines, workspaceRoot));
    allDiags.push(...checkMoveAlphaToNumeric(lines, workspaceRoot));
    allDiags.push(...checkMoveTruncation(lines, workspaceRoot));
    allDiags.push(...checkProgramIdFilename(lines, fileBaseName));

    // Ordina per riga
    allDiags.sort((a, b) => a.range.start.line - b.range.start.line);

    // Post-processing: restringe il range di ogni diagnostica al testo effettivo,
    // e aggiunge DiagnosticTag.Unnecessary per le regole unused
    const unusedRules = new Set(['unused-paragraph', 'unused-variable']);
    for (const diag of allDiags) {
        const lineIdx = diag.range.start.line;
        if (lineIdx >= 0 && lineIdx < lines.length) {
            const lineText = lines[lineIdx];
            // Se colStart/colEnd non erano stati specificati (range default 0..999)
            if (diag.range.start.character === 0 && diag.range.end.character >= 999) {
                // Se c'e' un nome simbolo, evidenzia solo quello
                if (diag._symbolName) {
                    const upperLine = lineText.toUpperCase();
                    const symUpper = diag._symbolName.toUpperCase();
                    const pos = upperLine.indexOf(symUpper);
                    if (pos >= 0) {
                        diag.range = new vscode.Range(
                            lineIdx, pos,
                            lineIdx, pos + symUpper.length
                        );
                    }
                } else {
                    // Restringe al primo/ultimo carattere non-spazio
                    const firstNonSpace = lineText.search(/\S/);
                    if (firstNonSpace >= 0) {
                        const endChar = lineText.trimEnd().length;
                        diag.range = new vscode.Range(
                            lineIdx, firstNonSpace,
                            lineIdx, endChar
                        );
                    }
                }
            }
        }
        if (unusedRules.has(diag.code)) {
            diag.tags = [vscode.DiagnosticTag.Unnecessary];
        }
    }

    // Filtra le diagnostiche soppresse dai commenti magici cobol-lens-disable*
    let result = allDiags;
    if (config.get('suppressions.enabled', true)) {
        const supp = computeSuppressions(lines);
        result = allDiags.filter(d => !supp.isSuppressed(d.range.start.line, String(d.code)));
    }

    // Ripristina il formato per sicurezza
    currentSourceFormat = 'fixed';

    return result;
}

module.exports = { runLinter, detectCopyFile, findEndStructureClosing, RULE_DEFAULT_SEVERITIES };
