
// =====================================================
// SPMS - DAILY SUPPLIER SHEET
// v4: Run ALTER COLUMN total_amount TYPE NUMERIC (without precision/scale) before importing.
// TRAM remains TEXT.
// File: js/daily-supplier-sheet.js
// V3: TRAM accepts general text; only TOTAL AMOUNT is numeric.
// =====================================================

(() => {

'use strict';

// =====================================================
// CONFIGURATION
// =====================================================

const COLUMNS = [
    ['agency_ref_no', 'AGENCY REF.NO(LPO)'],
    ['profile_no', 'Profile #'],
    ['tboh_confirmation_no', 'TBOH CONFIRMATION NO.'],
    ['lead_pax_name', 'LEAD PAX NAME'],
    ['supplier', 'Supplier'],
    ['agents', 'Agents'],
    ['total_amount', 'TOTAL AMOUNT'],
    ['tram', 'TRAM'],
    ['account_remarks', 'Account Remarks']
];

const TABLE = 'spms_daily_supplier_sheet';

const EXPIRY_KEY = 'spms_session_expiry';

const PAGE_SIZE = 100;
const MAX_IMPORT = 1000;
const MAX_RESULTS = 20000;
const MAX_NUMBERS = 2000;

const db = window.spmsSupabase;

const $ = id => document.getElementById(id);

const text = value => String(value ?? '').trim();

const esc = value => String(value ?? '').replace(
    /[&<>"']/g,
    c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c])
);

const normalHeader = value => text(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

let user = null;
let timer = null;
let leaving = false;
let busy = false;
let cancelConfirmation = null;

let pending = [];
let rows = [];

let total = 0;
let offset = 0;

let filters = {
    numbers: [],
    query: ''
};

const selected = new Map();


// =====================================================
// NOTIFICATION SYSTEM
// =====================================================

function message(value, type = 'info') {

    $('message').textContent = value;

    $('message').dataset.type = type;

    $('message').hidden = !value;
}


// =====================================================
// SESSION EXPIRATION
// =====================================================

function expiry() {

    try {

        const s = JSON.parse(
            localStorage.getItem(EXPIRY_KEY)
        );

        return s?.userId === user?.id &&
            Number.isFinite(s.expiresAt)
                ? s.expiresAt
                : 0;

    } catch {

        return 0;
    }
}


function conceal() {

    if (cancelConfirmation) cancelConfirmation();

    clearTimeout(timer);

    $('app').hidden = true;

    $('gate').hidden = false;

    rows = [];
    pending = [];

    selected.clear();

    $('body').replaceChildren();

    $('previewBody').replaceChildren();

    [
        'paste',
        'numbers',
        'query',
        'remarks',
        'file'
    ].forEach(id => {

        $(id).value = '';
    });
}


// =====================================================
// LOGOUT
// =====================================================

async function exitSession(expired, signOut = true) {

    if (leaving) return;

    leaving = true;

    conceal();

    $('gateText').textContent = expired

        ? 'Your 24-hour session has expired. Please log in again.'

        : 'Signing out...';


    if (signOut) {

        // Prevent another account's new session
        // from being invalidated by this browser tab.

        const sameAccount = (() => {

            try {

                const s = JSON.parse(
                    localStorage.getItem(EXPIRY_KEY)
                );

                return !s || s.userId === user?.id;

            } catch {

                return true;
            }

        })();


        if (sameAccount) {

            localStorage.removeItem(EXPIRY_KEY);

            try {

                const { error } = await db.auth.signOut({
                    scope: 'local'
                });

                if (error) throw error;

            } catch (err) {

                console.error(
                    'SPMS sign-out failed:',
                    err
                );
            }
        }
    }


    if (expired) {

        alert(
            'Your 24-hour session has expired. ' +
            'Please log in again.'
        );
    }

    location.replace('index.html');
}


// =====================================================
// SESSION VALIDATION
// =====================================================

function requireSession() {

    if (!user || leaving) {

        throw new Error(
            'Please log in through SPMS.'
        );
    }

    if (Date.now() >= expiry()) {

        void exitSession(true);

        throw new Error('Session expired.');
    }
}


function scheduleExpiry() {

    clearTimeout(timer);

    if (!user || leaving) return;

    if (Date.now() >= expiry()) {

        void exitSession(true);

        return;
    }

    timer = setTimeout(
        scheduleExpiry,
        Math.min(
            expiry() - Date.now(),
            2147483647
        )
    );
}


window.addEventListener(
    'focus',
    scheduleExpiry
);


window.addEventListener(
    'pageshow',
    scheduleExpiry
);


document.addEventListener(
    'visibilitychange',
    () => {

        if (!document.hidden) {

            scheduleExpiry();
        }
    }
);


// Synchronize logout across browser tabs.

window.addEventListener('storage', e => {

    if (
        (
            e.key === EXPIRY_KEY ||
            e.key === null
        ) &&
        user &&
        !leaving
    ) {

        if (!e.newValue) {

            void exitSession(false, false);

        } else {

            scheduleExpiry();
        }
    }
});


// =====================================================
// PROTECTED ACTION HANDLER
// =====================================================

function errorText(err) {
    return [err?.message || String(err), err?.code && `Code: ${err.code}`,
        err?.details, err?.hint].filter(Boolean).join(' | ');
}

// The dialog is attached to body, outside the inert content area.
// This does not depend on browser confirm() popups.
function confirmAction(question, label = 'Confirm') {
    return new Promise((resolve, reject) => {
        const dialog = document.createElement('dialog');
        dialog.style.cssText = 'width:min(440px,calc(100% - 32px));padding:24px;border:1px solid #e8ded5;border-radius:14px;background:#fffdf9;color:#29282b;font:inherit;box-shadow:0 20px 60px #0005';
        const heading = document.createElement('h2');
        heading.textContent = 'Confirm action';
        heading.style.cssText = 'color:#49202f;font-size:20px;margin:0 0 12px';
        const description = document.createElement('p');
        description.textContent = question;
        description.style.cssText = 'margin:0 0 20px;white-space:pre-wrap';
        const controls = document.createElement('div');
        controls.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn';
        cancel.textContent = 'Cancel';
        const accept = document.createElement('button');
        accept.type = 'button';
        accept.className = 'btn primary';
        accept.textContent = label;
        controls.append(cancel, accept);
        dialog.append(heading, description, controls);
        let finished = false;
        const finish = approved => {
            if (finished) return;
            finished = true;
            cancelConfirmation = null;
            if (dialog.open) dialog.close();
            dialog.remove();
            resolve(approved);
        };
        cancelConfirmation = () => finish(false);
        cancel.onclick = () => finish(false);
        accept.onclick = () => finish(true);
        dialog.addEventListener('cancel', e => {
            e.preventDefault();
            finish(false);
        });
        dialog.addEventListener('close', () => finish(false));
        document.body.append(dialog);
        try {
            dialog.showModal();
            cancel.focus();
        } catch (err) {
            cancelConfirmation = null;
            dialog.remove();
            reject(err);
        }
    });
}

async function action(fn) {
    if (busy || leaving) return;
    busy = true;
    const content = document.querySelector('.content');
    try {
        if (content) content.inert = true;
        updateControls();
        message('');
        requireSession();
        await fn();
    } catch (err) {
        console.error('[SPMS Daily Supplier Sheet]', err);
        if (!leaving) {
            message(errorText(err), 'error');
            $('message').scrollIntoView({block: 'nearest'});
        }
    } finally {
        busy = false;
        if (content) content.inert = false;
        if (!leaving) updateControls();
    }
}


// =====================================================
// EXCEL LIBRARY VALIDATION
// =====================================================

function needXlsx() {

    if (!window.XLSX) {

        throw new Error(
            'Excel library did not load. ' +
            'Check your internet connection and reload.'
        );
    }

    return window.XLSX;
}


// =====================================================
// CSV / EXCEL PASTE PARSER
// Supports quoted cells and embedded line breaks.
// =====================================================

function parseDelimited(input) {

    const source = String(input)
        .replace(/^\uFEFF/, '');

    const firstLine = source.split(/\r?\n/, 1)[0];

    const delimiter = firstLine.includes('\t')
        ? '\t'
        : ',';

    const out = [];

    let row = [];
    let cell = '';
    let quoted = false;


    for (let i = 0; i < source.length; i++) {

        const c = source[i];


        if (quoted) {

            if (
                c === '"' &&
                source[i + 1] === '"'
            ) {

                cell += '"';

                i++;

            } else if (c === '"') {

                quoted = false;

            } else {

                cell += c;
            }

        } else if (
            c === '"' &&
            cell === ''
        ) {

            quoted = true;

        } else if (c === delimiter) {

            row.push(cell);

            cell = '';

        } else if (
            c === '\r' ||
            c === '\n'
        ) {

            if (
                c === '\r' &&
                source[i + 1] === '\n'
            ) {

                i++;
            }

            row.push(cell);

            out.push(row);

            row = [];

            cell = '';

        } else {

            cell += c;
        }
    }


    if (quoted) {

        throw new Error(
            'An uploaded row has an unclosed quotation mark.'
        );
    }


    if (row.length || cell !== '') {

        row.push(cell);

        out.push(row);
    }

    return out;
}


// =====================================================
// AMOUNT VALIDATION
// =====================================================

function parseAmount(value, label, line) {
    const original = text(value);
    let s = original;
    if (!s) return null;

    // Accounting-style negatives, grouped thousands and arbitrary decimals.
    if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1).trim();
    s = s.replace(/^\u2212/, '-');
    const invalid = () => new Error(
        `Row ${line}: ${label} has invalid numeric value ${JSON.stringify(original)}. ` +
        'Use a numeric amount or leave the cell blank.'
    );
    if (!/^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) {
        throw invalid();
    }
    s = s.replace(/,/g, '');
    // Expand scientific notation using strings, not floating-point arithmetic.
    const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!match) throw invalid();
    const [, sign, whole, fraction = '', exponent = '0'] = match;
    const e = Number(exponent);
    if (!Number.isSafeInteger(e) || Math.abs(e) > 1000 || whole.length + fraction.length > 1000) {
        throw new Error(`Row ${line}: ${label} is too large to import safely.`);
    }
    const digits = whole + fraction;
    const point = whole.length + e;
    let decimal;
    if (point <= 0) decimal = '0.' + '0'.repeat(-point) + digits;
    else if (point >= digits.length) decimal = digits + '0'.repeat(point - digits.length);
    else decimal = digits.slice(0, point) + '.' + digits.slice(point);
    let [integer, decimals] = decimal.split('.');
    integer = integer.replace(/^0+(?=\d)/, '') || '0';
    const result = integer + (decimals ? '.' + decimals : '');
    return (sign === '-' ? '-' : '') + result;
}


