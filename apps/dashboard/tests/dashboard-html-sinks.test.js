import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

/**
 * Mission 9, K — innerHTML audit regression test.
 *
 * The dashboard renders ledger, account and goal data through
 * `innerHTML` / `document.write` sinks. Every interpolated value in
 * those sinks must be escaped, a number, a constant, or the output
 * of a number/date formatter — otherwise a crafted record (for
 * example a flow id or a goal name imported from a statement) is a
 * stored markup-injection vector in the dashboard origin.
 *
 * How it works:
 * 1. Every `.js` file under apps/dashboard/ (not tests/) is scanned
 *    for sink statements (`.innerHTML =` / `+=`, `insertAdjacentHTML(`,
 *    `document.write(`, `.outerHTML =`). The statement is extracted
 *    with a small lexer that balances strings, template literals,
 *    comments and brackets.
 * 2. Every dynamic fragment of each statement — every `${...}`
 *    interpolation and every operand of a string-building `+` chain —
 *    is classified safe only if it is escape-wrapped, a number, a
 *    constant, a number/date formatter call, or a call to a verified
 *    escaping report renderer. A bare identifier is traced to its
 *    nearest preceding `const`/`let` assignment in the same file and
 *    that assignment is classified the same way (so `statusRows`,
 *    `priorityText` and friends are verified, not trusted).
 * 3. A small explicit allowlist covers the sites whose safety rests
 *    on a helper or a constant that this scanner cannot prove: the
 *    `options()` helpers (they escape value and label), `renderRow`
 *    (it escapes every field), `document.write(html)` (the output
 *    of `renderFinancialReportHtml`, which escapes every value), and
 *    loop variables over module-level constant arrays (CURRENCIES
 *    and the account/instrument/transaction/movement type lists).
 *    An allowlist entry is matched against the whitespace-free sink
 *    statement, so editing the statement drops it out of the list
 *    and fails the test until a human re-reviews it. Every entry
 *    must match at least one statement, so stale entries fail too.
 *
 * The total sink count is pinned as well: adding a sink — even a
 * safe one — fails the test until the count is updated after review.
 * That is deliberate. A new sink is a security-relevant change and
 * must be looked at, not silently absorbed.
 *
 * Proven: reverting the refreshFlows escape in
 * investment-drawdown-snapshot-workspace.js makes this test fail on
 * the unescaped flow id; restoring it makes it pass.
 */

const dashboardRoot = new URL('../', import.meta.url);

// Number/date formatters whose output contains no markup.
const SAFE_FORMATTERS = [
    'money', 'moneyPaise', 'percent', 'percentage', 'multiple', 'number',
    'formatTimestamp', 'formatDate', 'formatMoney', 'formatter.format'
];

// Report renderers verified (in the Mission 9 K audit) to escape every
// interpolated value before returning standalone HTML.
const SAFE_RENDERERS = [
    'renderFinancialReportHtml',
    'renderInvestmentDrawdownReportHtml',
    'renderInvestmentPeriodComparisonHtml',
    // Mission 10 E: escapes labels, explanations and reasons; figures via money/pct formatters.
    'renderPortfolioRiskHtml'
];

