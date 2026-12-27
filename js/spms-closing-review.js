(async () => {

    const url =
        "https://cdn.jsdelivr.net/gh/ahmedmehmood1486/SupplierRegister@d4dc5060dc75a42c1a3dd7408af40d4866780f17/js/spms-trm-closings.js";

    const response = await fetch(url, {
        cache: "no-store"
    });

    if (!response.ok) {
        throw Error("Unable to retrieve original module.");
    }

    const source = await response.text();

    const hash = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(source)
    );

    const checksum = Array.from(new Uint8Array(hash))
        .map(x => x.toString(16).padStart(2, "0"))
        .join("");

    if (
        checksum !==
        "91cd215c3429188434d35bb0549dd617bdbf801ba3c33539ff069c9f6a4472f9"
    ) {
        throw Error("Original module verification failed.");
    }

    function closingReview(rows,jobs,options) {

        const fmt = v =>
            v == null || v === '' || !Number.isFinite(+v)
                ? '—'
                : (+v).toLocaleString('en-GB', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                });

        const source = [];
        const base = [];
        const seen = new Set();

        const body = rows.map(r => {

            const d = r.scan_result || {};

            const p = d.service_draft_preflight?.section
                ? d.service_draft_preflight
                : d.others_draft_preflight;

            const plan = p?.planned_amounts;

            const job = jobs.filter(
                j => j.row_id === r.id
            ).at(-1);

            const ready = options.some(
                o => o.lines.some(l => l.id === r.id)
            );

            const verified =
                p?.status === 'draft_values_verified';

            const amount =
                d.target_in_base ?? r.input_fx_base_amount;

            const currency = d.target_in_base != null
                ? r.base_currency
                : r.input_fx_base_currency;

            const shared = seen.has(r.folder);

            seen.add(r.folder);

            let loss = d.negative_balance_loss_preview;

            if (
                verified &&
                plan?.commission != null &&
                Number.isFinite(+plan.commission)
            ) {
                loss = Math.max(
                    0,
                    -Number(plan.commission)
                );
            }

            const commission = p?.changed_controls?.find(
                c => c.id === 'COMMISSION' &&
                     c.name === 'f[comm]'
            );

            let note = '';

            if (job) {

                note = job.status + ' · ' +
                    (job.status_message || '');

            } else if (ready) {

                note = 'Ready for approval';

            } else if (commission) {

                note = 'Review commission change from ' +
                    fmt(commission.before_amount) +
                    ' to ' +
                    fmt(commission.after_amount);

            } else if (verified) {

                note = 'Draft verified · awaiting group checks';

            } else {

                note =
                    p?.status?.replaceAll('_', ' ') ||
                    r.remarks ||
                    r.status_message ||
                    r.status;

            }

            const add = (list, value, code) => {

                try {

                    if (value != null && code) {

                        list.push({
                            amount: minorString(
                                moneyMinor(value)
                            ),
                            currency: code
                        });

                    }

                } catch {}

            };

            add(
                source,
                r.source_amount,
                r.source_currency
            );

            add(base, amount, currency);

            const cells = [

                r.folder,

                r.supplier_invoice,

                r.pax_name ||
                r.lead_pax_name ||
                '—',

                r.payment_for,

                r.booked_by || '—',

                (r.source_currency || '') +
                ' ' + fmt(r.source_amount),

                note,

                r.input_fx_rate ?? '—',

                (currency || '') +
                ' ' + fmt(amount),

                (r.base_currency || '') +
                ' ' + fmt(d.available_balance_observed) +
                (shared ? ' (shared)' : ''),

                loss == null
                    ? 'Pending'
                    : (r.base_currency || '') +
                      ' ' + fmt(loss)

            ];

            return '<tr>' +
                cells.map(v =>
                    '<td>' + esc(v ?? '—') + '</td>'
                ).join('') +
                '</tr>';

        }).join('');

        const sum = list =>
            list.length === rows.length
                ? totals(list).map(x =>
                    esc(x.currency) + ' ' + fmt(x.amount)
                  ).join(' + ')
                : 'Pending';

        return `
        <section id="clReview">

            <style>

                #clReview {
                    margin: 20px 0;
                }

                #clReview h3 {
                    font-size: 20px;
                    font-weight: 700;
                    color: #502133;
                    margin-bottom: 15px;
                }

                #clReview .table-wrap {
                    overflow-x: auto;
                    border: 1px solid #ded7d2;
                    border-radius: 10px;
                }

                #clReview table {
                    width: 100%;
                    min-width: 1150px;
                    border-collapse: collapse;
                    table-layout: auto;
                }

                #clReview th {
                    background: #502133;
                    color: white;
                    padding: 13px 8px;
                    font-size: 11px;
                    text-transform: uppercase;
                    white-space: normal;
                }

                #clReview td {
                    padding: 13px 8px;
                    font-size: 12px;
                    border-bottom: 1px solid #eee;
                    white-space: normal;
                    overflow-wrap: anywhere;
                    vertical-align: middle;
                }

                #clReview tbody tr:nth-child(even) {
                    background: #faf7f5;
                }

                #clReview tbody tr:hover {
                    background: #fff3dc;
                }

                #clReview td:nth-child(7) {
                    min-width: 145px;
                    max-width: 240px;
                }

                #clReview td:nth-child(6),
                #clReview td:nth-child(n+8) {
                    text-align: right;
                    font-variant-numeric: tabular-nums;
                    min-width: 78px;
                }

                #clReview .review-total {
                    display: flex;
                    justify-content: space-between;
                    flex-wrap: wrap;
                    gap: 15px;
                    padding: 16px;
                    background: #f3ede8;
                    border-radius: 8px;
                    margin-top: 12px;
                    font-weight: 700;
                }

                #clReview .review-blocked {
                    background: #15803d;
                    color: white;
                    border: none;
                    padding: 14px 22px;
                    border-radius: 8px;
                    font-size: 14px;
                    font-weight: 700;
                    cursor: not-allowed;
                    opacity: 0.55;
                }

            </style>

            <h3>Closing Review</h3>

            <div class="table-wrap">

                <table>

                    <thead>

                        <tr>
                            <th>FOLDER</th>
                            <th>SUPPLIER INV.</th>
                            <th>PAX NAME</th>
                            <th>PMT. FOR</th>
                            <th>SALE PERSON</th>
                            <th>TOTAL COST</th>
                            <th>REMARKS</th>
                            <th>RATE</th>
                            <th>BASE CURRENCY</th>
                            <th>INHAND</th>
                            <th>LOSS</th>
                        </tr>

                    </thead>

                    <tbody>
                        ${body}
                    </tbody>

                </table>

            </div>

            <div class="review-total">

                <span>
                    Total Rows: ${rows.length}
                </span>

                <span>
                    Total Cost: ${sum(source)}
                </span>

                <span>
                    Converted Total: ${sum(base)}
                </span>

            </div>

            <p class="muted">
                Inhand is shared by rows in the same folder.
                Loss is a preview.
            </p>

            ${
                !options.length
                    ? `
                    <button
                        type="button"
                        class="review-blocked"
                        disabled>
                        Reviewed – Proceed with Actual Closing
                    </button>
                    `
                    : ''
            }

        </section>
        `;

    }

    const panel =
        '${livePanel(batch,rows,jobs,jobError,liveEnabled,options)}';

    const marker =
        'id="clDetailMessage" role="status" hidden></div>';

    const result = source

        .replace(
            '    function render(host,ctx) {',
            () =>
                '    ' +
                closingReview.toString() +
                '\n\n    function render(host,ctx) {'
        )

        .replace(panel, '')

        .replace(
            marker,
            () =>
                marker +
                '\n' +
                '                ${closingReview(rows,jobs,options)}\n' +
                '                ' + panel + '\n' +
                '                <details><summary style="cursor:pointer;margin:12px 0">Scan details and original remarks</summary>'
        )

        .replace(
            '                ${editable ? `',
            '                </details>\n                ${editable ? `'
        );

    if (
        !result.includes('root.SPMSClosings=api') ||
        !result.includes('${closingReview(rows,jobs,options)}') ||
        !result.includes('function closingReview') ||
        !result.includes('spms_trm_closing_live_request') ||
        result.length < 60000
    ) {
        throw Error("Generated file verification failed.");
    }

    const box = document.createElement("div");

    box.style.cssText = `
        position:fixed;
        inset:5%;
        background:white;
        z-index:9999999;
        padding:25px;
        border-radius:15px;
        box-shadow:0 0 30px #0005;
        display:flex;
        flex-direction:column;
        gap:15px;
    `;

    const title = document.createElement("h2");

    title.textContent =
        "Complete spms-closing-review.js";

    const textarea = document.createElement("textarea");

    textarea.value = result;
    textarea.readOnly = true;

    textarea.style.cssText = `
        width:100%;
        flex:1;
        min-height:200px;
        font-family:monospace;
        font-size:13px;
        padding:15px;
        color:#222;
        background:#f5f5f5;
        border:1px solid #ccc;
    `;

    const copyButton = document.createElement("button");

    copyButton.textContent = "COPY COMPLETE JAVASCRIPT FILE";

    copyButton.style.cssText = `
        background:#15803d;
        color:white;
        padding:16px;
        border:none;
        border-radius:8px;
        font-weight:bold;
        cursor:pointer;
    `;

    copyButton.onclick = async () => {

        textarea.focus();
        textarea.select();

        try {

            await navigator.clipboard.writeText(result);

            copyButton.textContent =
                "COPIED SUCCESSFULLY";

        } catch {

            copyButton.textContent =
                "Code selected — Press Ctrl+C";

        }

    };

    const closeButton = document.createElement("button");

    closeButton.textContent = "Close";

    closeButton.style.cssText = `
        padding:12px;
        cursor:pointer;
        border-radius:8px;
    `;

    closeButton.onclick = () => box.remove();

    box.append(
        title,
        textarea,
        copyButton,
        closeButton
    );

    document.body.appendChild(box);

    console.log(
        "Complete JavaScript generated:",
        result.length,
        "characters"
    );

})();