// =====================================================
// PREPARE BULK UPLOAD RECORDS
// =====================================================

function prepareRows(matrix) {

    const data = matrix

        .map((r, i) => ({
            r,
            line: i + 1
        }))

        .filter(x =>
            x.r.some(c => text(c) !== '')
        );


    if (!data.length) {

        throw new Error(
            'No spreadsheet data was found.'
        );
    }


    const header = data[0].r.map(normalHeader);


    const positions = COLUMNS.map(
        ([, label]) =>
            header.indexOf(normalHeader(label))
    );


    const missing = COLUMNS

        .filter((_, i) => positions[i] < 0)

        .map(([, label]) => label);


    if (missing.length) {

        throw new Error(
            'Missing column headers: ' +
            missing.join(', ') +
            '. Use the Excel template.'
        );
    }


    for (const [, label] of COLUMNS) {

        if (
            header.filter(
                v => v === normalHeader(label)
            ).length > 1
        ) {

            throw new Error(
                'Duplicate column header: ' + label
            );
        }
    }


    if (data.length - 1 > MAX_IMPORT) {

        throw new Error(
            `Maximum ${MAX_IMPORT} rows per import. ` +
            `Split your file into smaller batches.`
        );
    }


    if (data.length === 1) {

        throw new Error(
            'The file contains headers but no records.'
        );
    }


    const result = [];

    const errors = [];


    for (const { r, line } of data.slice(1)) {

        try {

            const record = {};


            COLUMNS.forEach(([key, label], i) => {

                record[key] =

                    key === 'total_amount'

                        ? parseAmount(
                            r[positions[i]],
                            label,
                            line
                        )

                        : text(r[positions[i]]);
            });


            if (!record.tboh_confirmation_no) {

                throw new Error(
                    `Row ${line}: ` +
                    `TBOH CONFIRMATION NO. is required.`
                );
            }


            result.push(record);

        } catch (err) {

            errors.push(err.message);
        }
    }


    if (errors.length) {

        throw new Error(

            errors.slice(0, 12).join('\n') +

            (
                errors.length > 12

                    ? `\n...and ${errors.length - 12} more invalid rows.`

                    : ''
            ) +

            '\nNothing has been imported.'
        );
    }

    return result;
}