// file, whitespace-free snippet of the sink statement, reason.
// Keep this list short: prefer escaping the value over adding an entry.
const ALLOWLIST = [
    {
        file: 'family-setup.js',
        snippet: '=renderRow(item);',
        reason: 'renderRow builds the row in the same file and escapes every interpolated field.'
    },
    {
        file: 'investment-cash-workspace.js',
        snippet: '=options(items,label);',
        reason: 'options() escapes the value and the label.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'options(ledger.investmentAccounts,',
        reason: 'options() escapes the value and the label.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'options(linkedCashAccounts,',
        reason: 'options() escapes the value and the label.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'options(ledger.investmentAccounts.filter(',
        reason: 'Transfer destination select (Mission 9 seq-6/7); options() escapes the value and the label.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'options(ledger.investmentInstruments,',
        reason: 'options() escapes the value and the label.'
    },
    {
        file: 'investment-workspace.js',
        snippet: '=currencyOptions;',
        reason: 'Built from the module-level `currencies` constant (fixed ISO list).'
    },
    {
        file: 'app.js',
        snippet: 'document.write(html)',
        reason: 'html is the output of renderFinancialReportHtml, which escapes every interpolated value.'
    },
    {
        file: 'coverage-gap-workspace.js',
        snippet: 'document.write(generatedPackHtml)',
        reason: 'Phase 3 N5: generatedPackHtml is the server-composed WP30-16 print pack (@pfo/reports createPrintReportPack/renderPrintReportPackHtml), whose allowlist sanitiser strips scripts/handlers/remote assets and escapes cover/section metadata; the protection section HTML fed into it is the workspace renderer, which escapes every interpolated value. Preview uses the same string in a sandboxed iframe.'
    },
    {
        file: 'investment-allocation-workspace.js',
        snippet: 'CURRENCIES.map((value)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-concentration-workspace.js',
        snippet: 'CURRENCIES.map((value)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-drawdown-calendar-workspace.js',
        snippet: 'CURRENCIES.map((currency)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-drawdown-report-workspace.js',
        snippet: 'CURRENCIES.map((item)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-drawdown-snapshot-workspace.js',
        snippet: 'CURRENCIES.map((item)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-exposure-policy-workspace.js',
        snippet: 'CURRENCIES.map((item)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-exposure-workspace.js',
        snippet: 'CURRENCIES.map((currency)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-period-comparison-workspace.js',
        snippet: 'CURRENCIES.map((item)',
        reason: 'Loop variable over the module-level CURRENCIES constant.'
    },
    {
        file: 'investment-cash-workspace.js',
        snippet: 'movementTypes.map((type)',
        reason: 'Loop variable over the module-level movementTypes constant.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'accountTypes.map((type)',
        reason: 'Loop variable over the module-level accountTypes constant.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'instrumentTypes.map((type)',
        reason: 'Loop variable over the module-level instrumentTypes constant.'
    },
    {
        file: 'investment-workspace.js',
        snippet: 'transactionTypes.map((type)',
        reason: 'Loop variable over the module-level transactionTypes constant.'
    }
];

// 75 on the K base (fd955b45); 77 after Mission 9 seq-2..8 added the
// transfer-destination select and one further reviewed sink — every
// fragment in both is escaped or allowlisted above.
const EXPECTED_SINK_COUNT = 85; // +3 Mission 10 E portfolio-risk workspace sinks, reviewed; +2 WP30-07 smallcase/PPF/NPS workspace sinks (renderers escape every interpolated value), reviewed; +2 WP30-12-B coverage-gap workspace sinks (renderers escape every interpolated value), reviewed; +1 Phase 3 N5 coverage-gap print document.write of the server-sanitised print pack, allowlisted above, reviewed

function isQuote(ch) {
    return ch === "'" || ch === '"' || ch === '`';
}

// Extract every sink statement from a source file: the text from the
// sink operator to the terminating `;` at depth 0, balancing strings,
// template literals, comments and brackets.
function extractSinkStatements(source) {
    const sinks = [];
    const re = /(\.innerHTML\s*\+?=|insertAdjacentHTML\s*\(|document\.write\s*\(|\.outerHTML\s*\+?=)/g;
    let match;
    while ((match = re.exec(source)) !== null) {
        const start = match.index;
        let i = re.lastIndex;
        // A call-style sink (insertAdjacentHTML(, document.write() is
        // entered inside its opening paren; start one deep so the
        // closing paren does not end the statement early.
        let depth = match[0].endsWith('(') ? 1 : 0;
        let mode = null;
        const stack = [];
        let end = source.length;
        while (i < source.length) {
            const ch = source[i];
            const next = source[i + 1];
            if (mode === '//') { if (ch === '\n') mode = null; i += 1; continue; }
            if (mode === '/*') { if (ch === '*' && next === '/') { mode = null; i += 2; continue; } i += 1; continue; }
            if (mode === "'" || mode === '"') {
                if (ch === '\\') { i += 2; continue; }
                if (ch === mode) mode = null;
                i += 1; continue;
            }
            if (mode === '`') {
                if (ch === '\\') { i += 2; continue; }
                if (ch === '`') { mode = null; i += 1; continue; }
                if (ch === '$' && next === '{') { stack.push(depth); mode = null; depth += 1; i += 2; continue; }
                i += 1; continue;
            }
            if (ch === '/' && next === '/') { mode = '//'; i += 2; continue; }
            if (ch === '/' && next === '*') { mode = '/*'; i += 2; continue; }
            if (isQuote(ch)) { mode = ch; i += 1; continue; }
            if (ch === '(' || ch === '[' || ch === '{') { depth += 1; i += 1; continue; }
            if (ch === ')' || ch === ']' || ch === '}') {
                depth -= 1;
                if (depth < 0) { end = i; break; }
                if (stack.length && depth === stack[stack.length - 1]) {
                    stack.pop();
                    mode = '`';
                }
                i += 1; continue;
            }
            if (ch === ';' && depth === 0) { end = i + 1; break; }
            i += 1;
        }
        const line = source.slice(0, start).split('\n').length;
        sinks.push({ line, text: source.slice(start, end) });
    }
    return sinks;
}

// All `${...}` interpolations in a text, including ones nested inside
// other interpolations. Returns the raw expression inside each `${}`.
function collectInterpolations(text) {
    const found = [];
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (isQuote(ch)) {
            if (ch === '`') {
                // Walk the template literal; recurse into each ${}.
                let j = i + 1;
                let depth = 0;
                while (j < text.length) {
                    const c = text[j];
                    if (c === '\\') { j += 2; continue; }
                    if (c === '`' && depth === 0) break;
                    if (c === '$' && text[j + 1] === '{') {
                        const expr = readBalanced(text, j + 2);
                        if (expr !== null) {
                            found.push(expr.text);
                            // An interpolation inside an escapeHtml() /
                            // escape() argument is already escaped by
                            // that call; do not recurse into it.
                            if (!/^(escapeHtml|escape)\s*\(/.test(expr.text.trim())) {
                                found.push(...collectInterpolations(expr.text));
                            }
                            j = expr.end;
                            continue;
                        }
                    }
                    if (c === '{') depth += 1;
                    if (c === '}') depth -= 1;
                    j += 1;
                }
                i = j + 1;
                continue;
            }
            // Skip a single/double-quoted literal.
            let j = i + 1;
            while (j < text.length && text[j] !== ch) { if (text[j] === '\\') j += 1; j += 1; }
            i = j + 1;
            continue;
        }
        i += 1;
    }
    return found;
}

// Read a `{...}`-balanced expression starting just after `${`.
// Returns { text, end } where end is the index just past the `}`.
function readBalanced(text, start) {
    let depth = 1;
    let i = start;
    let mode = null;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (mode === '//') { if (ch === '\n') mode = null; i += 1; continue; }
        if (mode === '/*') { if (ch === '*' && next === '/') { mode = null; i += 2; continue; } i += 1; continue; }
        if (mode === "'" || mode === '"') {
            if (ch === '\\') { i += 2; continue; }
            if (ch === mode) mode = null;
            i += 1; continue;
        }
        if (mode === '`') {
            if (ch === '\\') { i += 2; continue; }
            if (ch === '`') { mode = null; i += 1; continue; }
            if (ch === '$' && next === '{') { depth += 1; i += 2; continue; }
            if (ch === '}') { depth -= 1; if (depth === 0) return { text: text.slice(start, i), end: i + 1 }; i += 1; continue; }
            i += 1; continue;
        }
        if (ch === '/' && next === '/') { mode = '//'; i += 2; continue; }
        if (ch === '/' && next === '*') { mode = '/*'; i += 2; continue; }
        if (isQuote(ch)) { mode = ch; i += 1; continue; }
        if (ch === '{') depth += 1;
        if (ch === '}') {
            depth -= 1;
            if (depth === 0) return { text: text.slice(start, i), end: i + 1 };
        }
        i += 1;
    }
    return null;
}

// Ranges of `const|let|var NAME = ...;` declarations inside a
// statement. A declaration does not output anything: its value only
// reaches the page through its uses, which the classifier checks
// separately (tracing a bare identifier to its assignment, or
// recognising the escape() call at the use site). Scanning the
// declaration's own `+` operands as if they were output would flag
// values that are escaped at their use — for example the `scope`
// binding in investment-drawdown-calendar-workspace.js, which is
// built from an account lookup and rendered only as escapeHtml(scope).
function declarationRanges(text) {
    const ranges = [];
    const re = /\b(?:const|let|var)\s+[\w$]+\s*=/g;
    let match;
    while ((match = re.exec(text)) !== null) {
        let i = re.lastIndex;
        let depth = 0;
        let mode = null;
        let end = text.length;
        while (i < text.length) {
            const ch = text[i];
            const next = text[i + 1];
            if (mode === '//') { if (ch === '\n') mode = null; i += 1; continue; }
            if (mode === '/*') { if (ch === '*' && next === '/') { mode = null; i += 2; continue; } i += 1; continue; }
            if (mode === "'" || mode === '"') {
                if (ch === '\\') { i += 2; continue; }
                if (ch === mode) mode = null;
                i += 1; continue;
            }
            if (mode === '`') {
                if (ch === '\\') { i += 2; continue; }
                if (ch === '`') { mode = null; i += 1; continue; }
                if (ch === '$' && next === '{') {
                    const expr = readBalanced(text, i + 2);
                    if (expr !== null) { i = expr.end; continue; }
                }
                i += 1; continue;
            }
            if (ch === '/' && next === '/') { mode = '//'; i += 2; continue; }
            if (ch === '/' && next === '*') { mode = '/*'; i += 2; continue; }
            if (isQuote(ch)) { mode = ch; i += 1; continue; }
            if (ch === '(' || ch === '[' || ch === '{') depth += 1;
            if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
            if (ch === ';' && depth === 0) { end = i + 1; break; }
            i += 1;
        }
        ranges.push([match.index, end]);
    }
    return ranges;
}

// Operands of string-building `+` chains: for every `+` in code
// (not inside a literal or comment), the expressions on either side.
// Literals are dropped by the caller; what remains is dynamic.
// `skipRanges` (from declarationRanges) excludes `+` operators that
// only build a local binding, not page output.
function collectConcatOperands(text, skipRanges = []) {
    const operands = [];
    let i = 0;
    let mode = null;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (mode === '//') { if (ch === '\n') mode = null; i += 1; continue; }
        if (mode === '/*') { if (ch === '*' && next === '/') { mode = null; i += 2; continue; } i += 1; continue; }
        if (mode === "'" || mode === '"') {
            if (ch === '\\') { i += 2; continue; }
            if (ch === mode) mode = null;
            i += 1; continue;
        }
        if (mode === '`') {
            if (ch === '\\') { i += 2; continue; }
            if (ch === '`') { mode = null; i += 1; continue; }
            if (ch === '$' && next === '{') {
                const expr = readBalanced(text, i + 2);
                if (expr !== null) { i = expr.end; continue; }
            }
            i += 1; continue;
        }
        if (ch === '/' && next === '/') { mode = '//'; i += 2; continue; }
        if (ch === '/' && next === '*') { mode = '/*'; i += 2; continue; }
        if (isQuote(ch)) { mode = ch; i += 1; continue; }
        if (ch === '+' && next !== '+' && next !== '=' && text[i - 1] !== '+'
            && !skipRanges.some(([from, to]) => i >= from && i < to)) {
            const left = readOperandBackward(text, i - 1);
            const right = readOperandForward(text, i + 1);
            if (left) operands.push(left);
            if (right) operands.push(right);
        }
        i += 1;
    }
    return [...new Set(operands)];
}

function isLiteralStart(text, index) {
    return index >= 0 && index < text.length && isQuote(text[index]);
}

// Scan backward from `index` to the start of the operand ending there.
function readOperandBackward(text, index) {
    let i = index;
    while (i >= 0 && /\s/.test(text[i])) i -= 1;
    if (i < 0) return null;
    if (isLiteralStart(text, i)) return null;
    let depth = 0;
    let end = i + 1;
    while (i >= 0) {
        const ch = text[i];
        if (isQuote(ch)) {
            // Skip the literal backward.
            const quote = ch;
            let j = i - 1;
            while (j >= 0 && !(text[j] === quote && text[j - 1] !== '\\')) j -= 1;
            if (depth === 0) return null;
            i = j - 1;
            continue;
        }
        if (ch === ')' || ch === ']' || ch === '}') depth += 1;
        if (ch === '(' || ch === '[' || ch === '{') {
            depth -= 1;
            if (depth < 0) return text.slice(i + 1, end).trim();
        }
        if (depth === 0 && (ch === '+' || ch === ';' || ch === ',' || ch === '=' || ch === '?' || ch === ':')) {
            return text.slice(i + 1, end).trim();
        }
        i -= 1;
    }
    return text.slice(0, end).trim();
}

// Scan forward from `index` to the end of the operand starting there.
function readOperandForward(text, index) {
    let i = index;
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) return null;
    if (isLiteralStart(text, i)) return null;
    let depth = 0;
    const start = i;
    let mode = null;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (mode === '//') { if (ch === '\n') mode = null; i += 1; continue; }
        if (mode === '/*') { if (ch === '*' && next === '/') { mode = null; i += 2; continue; } i += 1; continue; }
        if (mode === "'" || mode === '"') {
            if (ch === '\\') { i += 2; continue; }
            if (ch === mode) mode = null;
            i += 1; continue;
        }
        if (mode === '`') {
            if (ch === '\\') { i += 2; continue; }
            if (ch === '`') { mode = null; i += 1; continue; }
            if (ch === '$' && next === '{') {
                const expr = readBalanced(text, i + 2);
                if (expr !== null) { i = expr.end; continue; }
            }
            i += 1; continue;
        }
        if (ch === '/' && next === '/') { mode = '//'; i += 2; continue; }
        if (ch === '/' && next === '*') { mode = '/*'; i += 2; continue; }
        if (isQuote(ch)) { mode = ch; i += 1; continue; }
        if (ch === '(' || ch === '[' || ch === '{') depth += 1;
        if (ch === ')' || ch === ']' || ch === '}') {
            if (depth === 0) return text.slice(start, i).trim();
            depth -= 1;
        }
        if (depth === 0 && (ch === '+' || ch === ';' || ch === ',' || ch === '?' || ch === ':')) {
            return text.slice(start, i).trim();
        }
        i += 1;
    }
    return text.slice(start).trim();
}

function stripOuterParens(expr) {
    let text = expr.trim();
    while (text.startsWith('(') && text.endsWith(')')) {
        // Only strip when the outer pair really balances the whole text.
        let depth = 0;
        let balanced = true;
        for (let i = 0; i < text.length; i += 1) {
            if (text[i] === '(') depth += 1;
            if (text[i] === ')') {
                depth -= 1;
                if (depth === 0 && i !== text.length - 1) { balanced = false; break; }
            }
        }
        if (!balanced || depth !== 0) break;
        text = text.slice(1, -1).trim();
    }
    return text;
}

// Find a top-level `?` (a ternary, not `?.` or `??`) and its matching `:`.
function splitTernary(expr) {
    let depth = 0;
    let mode = null;
    let question = -1;
    for (let i = 0; i < expr.length; i += 1) {
        const ch = expr[i];
        const next = expr[i + 1];
        if (mode === "'" || mode === '"') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === mode) mode = null;
            continue;
        }
        if (mode === '`') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === '`') mode = null;
            continue;
        }
        if (isQuote(ch)) { mode = ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') depth += 1;
        if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
        if (depth !== 0) continue;
        if (ch === '?' && next !== '?' && next !== '.' && expr[i - 1] !== '?') { question = i; break; }
    }
    if (question < 0) return null;
    depth = 0;
    mode = null;
    for (let i = question + 1; i < expr.length; i += 1) {
        const ch = expr[i];
        const next = expr[i + 1];
        if (mode === "'" || mode === '"') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === mode) mode = null;
            continue;
        }
        if (mode === '`') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === '`') mode = null;
            continue;
        }
        if (isQuote(ch)) { mode = ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') depth += 1;
        if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
        if (depth === 0 && ch === ':' && next !== ':') {
            return { then: expr.slice(question + 1, i), otherwise: expr.slice(i + 1) };
        }
    }
    return null;
}