// =====================================================
// GENERATE TABLE HEADERS
// =====================================================

function headers(withCheckbox = false) {

    return '<tr>' +

        (
            withCheckbox

                ? `<th>
                    <input
                        id="pageCheck"
                        type="checkbox"
                        aria-label="Select current page"
                    >
                   </th>`

                : ''
        ) +

        COLUMNS.map(
            ([, label]) =>

                `<th scope="col">
                    ${esc(label)}
                 </th>`

        ).join('') +

        '</tr>';
}


// =====================================================
// GENERATE TABLE CELLS
// =====================================================

function cellHtml(row) {

    return COLUMNS.map(([key]) =>

        `<td class="${
            key === 'account_remarks'

                ? 'remarks'

                : key === 'total_amount'

                    ? 'amount'

                    : ''
        }">

            ${esc(row[key])}

        </td>`

    ).join('');
}


// =====================================================
// SHOW UPLOAD PREVIEW
// =====================================================

function showPreview() {

    $('pending').textContent = pending.length;

    $('previewWrap').hidden = !pending.length;

    $('previewHead').innerHTML = headers();


    $('previewBody').innerHTML = pending

        .slice(0, 10)

        .map(r =>

            `<tr>
                ${cellHtml(r)}
             </tr>`

        ).join('');


    $('previewInfo').textContent = pending.length

        ? `${pending.length} valid rows ready. ` +
          `Showing first ${Math.min(10, pending.length)}. ` +
          `Imports append new records.`

        : '';


    updateControls();
}