// Find a top-level `+` (a string concat, not `++` or `+=`) and split
// the expression into its operands.
function splitConcat(expr) {
    const parts = [];
    let depth = 0;
    let mode = null;
    let start = 0;
    for (let i = 0; i < expr.length; i += 1) {
        const ch = expr[i];
        const next = expr[i + 1];
        if (mode === "'" || mode === '"') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === mode) mode = null;
            continue;
        }
        if (mode === '`') {
            if (ch === '\\') { i += 1; continue; }
            if (ch === '`') mode = null;
            if (ch === '$' && next === '{') {
                const inner = readBalanced(expr, i + 2);
                if (inner !== null) { i = inner.end - 1; continue; }
            }
            continue;
        }
        if (isQuote(ch)) { mode = ch; continue; }
        if (ch === '(' || ch === '[' || ch === '{') depth += 1;
        if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
        if (depth === 0 && ch === '+' && next !== '+' && next !== '=' && expr[i - 1] !== '+') {
            parts.push(expr.slice(start, i));
            start = i + 1;
        }
    }
    if (parts.length === 0) return null;
    parts.push(expr.slice(start));
    return parts;
}

function isStringLiteral(text) {
    return /^'([^'\\]|\\.)*'$/.test(text) || /^"([^"\\]|\\.)*"$/.test(text);
}