// =====================================================
// READ EXCEL / CSV / PASTED DATA
// =====================================================

async function previewImport() {

    pending = [];

    showPreview();


    const file = $('file').files[0];

    const paste = $('paste').value;


    if (file && paste.trim()) {

        throw new Error(
            'Use either a file or pasted rows, not both.'
        );
    }


    let matrix;


    if (file) {

        if (file.size > 10 * 1024 * 1024) {

            throw new Error(
                'File exceeds 10 MB. Split the upload.'
            );
        }


        if (/\.(csv|tsv)$/i.test(file.name)) {

            matrix = parseDelimited(
                await file.text()
            );

        } else {

            if (!/\.xlsx?$/i.test(file.name)) {

                throw new Error(
                    'Choose an XLSX, XLS or CSV file.'
                );
            }


            const X = needXlsx();


            const wb = X.read(
                await file.arrayBuffer(),
                {
                    type: 'array'
                }
            );


            if (!wb.SheetNames.length) {

                throw new Error(
                    'Workbook contains no worksheets.'
                );
            }


            const sheet = wb.Sheets[wb.SheetNames[0]];
            const options = { header: 1, defval: '', blankrows: true };
            matrix = X.utils.sheet_to_json(sheet, {...options, raw: false});
            const rawMatrix = X.utils.sheet_to_json(sheet, {...options, raw: true});
            const headerIndex = matrix.findIndex(r => r.some(c => text(c) !== ''));
            const amountIndex = headerIndex < 0 ? -1 : matrix[headerIndex]
                .map(normalHeader).indexOf(normalHeader('TOTAL AMOUNT'));
            if (amountIndex >= 0) {
                for (let i = headerIndex + 1; i < matrix.length; i++) {
                    const rawAmount = rawMatrix[i]?.[amountIndex];
                    if (typeof rawAmount === 'number' && Number.isFinite(rawAmount)) {
                        matrix[i][amountIndex] = String(rawAmount);
                    }
                }
            }
        }

    } else if (paste.trim()) {

        matrix = parseDelimited(paste);

    } else {

        throw new Error(
            'Choose a spreadsheet or paste rows first.'
        );
    }


    requireSession();

    pending = prepareRows(matrix);

    showPreview();


    message(
        `${pending.length} rows validated. ` +
        `Review the preview and click Import rows.`,
        'success'
    );
}


// =====================================================
// BULK IMPORT INTO SUPABASE
// =====================================================

async function importRows() {
    // Always validate the current file or pasted data before saving.
    await previewImport();
    if (!pending.length) throw new Error('No valid records available to import.');
    const payload = pending.map(r => ({...r}));
    const count = payload.length;
    const approved = await confirmAction(
        `Import ${count} row(s)? This appends new records. Duplicate confirmation numbers are allowed.`,
        'Import rows'
    );
    if (leaving) return;
    if (!approved) {
        message('Import cancelled. Your validated data is still available.');
        return;
    }
    requireSession();
    message(`Uploading ${count} row(s) to Supabase...`);
    $('previewInfo').textContent = `Uploading ${count} row(s)...`;
    const button = $('import');
    const originalLabel = button.textContent;
    button.textContent = 'Uploading...';
    try {
        // Preserve the existing single atomic insert. Do not retry automatically.
        try {
            const { error } = await db.from(TABLE).insert(payload);
            if (error) throw error;
        } catch (err) {
            if (!leaving) $('previewInfo').textContent = 'Upload not confirmed. Check the message above before retrying.';
            throw new Error('Import not confirmed: ' + errorText(err) +
                '. If the connection failed, check the database before retrying to avoid duplicates.');
        }
        // Clear the source immediately after a confirmed insert, even if refresh fails.
        pending = [];
        if (leaving) return;
        $('paste').value = '';
        $('file').value = '';
        showPreview();
        message(`${count} row(s) imported successfully. Current search filters are retained.`, 'success');
        try {
            requireSession();
            await loadPage(0);
            if (!leaving) {
                message(`${count} row(s) imported successfully. ${total} record(s) match the current filters.`, 'success');
            }
        } catch (err) {
            if (!leaving) message(`${count} row(s) were imported, but refresh failed: ${errorText(err)}. Do not re-import the same file.`, 'error');
        }
        if (!leaving) $('message').scrollIntoView({block:'nearest'});
    } finally {
        button.textContent = originalLabel;
    }
}


// =====================================================
// BULK CONFIRMATION NUMBER PARSER
// =====================================================

function parseNumbers(input) {

    const result = [

        ...new Set(

            String(input)

                .split(/[\n\r\t,;]+/)

                .map(text)

                .filter(v =>

                    v &&
                    normalHeader(v) !==
                    'TBOHCONFIRMATIONNO'
                )

                .map(v => v.toUpperCase())
        )
    ];


    if (result.length > MAX_NUMBERS) {

        throw new Error(
            `Search up to ${MAX_NUMBERS} ` +
            `confirmation numbers at once.`
        );
    }

    return result;
}


// =====================================================
// FETCH RECORDS FROM SUPABASE RPC
// =====================================================

async function fetchPage(
    start,
    limit,
    criteria = filters
) {

    requireSession();


    const { data, error } = await db.rpc(

        'spms_dss_search',

        {
            p_confirmations: criteria.numbers,
            p_query: criteria.query,
            p_offset: start,
            p_limit: limit
        }
    );


    if (error) throw error;


    requireSession();


    if (!data || !Array.isArray(data.rows)) {

        throw new Error(

            'Unexpected search response. ' +
            'Check the SQL installation.'
        );
    }


    return {

        rows: data.rows,

        total: Number(data.total) || 0
    };
}


// =====================================================
// LOAD CURRENT PAGE
// =====================================================

async function loadPage(
    start = offset,
    criteria = filters
) {

    let data = await fetchPage(
        start,
        PAGE_SIZE,
        criteria
    );


    if (
        start >= data.total &&
        start > 0
    ) {

        start = Math.max(

            0,

            Math.floor(
                (data.total - 1) / PAGE_SIZE
            ) * PAGE_SIZE
        );


        data = await fetchPage(
            start,
            PAGE_SIZE,
            criteria
        );
    }


    filters = criteria;

    offset = start;

    rows = data.rows;

    total = data.total;


    rows.forEach(r => {

        if (selected.has(r.id)) {

            selected.set(r.id, r);
        }
    });


    renderRows();
}


// =====================================================
// FETCH ALL MATCHING RECORDS
// Used for bulk selection and Excel export.
// =====================================================

async function allMatches() {

    const result = [];

    const seen = new Set();

    let start = 0;


    while (true) {

        const data = await fetchPage(
            start,
            500
        );


        if (data.total > MAX_RESULTS) {

            throw new Error(

                `More than ${MAX_RESULTS.toLocaleString()} ` +
                `matches. Narrow your search before ` +
                `selecting or exporting all.`
            );
        }


        for (const r of data.rows) {

            if (!seen.has(r.id)) {

                seen.add(r.id);

                result.push(r);
            }
        }


        start += data.rows.length;


        if (
            !data.rows.length ||
            start >= data.total
        ) {

            break;
        }
    }

    return result;
}


// =====================================================
// DISPLAY SUPPLIER SHEET RECORDS
// =====================================================