function isNumberLiteral(text) {
    return /^-?\d+(\.\d+)?$/.test(text);
}

function isNumeric(expr) {
    const text = expr.trim();
    if (isNumberLiteral(text)) return true;
    if (/^Math\./.test(text)) return true;
    if (/^new Intl\./.test(text)) return true;
    if (/\.toFixed\s*\(/.test(text)) return true;
    if (/^(Number|parseInt|parseFloat)\s*\(/.test(text)) return true;
    // A member access ending in one of these names is a number by the
    // validated models (paise amounts, counts, versions, day counts,
    // percentages), not markup.
    const member = /^[\w$]+(?:\.[\w$]+|\?\.\w+|\[\d+\])*\.(length|version|daysRemaining|progressPercent|amount|count|observationCount|flowBoundaryCount|calendarVersion|index)$/;
    if (member.test(text)) return true;
    // Any property ending in Count is a count.
    return /\.[\w$]*Count$/.test(text);
}

// The nearest preceding `const|let|var NAME = <expr>;` in the same
// file before the sink line, with the assignment expression extracted.
function findAssignment(source, name, beforeLine) {
    const lines = source.split('\n');
    const re = new RegExp(`^\\s*(?:const|let|var)\\s+${name}\\s*=`);
    for (let line = beforeLine - 1; line >= 0; line -= 1) {
        if (!re.test(lines[line])) continue;
        const start = source.split('\n').slice(0, line).join('\n').length + (line === 0 ? 0 : 1);
        const equals = source.indexOf('=', start);
        // Extract to the terminating `;` at depth 0.
        let i = equals + 1;
        let depth = 0;
        let mode = null;
        while (i < source.length) {
            const ch = source[i];
            const next = source[i + 1];
            if (mode === '//') { if (ch === '\n') mode = null; i += 1; continue; }
            if (mode === '/*') { if (ch === '*' && next === '/') { mode = null; i += 2; continue; } i += 1; continue; }
            if (mode === "'" || mode === '"') {
                if (ch === '\\') { i += 2; continue; }
                if (ch === mode) mode = null;
                i += 1; continue;
            }
            if (mode === '`') {
                if (ch === '\\') { i += 2; continue; }
                if (ch === '`') { mode = null; i += 1; continue; }
                if (ch === '$' && next === '{') {
                    const inner = readBalanced(source, i + 2);
                    if (inner !== null) { i = inner.end; continue; }
                }
                i += 1; continue;
            }
            if (ch === '/' && next === '/') { mode = '//'; i += 2; continue; }
            if (ch === '/' && next === '*') { mode = '/*'; i += 2; continue; }
            if (isQuote(ch)) { mode = ch; i += 1; continue; }
            if (ch === '(' || ch === '[' || ch === '{') depth += 1;
            if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
            if (ch === ';' && depth === 0) return source.slice(equals + 1, i).trim();
            i += 1;
        }
        return null;
    }
    return null;
}

function isSafe(expr, context) {
    const { source, sinkLine, depth, visited } = context;
    const text = stripOuterParens(expr);
    if (!text) return false;
    if (isStringLiteral(text) || isNumberLiteral(text)) return true;
    if (text.startsWith('`') && text.endsWith('`')) {
        const inner = collectInterpolations(text);
        return inner.every((fragment) => isSafe(fragment, context));
    }
    const ternary = splitTernary(text);
    if (ternary) {
        return isSafe(ternary.then, context) && isSafe(ternary.otherwise, context);
    }
    const concat = splitConcat(text);
    if (concat) {
        return concat.every((part) => isSafe(part, context));
    }
    if (/^(escapeHtml|escape)\s*\(/.test(text)) return true;
    if (text.includes(".replaceAll('&', '&amp;')") && text.includes(".replaceAll('<', '&lt;')")) return true;
    if (isNumeric(text)) return true;
    for (const name of SAFE_FORMATTERS) {
        if (new RegExp(`^${name.replace('.', '\\.')}\\s*\\(`).test(text)) return true;
    }
    for (const name of SAFE_RENDERERS) {
        if (new RegExp(`^${name}\\s*\\(`).test(text)) return true;
    }
    const bare = /^[A-Za-z_$][\w$]*$/.exec(text);
    if (bare) {
        if (depth >= 3 || visited.has(bare[0])) return false;
        const assignment = findAssignment(source, bare[0], sinkLine);
        if (assignment === null) return false;
        return isSafe(assignment, {
            source, sinkLine, depth: depth + 1,
            visited: new Set([...visited, bare[0]])
        });
    }
    // Anything else with inner fragments (a .map().join('') builder, a
    // parenthesised expression) is safe only when every inner fragment
    // is safe. With no inner fragments at all, it is not provably safe.
    const inner = [
        ...collectInterpolations(text),
        ...collectConcatOperands(text)
    ];
    if (inner.length === 0) return false;
    return inner.every((fragment) => isSafe(fragment, context));
}

function fragmentsOf(statement) {
    const raw = [
        ...collectInterpolations(statement),
        ...collectConcatOperands(statement, declarationRanges(statement))
    ];
    return [...new Set(raw.map((fragment) => fragment.trim()).filter(Boolean))];
}

describe('dashboard html sinks (Mission 9, K)', () => {
    it('escapes every dynamic fragment in every innerHTML/document.write sink', async () => {
        const entries = await readdir(dashboardRoot, { withFileTypes: true });
        const files = entries
            .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
            .map((entry) => entry.name)
            .sort();
        const failures = [];
        const matchedAllowlist = new Set();
        let sinkCount = 0;
        for (const file of files) {
            const source = await readFile(new URL(file, dashboardRoot), 'utf8');
            const sinks = extractSinkStatements(source);
            sinkCount += sinks.length;
            for (const sink of sinks) {
                const compact = sink.text.replace(/\s+/g, '');
                const entry = ALLOWLIST.find(
                    (item) => item.file === file && compact.includes(item.snippet.replace(/\s+/g, ''))
                );
                if (entry) {
                    matchedAllowlist.add(`${entry.file}:${entry.snippet}`);
                    continue;
                }
                for (const fragment of fragmentsOf(sink.text)) {
                    if (!isSafe(fragment, { source, sinkLine: sink.line, depth: 0, visited: new Set() })) {
                        failures.push(`${file}:${sink.line}: unescaped fragment ${JSON.stringify(fragment)} in ${JSON.stringify(sink.text.slice(0, 160))}`);
                    }
                }
            }
        }
        const stale = ALLOWLIST
            .map((item) => `${item.file}:${item.snippet}`)
            .filter((key) => !matchedAllowlist.has(key));
        expect(
            failures,
            'Unescaped interpolations in innerHTML/document.write sinks. Escape the value, or — only when the safety rests on a helper or constant this scanner cannot prove — add a reviewed allowlist entry with the reason.'
        ).toEqual([]);
        expect(
            stale,
            'Allowlist entries that match no sink statement. The statement changed or was removed; re-review it and update the allowlist.'
        ).toEqual([]);
        expect(
            sinkCount,
            `Expected ${EXPECTED_SINK_COUNT} html sinks; found ${sinkCount}. A sink was added or removed — review it (escape every dynamic fragment, or add a reviewed allowlist entry) and update the count.`
        ).toBe(EXPECTED_SINK_COUNT);
    });
});