function renderRows() {

    $('head').innerHTML = headers(true);


    $('body').innerHTML = rows.length

        ? rows.map(r => `

            <tr class="${
                selected.has(r.id)
                    ? 'selected'
                    : ''
            }">

                <td>

                    <input

                        class="rowCheck"

                        type="checkbox"

                        data-id="${esc(r.id)}"

                        aria-label="Select ${
                            esc(r.tboh_confirmation_no)
                        }"

                        ${
                            selected.has(r.id)
                                ? 'checked'
                                : ''
                        }
                    >

                </td>

                ${cellHtml(r)}

            </tr>

        `).join('')

        : `

            <tr>

                <td colspan="10" class="empty">

                    No matching records.

                </td>

            </tr>

        `;


    $('pageInfo').textContent = total

        ? `${offset + 1}–${offset + rows.length} ` +
          `of ${total.toLocaleString()} records`

        : '0 records';


    $('filterInfo').textContent =

        filters.numbers.length || filters.query

            ? `Applied: ${filters.numbers.length} ` +
              `confirmation number(s)` +
              (
                  filters.query
                      ? ' + text filter'
                      : ''
              ) + '.'

            : 'No filters applied.';


    $('matching').textContent =
        total.toLocaleString();


// =====================================================
// SELECT CURRENT PAGE
// =====================================================

    $('pageCheck').addEventListener(
        'change',
        e => {

            for (const r of rows) {

                if (e.target.checked) {

                    selected.set(r.id, r);

                } else {

                    selected.delete(r.id);
                }
            }

            syncSelection();
        }
    );


// =====================================================
// INDIVIDUAL RECORD SELECTION
// =====================================================

    $('body')

        .querySelectorAll('.rowCheck')

        .forEach(el =>

            el.addEventListener('change', () => {

                const r = rows.find(
                    x => x.id === el.dataset.id
                );


                if (!r) return;


                if (el.checked) {

                    selected.set(r.id, r);

                } else {

                    selected.delete(r.id);
                }


                syncSelection();
            })
        );


    syncSelection();
}


// =====================================================
// SYNCHRONIZE SELECTED RECORDS
// =====================================================

function syncSelection() {

    const checks = $('body')
        .querySelectorAll('.rowCheck');


    checks.forEach(el => {

        el.checked = selected.has(el.dataset.id);

        el.closest('tr').classList.toggle(
            'selected',
            el.checked
        );
    });


    const n = rows.filter(
        r => selected.has(r.id)
    ).length;


    const head = $('pageCheck');


    if (head) {

        head.checked =

            rows.length > 0 &&
            n === rows.length;


        head.indeterminate =

            n > 0 &&
            n < rows.length;


        head.disabled = !rows.length;
    }


    $('selected').textContent =
        selected.size.toLocaleString();


    updateControls();
}


// =====================================================
// ENABLE / DISABLE ACTION BUTTONS
// =====================================================

function updateControls() {

    const hasFile =
        $('file').files.length > 0;

    const hasPaste =
        $('paste').value.trim().length > 0;

    const hasPending =
        pending.length > 0;

    const hasSelection =
        selected.size > 0;


    // Enable import when a file or pasted data exists.

    $('import').disabled =
        busy || !(hasFile || hasPaste || hasPending);


    $('preview').disabled =
        busy || !(hasFile || hasPaste);


    // Bulk remarks controls.

    $('update').disabled =
        busy || !hasSelection;


    $('clearSelection').disabled =
        busy || !hasSelection;


    $('selectAll').disabled =
        busy || !total;


    // Excel export controls.

    $('exportMatches').disabled =
        busy || !total;


    $('exportSelected').disabled =
        busy || !hasSelection;


    // Pagination controls.

    $('prev').disabled =
        busy || offset === 0;


    $('next').disabled =
        busy || offset + rows.length >= total;

}

// =====================================================
// EXECUTE SEARCH
// =====================================================

async function search(criteria) {

    // Clear old selection when running a new search
    // to prevent accidental bulk updates.

    await loadPage(0, criteria);

    selected.clear();

    syncSelection();


    message(

        `${total.toLocaleString()} matching records found.`,

        'success'
    );
}


// =====================================================
// BULK UPDATE ACCOUNT REMARKS
// =====================================================

async function updateRemarks() {

    const ids = [...selected.keys()];


    const remark = $('remarks')
        .value.trim();


    if (!ids.length) return;


    if (ids.length > MAX_RESULTS) {

        throw new Error(
            `Select at most ${MAX_RESULTS} records.`
        );
    }


    const approved = await confirmAction(
        `${remark ? 'Replace' : 'Clear'} Account Remarks for all ${ids.length} selected record(s)?`,
        'Update remarks'
    );
    if (leaving) return;
    if (!approved) {
        message('Remarks update cancelled. Your selection is retained.');
        return;
    }

    requireSession();


    const { data, error } = await db.rpc(

        'spms_dss_update_remarks',

        {
            p_ids: ids,
            p_remarks: remark
        }
    );


    if (error) throw error;


    requireSession();


    selected.clear();

    $('remarks').value = '';

    syncSelection();


    try {

        await loadPage();


        message(

            `${data} records updated. ` +
            `Your search filters remain applied.`,

            'success'
        );

    } catch (err) {

        message(

            `${data} records updated, ` +
            `but refresh failed: ${err.message}`,

            'error'
        );
    }
}


// =====================================================
// DOWNLOAD EXCEL FILE
// =====================================================

function writeExcel(records, template = false) {

    requireSession();


    const X = needXlsx();


    const values = [

        COLUMNS.map(([, label]) => label),


        ...records.map(r =>

            COLUMNS.map(([key]) => {

                if (
                    key === 'total_amount'
                ) {

                    if (
                        r[key] == null ||
                        r[key] === ''
                    ) {

                        return '';
                    }


                    const exact = String(r[key]);


                    // Excel supports 15 significant digits.
                    // Preserve longer values as text.

                    if ((exact.split('.')[1] || '').length > 15 || !Number.isFinite(Number(exact))) return exact;
                    return exact

                        .replace(/[^0-9]/g, '')

                        .replace(/^0+/, '')

                        .length > 15

                            ? exact

                            : Number(exact);
                }


                // Preserve confirmation numbers, profile numbers,
                // LPO numbers and TRAM references as text.

                return String(r[key] ?? '');
            })
        )
    ];


    const ws = X.utils.aoa_to_sheet(values);


// =====================================================
// EXCEL COLUMN WIDTHS
// =====================================================

    ws['!cols'] = [

        18, // AGENCY REF.NO(LPO)
        16, // Profile #
        24, // TBOH CONFIRMATION NO.
        25, // LEAD PAX NAME
        24, // Supplier
        22, // Agents
        17, // TOTAL AMOUNT
        17, // TRAM
        42  // Account Remarks

    ].map(wch => ({ wch }));


// =====================================================
// EXCEL AMOUNT FORMATTING
// =====================================================

    records.forEach((_, i) => {

        for (const c of [6]) {

            const cell = ws[

                X.utils.encode_cell({
                    r: i + 1,
                    c
                })
            ];


            if (cell?.t === 'n') {

                const places = (String(records[i].total_amount ?? '').split('.')[1] || '').length;
                cell.z = '#,##0.' + '0'.repeat(Math.max(2, places));
            }
        }
    });


    const wb = X.utils.book_new();


    X.utils.book_append_sheet(

        wb,

        ws,

        'Daily Supplier Sheet'
    );


    X.writeFile(

        wb,

        template

            ? 'daily-supplier-template.xlsx'

            : `daily-supplier-sheet-${
                new Date().toISOString().slice(0, 10)
            }.xlsx`
    );
}


// =====================================================
// BIND HTML BUTTONS AND EVENTS
// =====================================================

function bind() {
    // Non-search action buttons must never submit a form or reload the page.
    for (const id of ['logout','preview','import','template','clearImport',
        'resetSearch','refresh','prev','next','selectAll','clearSelection',
        'update','exportMatches','exportSelected']) {
        $(id).type = 'button';
    }
    console.info('SPMS Daily Supplier Sheet v4: unrestricted decimal amounts and TRAM text loaded.');


// =====================================================
// LOGOUT BUTTON
// =====================================================

    $('logout').onclick = () =>

        void exitSession(false);


// =====================================================
// PREVIEW AND IMPORT BUTTONS
// =====================================================

    $('preview').onclick = () =>

        action(previewImport);


    $('import').onclick = e => {
        e.preventDefault();
        void action(importRows);
    };


// =====================================================
// DOWNLOAD BLANK EXCEL TEMPLATE
// =====================================================

    $('template').onclick = () =>

        action(() => writeExcel([], true));


// =====================================================
// INVALIDATE PREVIEW WHEN SOURCE CHANGES
// =====================================================

const invalidate = () => {

    pending = [];

    showPreview();

    updateControls();

    message('');

};


    $('paste').addEventListener(
        'input',
        invalidate
    );


    $('file').addEventListener(
        'change',
        invalidate
    );


// =====================================================
// CLEAR IMPORT DATA
// =====================================================

    $('clearImport').onclick = () => {

        $('file').value = '';

        $('paste').value = '';

        invalidate();

        message('');
    };


// =====================================================
// BULK SEARCH BUTTON
// =====================================================

    $('searchForm').onsubmit = e => {

        e.preventDefault();


        void action(() =>

            search({

                numbers: parseNumbers(
                    $('numbers').value
                ),

                query: text(
                    $('query').value
                )
            })
        );
    };


// =====================================================
// RESET SEARCH
// =====================================================

    $('resetSearch').onclick = () =>

        action(async () => {

            await search({

                numbers: [],

                query: ''
            });


            $('numbers').value = '';

            $('query').value = '';
        });


// =====================================================
// REFRESH RECORDS
// =====================================================

    $('refresh').onclick = () =>

        action(() => loadPage());


// =====================================================
// PAGINATION
// =====================================================

    $('prev').onclick = () =>

        action(() =>

            loadPage(
                Math.max(0, offset - PAGE_SIZE)
            )
        );


    $('next').onclick = () =>

        action(() =>

            loadPage(offset + PAGE_SIZE)
        );


// =====================================================
// SELECT ALL MATCHING RECORDS
// Includes records across multiple pages.
// =====================================================

    $('selectAll').onclick = () =>

        action(async () => {

            const matches = await allMatches();

            selected.clear();


            matches.forEach(r =>

                selected.set(r.id, r)
            );


            syncSelection();


            message(

                `${selected.size} matching records selected.`,

                'success'
            );
        });


// =====================================================
// CLEAR RECORD SELECTION
// =====================================================

    $('clearSelection').onclick = () => {

        selected.clear();

        syncSelection();
    };


// =====================================================
// BULK ACCOUNT REMARKS UPDATE
// =====================================================

    $('update').onclick = e => {
        e.preventDefault();
        void action(updateRemarks);
    };


// =====================================================
// EXPORT ALL SEARCH RESULTS
// =====================================================

    $('exportMatches').onclick = () =>

        action(async () => {

            const matches = await allMatches();


            writeExcel(matches);


            message(

                `${matches.length} matching records exported.`,

                'success'
            );
        });


// =====================================================
// EXPORT SELECTED RECORDS
// =====================================================

    $('exportSelected').onclick = () =>

        action(() => {

            writeExcel(
                [...selected.values()]
            );


            message(

                `${selected.size} selected records exported.`,

                'success'
            );
        });
}


// =====================================================
// INITIALIZE DAILY SUPPLIER SHEET
// =====================================================

async function init() {

    try {

        if (!db) {

            throw new Error(
                'SPMS Supabase configuration is missing.'
            );
        }


// =====================================================
// CHECK SUPABASE AUTH SESSION
// =====================================================

        const { data, error } =
            await db.auth.getSession();


        if (error) throw error;


        if (!data.session?.user) {

            $('gateText').textContent =

                'Please log in through the SPMS dashboard first.';

            return;
        }


        user = data.session.user;


// =====================================================
// CHECK 24-HOUR SESSION
// =====================================================

        if (Date.now() >= expiry()) {

            await exitSession(true);

            return;
        }


// =====================================================
// LOAD USER PROFILE AND PERMISSIONS
// =====================================================

        const profile = await db

            .from('spms_users')

            .select(
                'id,full_name,email,role,is_active'
            )

            .eq('id', user.id)

            .maybeSingle();


        if (profile.error) {

            throw profile.error;
        }


        if (

            !profile.data?.is_active ||

            !['Admin', 'User']
                .includes(profile.data.role)

        ) {

            throw new Error(

                'Your SPMS account is not authorized ' +

                'or is inactive.'
            );
        }


        requireSession();


// =====================================================
// MONITOR AUTH SESSION CHANGES
// =====================================================

        db.auth.onAuthStateChange(
            (event, session) => {

                if (

                    event === 'SIGNED_OUT' ||

                    (
                        session &&
                        session.user.id !== user?.id
                    )

                ) {

                    void exitSession(false, false);
                }
            }
        );


// =====================================================
// DISPLAY APPLICATION
// =====================================================

        $('userName').textContent =

            profile.data.full_name ||

            profile.data.email;


        $('gate').hidden = true;

        $('app').hidden = false;


        bind();

        scheduleExpiry();


        await action(() => loadPage(0));


    } catch (err) {

        if (!leaving) {

            conceal();

            $('gateText').textContent =

                err.message || String(err);
        }
    }
}


// =====================================================
// START DAILY SUPPLIER SHEET
// =====================================================

void init();

})();

// =====================================================
// END OF DAILY-SUPPLIER-SHEET.JS
// =====================================================
