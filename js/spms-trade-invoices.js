/* ==========================================================
   SPMS TRADE INVOICES
   One-click TRM invoice creation
   Supabase + GitHub Actions + Python Playwright
   ========================================================== */


(function(root){

'use strict';

const E = InvoiceEngine;
const P = SPMSProtocol;

const DRAFT_KEY = 'spms-trm-daily-draft-v1';

let selectedId = '';
let imported = null;
let rawRows = null;
let blocks = [];
let workbook = null;
let context = null;
let requestBusy = false;
let sourceNote = '';

let refreshTimer = null;
let workerPostingEnabled = false;

let snapshot = null;
let jobs = [];
let refreshed = null;

let workerSeq = 0;
let jobSeq = 0;

const $ = id => document.getElementById(id);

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

const val = id => $(id).value.trim();

const db = () => window.spmsSupabase;


/* ==========================================================
   DATE AND TIME
   ========================================================== */

function dateLocal(){

    const d = new Date();

    return [
        d.getFullYear(),
        String(d.getMonth()+1).padStart(2,'0'),
        String(d.getDate()).padStart(2,'0')
    ].join('-');

}

function pkt(t){

    if(!t) return 'No record';

    return new Date(t).toLocaleString('en-GB',{
        timeZone:'Asia/Karachi',
        day:'2-digit',
        month:'short',
        hour:'2-digit',
        minute:'2-digit',
        second:'2-digit',
        hour12:false
    });

}

function nextSlot(){

    const d = new Date();

    d.setUTCSeconds(0,0);

    d.setUTCMinutes(
        d.getUTCMinutes()+15-
        ((d.getUTCMinutes()+8)%15)
    );

    return pkt(d);

}


/* ==========================================================
   SESSION AND ADMIN VALIDATION
   ========================================================== */

function sessionOK(){

    if(!context || !context.requireSession()){

        throw Error(
            'Your SPMS session has expired. Sign in again.'
        );

    }

    if(context.current.role !== 'Admin'){

        throw Error(
            'Only Admin users may request trade invoices.'
        );

    }

}


/* ==========================================================
   DAILY SUPPLIER SHEET DRAFT
   ========================================================== */

function draft(userId,take=false){

    try{

        const s = JSON.parse(
            sessionStorage.getItem(DRAFT_KEY) || 'null'
        );

        if(!s) return null;

        if(
            s.userId !== userId ||
            Date.now()-s.time > 30*60*1000 ||
            !Array.isArray(s.rows) ||
            s.rows.length > 1000
        ){

            sessionStorage.removeItem(DRAFT_KEY);

            return null;

        }

        if(take){

            sessionStorage.removeItem(DRAFT_KEY);

        }

        return s;

    }catch{

        sessionStorage.removeItem(DRAFT_KEY);

        return null;

    }

}


/* ==========================================================
   RESET
   ========================================================== */

function reset(){

    workerSeq++;
    jobSeq++;

    jobs = [];

    snapshot = null;
    refreshed = null;

    selectedId = '';

    imported = null;
    rawRows = null;
    blocks = [];
    workbook = null;

    context = null;

    sourceNote = '';

    requestBusy = false;
    workerPostingEnabled = false;

    clearInterval(refreshTimer);

    sessionStorage.removeItem(DRAFT_KEY);

}


/* ==========================================================
   MESSAGES
   ========================================================== */

function message(text,kind=''){

    const n = $('trmRequestMessage');

    if(!n) return;

    n.textContent = text;

    n.className = 'trm-notice ' + kind;

    n.hidden = false;

}

function selectedRequest(){

    return context?.requests.find(
        r => r.id === selectedId &&
             r.status === 'Paid'
    );

}


/* ==========================================================
   SUPABASE RPC
   ========================================================== */

async function rpc(name,args={}){

    sessionOK();

    const {data,error} = await db().rpc(name,args);

    if(error){

        throw Error(error.message);

    }

    return data;

}

async function scheduledQueueMessage(){

    return 'Saved to queue. The scheduled GitHub worker will process this request.';

}


/* ==========================================================
   STATUS LABELS
   ========================================================== */

const badgeStatus = s => ({

    queued:'Queued',

    scanning:'Scanning TRM',

    awaiting_approval:'Ready for approval',

    approved:'Approved / queued',

    verifying:'Verifying',

    posting:'Posting',

    created:'Created',

    needs_review:'Needs review',

    failed:'Failed',

unknown:'Manual verification required',

    cancelled:'Cancelled'

})[s] || s;


/* ==========================================================
   LIVE PROGRESS TRACKER
   ========================================================== */

function progress(){

    const area = $('trmProgress');

    if(!area) return;

    const pending = jobs.filter(j => [

        'queued',
        'scanning',
        'approved',
        'verifying',
        'posting'

    ].includes(j.status));

    const j = pending.find(x => [

        'scanning',
        'verifying',
        'posting'

    ].includes(x.status))

    || pending[0]

    || jobs.find(x => x.status !== 'cancelled')

    || jobs[0];

    const last = snapshot?.last_poll_at;

    const facts = [

        [
            'Last worker check',
            snapshot ? pkt(last) : 'Unavailable'
        ],

        [
            'Last TRM login',
            snapshot
                ? pkt(snapshot.last_login_at)
                : 'Unavailable'
        ],

        [
            'Invoice list refreshed',
            refreshed
                ? pkt(refreshed)
                : 'Unavailable'
        ]

    ];

    if(pending.length){

        facts.push([
            'Next scheduled run¹',
            nextSlot()
        ]);

    }

    let html = '<div class="trm-details">';

    html += facts.map(([k,v]) =>

        '<div>' +
        '<small>' + esc(k) + '</small>' +
        '<b>' + esc(v) + '</b>' +
        '</div>'

    ).join('');

    html += '</div>';

    if(j){

        const label =
            j.request_payload?.reference || j.id;

        const elapsed = Math.max(

            0,

            Math.floor(
                (Date.now()-Date.parse(j.created_at))
                /60000
            )

        );

        const stage = [

            'queued',
            'scanning',
            'awaiting_approval',
            'approved',
            'verifying',
            'posting',
            'created'

        ].indexOf(j.status);

        let note = j.status_message || '';

        if(j.status === 'queued'){

            note = 'Queued for ' + elapsed + ' min. ';

            if(!snapshot){

                note += 'Worker status unavailable.';

            }else if(
                !last ||
                Date.parse(last) <
                Date.parse(j.created_at)
            ){

                note +=
                    'No worker check recorded since submission.';

            }else{

                note +=
                    'Worker checked the queue. Waiting for processing.';

            }

        }else if(
            j.status === 'approved' &&
            snapshot?.posting_enabled === false
        ){

            note =
                'Approved. Live posting is disabled.';

        }else if(j.status === 'scanning'){

            note =
                'Checking TRM supplier and matching purchase records.';

        }else if(j.status === 'unknown'){

            note =
                'Check the invoice directly in TRM before taking further action.';

        }

        html += `

            <div style="overflow-wrap:anywhere">

                <b>${esc(label)}</b>

                ·

                <strong>
                    ${esc(badgeStatus(j.status))}
                </strong>

            </div>

        `;

        if(stage >= 0){

            const stages = [

                'Queued',
                'Scanning',
                'Matched',
                'Authorized',
                'Verifying',
                'Posting',
                'Created'

            ];

            html += `

                <ol style="
                    display:flex;
                    flex-wrap:wrap;
                    gap:6px;
                    list-style:none;
                    padding:0;
                    margin:12px 0;
                ">

            `;

            html += stages.map((name,i) => `

                <li

                    ${i === stage
                        ? 'aria-current="step"'
                        : ''}

                    class="trm-badge ${i < stage
                        ? 'good'
                        : ''}"

                    style="${i === stage
                        ? 'background:var(--burgundy,#542331);color:white;'
                        : ''}"

                >

                    ${i < stage ? '✓ ' : ''}

                    ${name}

                </li>

            `).join('');

            html += '</ol>';

        }

        html += `

            <p style="margin:8px 0">
                ${esc(note)}
            </p>

            <small>

                Submitted ${pkt(j.created_at)}

                · Updated ${pkt(j.updated_at)}

            </small>

        `;

        if(j.invoice_number){

            html += `

                <p class="trm-notice good">

                    TRM Doc Number

                    <strong>
                        ${esc(j.invoice_number)}
                    </strong>

                </p>

            `;

        }

    }

    html += `

        <p class="muted" style="margin-bottom:0">

            Pakistan time · Refreshes every 30 seconds
            while visible.

            ${pending.length
                ? '¹ GitHub runs may be delayed.'
                : ''}

        </p>

    `;

    if(area.innerHTML !== html){

        area.innerHTML = html;

    }

}


/* ==========================================================
   LEGACY APPROVAL CONTROLS
   Preserves existing manual approval functionality.
   ========================================================== */

function updateApproval(button){

    const enabled =

        workerPostingEnabled &&

        button.dataset.exact === 'yes';

    button.disabled = !enabled;

    button.style.opacity = enabled ? '1' : '0.62';

    button.style.cursor =
        enabled ? 'pointer' : 'not-allowed';

    button.textContent = enabled

        ? 'Approve TRM invoice'

        : button.dataset.exact !== 'yes'

        ? 'Approval locked · Check preview'

        : snapshot?.posting_enabled === false

        ? 'Approval locked · Posting disabled'

        : 'Approval locked · Worker unverified';

    button.title = enabled

        ? 'Approve this invoice for live processing'

        : button.textContent;

}

function approvalControls(action,job){

    const p = job.request_payload || {};

    const preview = job.preview;

    const folders = Array.isArray(preview?.folders)

        ? preview.folders

        : [];

    const exact =

        preview?.exact === true &&

        Number.isSafeInteger(preview.total) &&

        preview.total > 0 &&

        folders.length > 0 &&

        folders.every(f =>

            f.status === 'matched' &&

            Number.isSafeInteger(f.target) &&

            Array.isArray(f.closings) &&

            f.closings.length &&

            f.closings.every(c =>

                Number.isSafeInteger(c.amount)

            ) &&

            f.closings.reduce(

                (sum,c) => sum+c.amount,0

            ) === f.target

        ) &&

        folders.reduce(

            (sum,f) => sum+f.target,0

        ) === preview.total;

    const summary = () => [

        'Supplier: ' + p.supplier,

        'Reference: ' + p.reference,

        'Post date: ' + p.date,

        'Total: ' + E.gbp(preview.total),

        'Folders: ' + folders.length,

        'Closings: ' + folders.reduce(

            (n,f) => n+f.closings.length,0

        ),

        ...folders.slice(0,10).map(f =>

            f.folder + '   ' +

            f.closings.slice(0,6)

            .map(c => E.gbp(c.amount))

            .join(' + ') +

            (f.closings.length > 6 ? ' …' : '') +

            ' → ' + E.gbp(f.target)

        ),

        'Review all services and references before approval.'

    ].join('\n');

    const test = document.createElement('button');

    test.type = 'button';

    test.className = 'btn btn-light';

    test.textContent = 'Test approval (no posting)';

    test.onclick = () => {

        try{

            sessionOK();

            if(!exact){

                return alert(
                    'Cannot verify all closing amounts.'
                );

            }

            if(confirm(

                'TEST ONLY — nothing will be posted.\n\n' +

                summary()

            )){

                alert(

                    'Test complete. No approval was sent. ' +

                    'The invoice status was left unchanged.'

                );

            }

        }catch(error){

            alert(error.message);

        }

    };

    action.append(test);

    const live = document.createElement('button');

    live.type = 'button';

    live.className = 'btn btn-primary';

    live.dataset.trmApprove = '1';

    live.dataset.exact = exact ? 'yes' : 'no';

    updateApproval(live);

    live.onclick = () => run(async () => {

        sessionOK();

        if(
            !exact ||
            !workerPostingEnabled ||
            live.disabled
        ) return;

        if(!confirm(

            'LIVE APPROVAL — the worker may create ' +

            'this invoice in TRM.\n\n' +

            summary()

        )) return;

        live.disabled = true;

        try{

            const fresh = await rpc(
                'spms_trm_worker_status'
            );

            if(
                fresh?.posting_enabled !== true ||
                !fresh.last_poll_at ||
                !live.isConnected
            ){

                throw Error(
                    'Live approval blocked. Refresh worker status.'
                );

            }

            await rpc('spms_trm_approve',{

                p_job_id:job.id

            });

            message(

                await scheduledQueueMessage(),

                'good'

            );

        }catch(err){

            alert(

                'Check invoice history before trying again. ' +

                err.message

            );

        }finally{

            await refreshJobs();

            await checkConnection();

        }

    });

    action.append(live);

}


/* ==========================================================
   WORKER CONNECTION
   ========================================================== */

async function checkConnection(){

    const seq = ++workerSeq;

    const status = $('trmConnectionStatus');

    if(!status) return;

    status.textContent = 'Checking GitHub worker…';

    status.className = 'trm-badge';

    workerPostingEnabled = false;

    document.querySelectorAll(

        '[data-trm-approve]'

    ).forEach(updateApproval);

    try{

        const data = await rpc(
            'spms_trm_worker_status'
        );

        if(
            !status.isConnected ||
            seq !== workerSeq
        ) return;

        snapshot = data;

        progress();

        if(!data?.last_poll_at){

            status.textContent = 'Worker not started';

            status.className = 'trm-badge warn';

            $('trmWorkerInfo').textContent =

                'Run the GitHub Actions health workflow once.';

            return;

        }

        workerPostingEnabled =

            data.posting_enabled === true;

        document.querySelectorAll(

            '[data-trm-approve]'

        ).forEach(updateApproval);

        status.textContent =

            'Worker · ' +

            String(data.state || 'unknown')

            .replaceAll('_',' ');

        status.className =

            'trm-badge ' +

            (data.state === 'login_failed'

                ? 'warn'

                : 'good');

        $('trmWorkerInfo').textContent =

            data.posting_enabled

                ? 'Live posting enabled'

                : 'Review only · Live posting disabled';

    }catch(e){

        if(
            !status.isConnected ||
            seq !== workerSeq
        ) return;

        snapshot = null;

        workerPostingEnabled = false;

        document.querySelectorAll(

            '[data-trm-approve]'

        ).forEach(updateApproval);

        progress();

        status.textContent =

            'Worker status unavailable';

        status.className = 'trm-badge warn';

        $('trmWorkerInfo').textContent =

            'Could not refresh worker status. ' +

            e.message;

    }

}


/* ==========================================================
   INVOICE HISTORY
   ========================================================== */


   async function refreshJobs(){

    const seq = ++jobSeq;
    const root = $('trmJobs');

    if(!root) return;

    try{

        sessionOK();

        const {data,error} = await db()
            .from('spms_trm_invoice_jobs')
            .select(
                'id,payment_id,requested_by,status,' +
                'status_message,request_payload,preview,' +
                'result,invoice_number,created_at,updated_at'
            )
            .order('created_at',{
                ascending:false
            })
            .limit(100);

        if(error){
            throw Error(error.message);
        }

        if(
            !root.isConnected ||
            seq !== jobSeq
        ) return;

        const openJobs = new Set(
            Array.from(
                root.querySelectorAll('details[open]'),
                d => d.parentElement.dataset.job
            )
        );

        jobs = data || [];

        refreshed = new Date();

        progress();

        root.replaceChildren();

        if(!jobs.length){

            root.innerHTML =
                '<p class="empty">' +
                'No trade invoice requests yet.' +
                '</p>';

            return;

        }

        for(const job of jobs){

            const p = job.request_payload || {};

            const preview =
                job.preview || job.result;

            const box = document.createElement('div');

            box.className = 'trm-job';

            box.dataset.job = job.id;

            const cls =

                job.status === 'created' ||
                job.status === 'awaiting_approval'

                    ? 'good'

                    : [
                        'failed',
                        'needs_review',
                        'unknown'
                    ].includes(job.status)

                    ? 'warn'

                    : '';

            box.innerHTML = `

                <div class="trm-panel-head">

                    <div>

                        <b>
                            ${esc(
                                p.reference ||
                                'Trade invoice request'
                            )}
                        </b>

                        <div class="muted">

                            ${esc(p.company || '')}

                            · ${esc(p.supplier || '')}

                            · ${esc(p.currency || '')}

                            ${esc(
                                E.fmt(
                                    Number(
                                        p.requestedAmount || 0
                                    )
                                )
                            )}

                            · ${esc(pkt(job.created_at))} PKT

                        </div>

                    </div>

                    <span class="trm-badge ${cls}">

                        ${esc(badgeStatus(job.status))}

                    </span>

                </div>

                <p class="muted">

                    ${esc(job.status_message || '')}

                </p>

            `;


            /* ==========================================
               DISPLAY VERIFIED DOCUMENT NUMBER
               ========================================== */

            if(job.invoice_number){

                const doc = document.createElement('div');

                doc.className = 'trm-notice good';

                doc.style.margin = '10px 0';

                doc.innerHTML = `

                    <strong>TRM Doc Number:</strong>

                    <span style="
                        font-size:18px;
                        font-weight:bold;
                        margin-left:8px;
                    ">

                        ${esc(job.invoice_number)}

                    </span>

                `;

                box.append(doc);

            }


            /* ==========================================
               DISPLAY MATCHED FOLDER DETAILS
               ========================================== */

            if(
                preview?.folders &&
                Array.isArray(preview.folders)
            ){

                const details =
                    document.createElement('details');

                details.innerHTML =

                    '<summary>' +

                    'Review closing combinations · Target ' +

                    esc(E.gbp(preview.total)) +

                    '</summary>' +

                    '<div class="table-wrap">' +

                    '<table>' +

                    '<thead><tr>' +

                    '<th>Folder</th>' +

                    '<th>GBP target</th>' +

                    '<th>Match</th>' +

                    '<th>Selected closing amounts / service / reference</th>' +

                    '</tr></thead>' +

                    '<tbody>' +

                    preview.folders.map(f =>

                        '<tr>' +

                        '<td>' +
                        esc(f.folder) +
                        '</td>' +

                        '<td>' +
                        esc(E.gbp(f.target)) +
                        '</td>' +

                        '<td>' +
                        esc(f.status) +
                        '</td>' +

                        '<td>' +

                        (
                            (f.closings || []).map(c =>

                                esc(
                                    E.gbp(c.amount) +
                                    ' · ' +
                                    (c.service || '') +
                                    ' ' +
                                    (c.reference || '')
                                )

                            ).join('<br>') || '—'
                        ) +

                        '</td>' +

                        '</tr>'

                    ).join('') +

                    '</tbody></table></div>';

                details.open = openJobs.has(job.id);

                box.append(details);

            }


            /* ==========================================
               SUBMISSION AND UPDATE TIME
               ========================================== */

            const stamp = document.createElement('small');

            stamp.textContent =

                'Submitted ' +

                pkt(job.created_at) +

                ' · Updated ' +

                pkt(job.updated_at) +

                ' PKT';

            box.append(stamp);


            /* ==========================================
               ADMIN ACTIONS
               ========================================== */

            const action = document.createElement('div');

            action.className = 'trm-actions';

            action.style.marginTop = '12px';

            if(context.current.role === 'Admin'){


                /* ======================================
                   MANUAL DOC NUMBER UPDATE
                   ====================================== */

                if(
                    job.status === 'unknown' &&
                    !job.invoice_number
                ){

                    const warning =
                        document.createElement('div');

                    warning.className = 'trm-notice warn';

                    warning.textContent =

                        'Do not submit again. Check the ' +

                        'actual TRM invoice and enter its ' +

                        'document number below.';

                    warning.style.width = '100%';

                    action.append(warning);

                    const b =
                        document.createElement('button');

                    b.type = 'button';

                    b.className = 'btn btn-primary';

                    b.textContent = 'Update Doc Number';

                    b.onclick = async () => {

                        b.disabled = true;

                        try{

                            await manualConfirmInvoice(job);

                        }finally{

                            b.disabled = false;

                        }

                    };

                    action.append(b);

                }


                /* ======================================
                   EXISTING APPROVAL FUNCTIONALITY
                   ====================================== */

                if(job.status === 'awaiting_approval'){

                    approvalControls(action,job);

                }


                /* ======================================
                   CANCEL REQUEST BEFORE POSTING
                   ====================================== */

                if([

                    'queued',

                    'awaiting_approval',

                    'approved',

                    'needs_review',

                    'failed'

                ].includes(job.status)){

                    const cancel =
                        document.createElement('button');

                    cancel.type = 'button';

                    cancel.className = 'btn btn-light';

                    cancel.textContent = 'Cancel Request';

                    cancel.onclick = async () => {

                        if(!confirm(

                            'Cancel this trade invoice request?'

                        )) return;

                        cancel.disabled = true;

                        try{

                            await rpc('spms_trm_cancel',{

                                p_job_id:job.id

                            });

                            await refreshJobs();

                            message(

                                'Trade invoice request cancelled.',

                                'good'

                            );

                        }catch(e){

                            alert(e.message);

                        }finally{

                            cancel.disabled = false;

                        }

                    };

                    action.append(cancel);

                }

            }

            if(action.childElementCount){

                box.append(action);

            }

            root.append(box);

        }

    }catch(error){

        if(
            !root.isConnected ||
            seq !== jobSeq
        ) return;

        root.innerHTML =

            '<p class="trm-notice error">' +

            'Unable to load invoice history: ' +

            esc(error.message) +

            '</p>';

    }

}
   
async function manualConfirmInvoice(job){

    try{

        sessionOK();

        if(job.status !== 'unknown'){

            throw Error(
                'This invoice is not eligible for manual verification.'
            );

        }

        if(job.invoice_number){

            throw Error(
                'A document number is already recorded.'
            );

        }

        const p = job.request_payload || {};

        const entered = prompt(

            'MANUAL TRM DOCUMENT VERIFICATION\n\n' +

            'Payment: ' +
            (p.reference || '') + '\n' +

            'Company: ' +
            (p.company || '') + '\n' +

            'Supplier: ' +
            (p.supplier || '') + '\n' +

            'Amount: ' +
            (p.currency || '') + ' ' +

            E.fmt(
                Number(p.requestedAmount || 0)
            ) +

            '\n\nEnter the verified TRM Doc Number:'

        );

        if(entered === null) return;

        const docNumber = entered.trim();

        if(!/^[0-9]{1,30}$/.test(docNumber)){

            throw Error(
                'Please enter a valid numeric document number.'
            );

        }

        const confirmed = confirm(

            'CONFIRM TRM DOCUMENT\n\n' +

            'Payment: ' +
            (p.reference || '') + '\n' +

            'Supplier: ' +
            (p.supplier || '') + '\n' +

            'Doc Number: ' +
            docNumber + '\n\n' +

            'I confirm that I have checked this document ' +

            'in TRM and verified the supplier, amount ' +

            'and invoice details.\n\n' +

            'This will mark the invoice as Created. ' +

            'No new invoice will be posted.'

        );

        if(!confirmed) return;

        const result = await rpc(

            'spms_trm_manual_confirm',

            {

                p_job_id:job.id,

                p_invoice_number:docNumber

            }

        );

        if(result?.success !== true){

            throw Error(
                'Database confirmation was not received. Check history.'
            );

        }

        await refreshJobs();

        message(

            'TRM Doc Number ' +

            docNumber +

            ' successfully recorded.',

            'good'

        );

        alert(

            'Document number updated successfully.\n\n' +

            'TRM Doc Number: ' +

            docNumber +

            '\nStatus: Created'

        );

    }catch(error){

        alert(

            'Unable to update Doc Number:\n\n' +

            error.message

        );

    }

}


/* ==========================================================
   AUTOMATIC REFRESH
   ========================================================== */

function scheduleJobs(){

    clearInterval(refreshTimer);

    refreshTimer = setInterval(() => {

        if(!$('trmJobs')){

            clearInterval(refreshTimer);

            return;

        }

        if(!document.hidden){

            refreshJobs();

            checkConnection();

        }

    },30000);

}


/* ==========================================================
   MAIN TRADE INVOICE PAGE
   ========================================================== */

function render(rootEl,ctx){

    jobs = [];

    snapshot = null;

    refreshed = null;

    context = ctx;

    if(ctx.current.role !== 'Admin'){

        rootEl.textContent =

            'Only Admin users may request trade invoices.';

        return;

    }

    sessionOK();

    const paid = ctx.requests.filter(

        r => r.status === 'Paid'

    );

    if(!paid.some(r => r.id === selectedId)){

        selectedId = '';

    }

    const carried = draft(ctx.current.id,true);

    rootEl.innerHTML = `

        <div class="page-head">

            <div>

                <h1>Trade Invoices</h1>

                <p>

                    One-click creation · The scheduled worker
                    checks each folder before creating the
                    TRM invoice.

                </p>

            </div>

            <span
                class="trm-badge"
                id="trmConnectionStatus"
            >

                Checking GitHub worker…

            </span>

        </div>

        <div
            class="trm-notice"
            id="trmRequestMessage"
            hidden
            role="status"
        ></div>


        <section class="trm-panel">

            <div class="trm-panel-head">

                <h2>Invoice progress</h2>

                <button
                    type="button"
                    class="btn btn-light btn-small"
                    id="trmRefreshJobs"
                >

                    Refresh status & requests

                </button>

            </div>

            <p id="trmWorkerInfo" class="muted">

                Checking backend…

            </p>

            <div
                id="trmProgress"
                aria-live="polite"
            ></div>

        </section>


        <section class="trm-panel">

            <div class="trm-panel-head">

                <h2>Payment request</h2>

                <button
                    type="button"
                    class="btn btn-light btn-small"
                    id="trmCheckConnection"
                >

                    Check connection

                </button>

            </div>

            <div class="field">

                <label>Paid payment request *</label>

                <select id="trmPaymentSelect">

                    <option value="">

                        Select a paid payment request

                    </option>

                    ${paid.map(r => `

                        <option
                            value="${esc(r.id)}"

                            ${r.id === selectedId
                                ? 'selected'
                                : ''}
                        >

                            ${esc(r.paymentName)}

                            · ${esc(r.company)}

                            · ${esc(r.currency)}

                            ${esc(r.amount)}

                        </option>

                    `).join('')}

                </select>

            </div>

            <div
                id="trmRequestDetails"
                class="trm-details"
            ></div>

            <div class="form-grid">

                <div class="field">

                    <label>TRM supplier (exact name) *</label>

                    <input
                        id="trmSupplier"
                        placeholder="HIJAZ WAY TRANSPORT"
                    >

                </div>

                <div class="field">

                    <label>
                        Invoice reference / payment heading *
                    </label>

                    <input
                        id="trmReference"
                        placeholder="Hijaz Way Transport Pmt 12"
                    >

                </div>

                <div class="field">

                    <label>Currency</label>

                    <input id="trmCurrency" readonly>

                </div>

                <div class="field">

                    <label>Post date *</label>

                    <input
                        type="date"
                        id="trmPostDate"
                        value="${dateLocal()}"
                    >

                </div>

                <div class="field">

                    <label>TRM branch (optional)</label>

                    <input
                        id="trmBranch"
                        placeholder="Exact TRM branch"
                    >

                </div>

                <label class="trm-check">

                    <input
                        type="checkbox"
                        id="trmNormalize"
                        checked
                    >

                    Treat TL123456 as folder 123456

                </label>

            </div>

        </section>


        <section class="trm-panel">

            <div class="trm-panel-head">

                <h2>Bank statement</h2>

            </div>

            <div class="form-grid">

                <div class="field">

                    <label>
                        Bank statement description *
                    </label>

                    <textarea
                        id="trmBankDescription"
                        rows="3"
                        placeholder="Paste bank payment description"
                    ></textarea>

                </div>

                <div class="field">

                    <label>
                        Actual GBP principal debit (£) *
                    </label>

                    <input
                        id="trmBankDebit"
                        inputmode="decimal"
                        placeholder="0.00"
                    >

                    <small>

                        Enter the actual bank debit.

                    </small>

                </div>

                <div class="field">

                    <label>
                        Separate charges statement description
                    </label>

                    <textarea
                        id="trmChargesDescription"
                        rows="3"
                    ></textarea>

                </div>

                <div class="field">

                    <label>
                        Separate GBP charges (£)
                    </label>

                    <input
                        id="trmCharges"
                        inputmode="decimal"
                        value="0.00"
                    >

                    <small>

                        Enter zero if charges are already
                        included in the debit.

                    </small>

                </div>

            </div>

            <div class="notice">

                GBP payments use the sheet total.
                Foreign currency payments allocate the actual
                GBP bank debit plus separate charges.
                Verify the source amount and bank descriptions
                before requesting an invoice.

            </div>

        </section>


        <section class="trm-panel">

            <div class="trm-panel-head">

                <h2>Invoice details / folder lines</h2>

                <span
                    id="trmLineCount"
                    class="trm-badge"
                >

                    0 rows

                </span>

            </div>

            <p class="muted">

                Import Excel with FOLDER or PROFILE # and
                TOTAL COST or TOTAL AMOUNT headers.
                You can also select rows from Daily Supplier Sheet.

            </p>

            <div class="field">

                <label>Upload Excel or CSV</label>

                <input
                    id="trmFile"
                    type="file"
                    accept=".xlsx,.csv,.tsv,.txt"
                >

            </div>

            <div class="form-grid">

                <div
                    class="field"
                    id="trmSheetWrap"
                    hidden
                >

                    <label>Worksheet</label>

                    <select id="trmSheet"></select>

                </div>

                <div
                    class="field"
                    id="trmBlockWrap"
                    hidden
                >

                    <label>Payment chunk</label>

                    <select id="trmBlock"></select>

                </div>

            </div>

            <div class="field">

                <label>Or paste Excel rows</label>

                <textarea
                    id="trmPaste"
                    rows="6"
                    placeholder="FOLDER&#9;TOTAL COST&#10;123456&#9;100.00"
                ></textarea>

            </div>

            <div class="trm-actions">

                <button
                    type="button"
                    class="btn btn-light"
                    id="trmImportPaste"
                >

                    Import pasted lines

                </button>

                <button
                    type="button"
                    class="btn btn-light"
                    id="trmClearLines"
                >

                    Clear lines

                </button>

                <a
                    href="daily-supplier-sheet.html"
                    class="btn btn-light trm-link"
                >

                    Daily Supplier Sheet

                </a>

            </div>

            <div
                id="trmImportNote"
                class="muted trm-import-note"
            ></div>

            <div id="trmLines" class="table-wrap">

                <p class="empty">

                    No folder lines imported.

                </p>

            </div>

        </section>


        <section class="trm-panel">

            <div class="trm-panel-head">

                <h2>Request trade invoice</h2>

            </div>

            <div
                id="trmPreview"
                class="trm-details"
            ></div>

            <div
                class="notice"
                id="liveInvoiceNotice"
            >

                <strong>Live invoice creation</strong>

                · Request Trade Invoice authorizes creation
                in TRM after an exact match.

                There is no second confirmation.

                This does not pay the invoice.

            </div>

            <p
                id="oneClickResult"
                role="status"
                style="overflow-wrap:anywhere"
            ></p>

            <div class="trm-actions">

                <button
                    type="button"
                    class="btn btn-light"
                    id="trmValidate"
                >

                    Validate & preview

                </button>

                <button
                    type="button"
                    class="btn btn-primary"
                    aria-describedby="liveInvoiceNotice"
                    id="trmSend"
                >

                    Request Trade Invoice

                </button>

                <button
                    type="button"
                    class="btn btn-light"
                    id="trmDownload"
                >

                    Download request file

                </button>

            </div>

            <p class="muted">

                Validation and preview are optional to run
                separately. The scheduled worker rechecks
                every closing before creating the invoice.

                Keep the original payment marked Paid until
                creation is verified.

                You can close this page after the request
                is saved.

            </p>

        </section>


        <section class="trm-panel">

            <div class="trm-panel-head">

                <h2>Trade invoice request history</h2>

            </div>

            <div id="trmJobs">

                Loading requests…

            </div>

        </section>

    `;

    if(!paid.length){

        message(

            'No Paid payment requests are available.',

            'warn'

        );

    }


    /* PAYMENT SELECTION */

    $('trmPaymentSelect').onchange = () => {

        selectedId = val('trmPaymentSelect');

        prefill();

        clearPreview();

    };


    /* CONNECTION */

    $('trmCheckConnection').onclick =
        checkConnection;

    $('trmRefreshJobs').onclick = () => {

        checkConnection();

        refreshJobs();

    };


    /* PASTE IMPORT */

    $('trmImportPaste').onclick = () => run(() => {

        importRows(

            E.parseDelimited($('trmPaste').value)

        );

    });


    /* CLEAR IMPORT */

    $('trmClearLines').onclick = () => {

        imported = null;

        workbook = null;

        rawRows = null;

        blocks = [];

        sourceNote = '';

        $('trmFile').value = '';

        $('trmPaste').value = '';

        $('trmSheetWrap').hidden = true;

        $('trmBlockWrap').hidden = true;

        renderLines();

    };


    /* EXCEL FILE IMPORT */

    $('trmFile').onchange = () => run(async () => {

        const file = $('trmFile').files[0];

        if(!file) return;

        imported = null;

        renderLines();

        workbook = null;

        $('trmSheetWrap').hidden = true;

        if(/\.xlsx$/i.test(file.name)){

            workbook = await XlsxReader.open(file);

            $('trmSheet').replaceChildren(

                ...workbook.sheets.map(

                    (n,i) => new Option(n,String(i))

                )

            );

            $('trmSheetWrap').hidden = false;

            importRows(

                await workbook.readSheet(0)

            );

        }else{

            if(file.size > 20*1024*1024){

                throw Error('File too large.');

            }

            importRows(

                E.parseDelimited(await file.text())

            );

        }

    });


    /* WORKSHEET */

    $('trmSheet').onchange = () => run(async () => {

        importRows(

            await workbook.readSheet(

                Number(val('trmSheet'))

            )

        );

    });


    /* PAYMENT CHUNK */

    $('trmBlock').onchange = () => run(() => {

        importBlock(

            Number(val('trmBlock'))

        );

    });


    /* OPTIONAL VALIDATION */

    $('trmValidate').onclick = () => run(() => {

        const p = payload();

        showPreview(p);

        message(

            'Amount and folder totals validated.',

            'good'

        );

    });


    /* ======================================================
       ONE-CLICK LIVE INVOICE REQUEST
       ====================================================== */

    const sentPayments = new Set();

    const send = $('trmSend');

    const notice = $('oneClickResult');

    function syncRequestButton(){

        const sent = sentPayments.has(selectedId);

        send.disabled = requestBusy || sent;

        send.textContent = sent

            ? 'Request sent · See history'

            : 'Request Trade Invoice';

    }

    $('trmPaymentSelect').addEventListener(

        'change',

        () => {

            notice.textContent = '';

            syncRequestButton();

        }

    );

    send.onclick = async () => {

        if(
            requestBusy ||
            sentPayments.has(selectedId)
        ) return;

        await run(async () => {

            notice.textContent = '';

            let request;

            try{

                sessionOK();

                if(

                    !workerPostingEnabled ||

                    snapshot?.state === 'login_failed'

                ){

                    throw Error(

                        'Worker not ready. Check connection ' +

                        'and confirm live posting is enabled.'

                    );

                }

                request = payload();

                showPreview(request);

            }catch(e){

                notice.textContent = e.message;

                throw e;

            }

            notice.textContent =

                'Saving your live invoice request…';

            let result;

            try{

                result = await rpc(

                    'spms_trm_request_and_create',

                    {

                        p_request:request

                    }

                );

                if(!result?.id){

                    throw Error(

                        'No job ID returned.'

                    );

                }

            }catch(e){

                notice.textContent =

                    'Request unconfirmed. Check history ' +

                    'before retrying. ' +

                    e.message;

                await refreshJobs();

                return;

            }

            sentPayments.add(request.paymentId);

            notice.textContent =

                'Request saved for ' +

                request.reference +

                ' · ' +

                result.id +

                '. The scheduled worker will verify and ' +

                'create the invoice if all checks pass. ' +

                'No further approval needed.';

            message(

                notice.textContent,

                'good'

            );

            await Promise.all([

                refreshJobs(),

                checkConnection()

            ]);

        });

        syncRequestButton();

    };


    /* DOWNLOAD REQUEST */

    $('trmDownload').onclick = () => run(() => {

        const p = payload();

        showPreview(p);

        download(p);

        message(

            'Validated request file downloaded. ' +

            'No job was queued.',

            'good'

        );

    });


    /* CLEAR PREVIEW WHEN INPUT CHANGES */

    for(const id of [

        'trmSupplier',

        'trmReference',

        'trmPostDate',

        'trmBranch',

        'trmNormalize',

        'trmBankDescription',

        'trmBankDebit',

        'trmChargesDescription',

        'trmCharges'

    ]){

        $(id).addEventListener(

            'input',

            clearPreview

        );

    }


    /* INITIAL PAGE LOAD */

    prefill();

    if(imported){

        renderLines();

    }

    if(carried){

        run(() => loadDaily(carried));

    }

    checkConnection();

    refreshJobs();

    scheduleJobs();

}


/* ==========================================================
   PAYMENT PREFILL
   ========================================================== */

function prefill(){

    const r = selectedRequest();

    $('trmRequestDetails').innerHTML = r

        ? `

            <div>

                <small>Company</small>

                <b>${esc(r.company)}</b>

            </div>

            <div>

                <small>Vendor</small>

                <b>${esc(r.vendor)}</b>

            </div>

            <div>

                <small>Request amount</small>

                <b>

                    ${esc(r.currency)}

                    ${esc(r.amount)}

                </b>

            </div>

            <div>

                <small>Recorded settled amount</small>

                <b>

                    ${r.settled === ''

                        ? '—'

                        : esc(r.currency) +
                          ' ' +
                          esc(r.settled)}

                </b>

            </div>

            <div>

                <small>Status</small>

                <b>Paid</b>

            </div>

        `

        : `

            <span class="muted">

                Select the paid payment request
                to prefill its details.

            </span>

        `;

    $('trmSupplier').value = r?.vendor || '';

    $('trmReference').value = r?.paymentName || '';

    $('trmCurrency').value = r?.currency || '';

    $('trmBankDescription').value = r?.statement || '';

    $('trmBankDebit').value =

        r?.currency === 'GBP'

            ? String(r.amount)

            : '';

    $('trmCharges').value = '0.00';

    $('trmChargesDescription').value = '';

    if(imported?.reference){

        $('trmReference').value = imported.reference;

    }

}


/* ==========================================================
   CLEAR PREVIEW
   ========================================================== */

function clearPreview(){

    $('trmPreview').replaceChildren();

    $('trmPreview').textContent =

        'Validate to preview the amount and folder targets.';

}


/* ==========================================================
   RENDER IMPORTED FOLDER LINES
   ========================================================== */

function renderLines(){

    clearPreview();

    if(!imported){

        $('trmLineCount').textContent = '0 rows';

        $('trmLines').innerHTML =

            '<p class="empty">' +

            'No folder lines imported.' +

            '</p>';

        $('trmImportNote').textContent = '';

        return;

    }

    $('trmLineCount').textContent =

        imported.lines.length + ' rows';

    const sum = imported.lines.reduce(

        (a,b) => a+b.amount,0

    );

    $('trmImportNote').textContent =

        (sourceNote ? sourceNote+' · ' : '') +

        'Source total: ' +

        E.fmt(sum) +

        (imported.currency

            ? ' '+imported.currency

            : ' (verify currency)') +

        (imported.warnings?.length

            ? ' · ' +

              imported.warnings.length +

              ' non-Closed remarks require review'

            : '');

    $('trmLines').innerHTML = `

        <table>

            <thead>

                <tr>

                    <th>Row</th>

                    <th>Folder</th>

                    <th>Supplier invoice</th>

                    <th>Service</th>

                    <th>Total amount</th>

                    <th>Remarks</th>

                </tr>

            </thead>

            <tbody>

                ${imported.lines.map(r => `

                    <tr>

                        <td>${esc(r.row)}</td>

                        <td>${esc(r.folder)}</td>

                        <td>${esc(r.invoice)}</td>

                        <td>${esc(r.service)}</td>

                        <td>${esc(E.fmt(r.amount))}</td>

                        <td>${esc(r.remarks)}</td>

                    </tr>

                `).join('')}

            </tbody>

        </table>

    `;

}


/* ==========================================================
   IMPORT EXCEL OR PASTED ROWS
   ========================================================== */

function importRows(rows){

    imported = null;

    renderLines();

    rawRows = rows;

    blocks = E.paymentBlocks(rows);

    if(!blocks.length){

        throw Error(

            'No FOLDER / PROFILE # and amount header found.'

        );

    }

    $('trmBlockWrap').hidden = blocks.length < 2;

    $('trmBlock').replaceChildren(

        ...blocks.map((b,i) =>

            new Option(

                b.heading +

                ' · row ' +

                (b.header+1),

                String(i)

            )

        )

    );

    importBlock(0);

}


/* ==========================================================
   IMPORT SELECTED PAYMENT CHUNK
   ========================================================== */

function importBlock(i){

    imported = null;

    renderLines();

    const b = blocks[i];

    if(!b){

        throw Error('Choose a valid payment chunk.');

    }

    imported = E.parseSheet(

        rawRows.slice(b.start,b.end)

    );

    imported.lines.forEach(

        x => x.row += b.start

    );

    sourceNote = 'Imported invoice details';

    if(imported.reference){

        $('trmReference').value = imported.reference;

    }

    renderLines();

    message(

        'Invoice lines imported. Review the currency ' +

        'and payment totals.',

        'good'

    );

}


/* ==========================================================
   DAILY SUPPLIER SHEET IMPORT
   ========================================================== */

function loadDaily(d){

    imported = null;

    renderLines();

    if(!d.rows.length){

        throw Error(

            'No Daily Supplier Sheet rows selected.'

        );

    }

    const suppliers = [

        ...new Set(

            d.rows.map(

                x => String(x.supplier || '').trim()

            ).filter(Boolean)

        )

    ];

    if(suppliers.length > 1){

        throw Error(

            'Select Daily Supplier Sheet records for ' +

            'one supplier per invoice request.'

        );

    }

    const rows = d.rows.map((x,i) => ({

        row:i+1,

        folder:String(x.folder || ''),

        amount:E.money(x.amount),

        sheetGBP:null,

        invoice:'',

        service:'',

        remarks:''

    }));

    rows.forEach(x => {

        E.folder(x.folder);

        if(x.amount <= 0){

            throw Error(

                'Daily Supplier Sheet contains ' +

                'a non-positive amount.'

            );

        }

    });

    imported = {

        lines:rows,

        currency:'',

        reference:'',

        warnings:[]

    };

    sourceNote =

        'Daily Supplier Sheet selection' +

        (suppliers.length

            ? ' · suppliers: '+suppliers.join(', ')

            : '');

    renderLines();

    message(

        'Selected Daily Supplier Sheet rows imported. ' +

        'Choose the paid payment and confirm the currency.',

        'good'

    );

}


/* ==========================================================
   BUILD AND VALIDATE REQUEST
   ========================================================== */

function payload(){

    sessionOK();

    const r = selectedRequest();

    if(!r){

        throw Error(

            'Select an existing Paid payment request.'

        );

    }

    if(!imported){

        throw Error(

            'Import invoice folder lines first.'

        );

    }

    if(

        imported.currency &&

        imported.currency !== r.currency

    ){

        throw Error(

            'The Excel currency differs from ' +

            'the selected payment currency.'

        );

    }

    return P.validate({

        version:1,

        source:'SPMS',

        paymentId:r.id,

        company:r.company,

        vendor:r.vendor,

        reference:val('trmReference'),

        supplier:val('trmSupplier'),

        currency:r.currency,

        date:val('trmPostDate'),

        branch:val('trmBranch'),

        requestedAmount:E.money(

            String(r.amount)

        ),

        bankDebit:E.money(

            val('trmBankDebit')

        ),

        charges:E.money(

            val('trmCharges'),

            {blank:true}

        ),

        bankDescription:val(

            'trmBankDescription'

        ),

        chargesDescription:val(

            'trmChargesDescription'

        ),

        stripTL:$('trmNormalize').checked,

        lines:imported.lines

    });

}


/* ==========================================================
   REQUEST PREVIEW
   ========================================================== */

function showPreview(p){

    const plan = E.prepare(p.lines,p);

    $('trmPreview').innerHTML = `

        <div>

            <small>Source payment</small>

            <b>

                ${esc(p.currency)}

                ${E.fmt(p.requestedAmount)}

            </b>

        </div>

        <div>

            <small>Bank total</small>

            <b>${E.gbp(plan.bankTotal)}</b>

        </div>

        <div>

            <small>Trade invoice target</small>

            <b>${E.gbp(plan.target)}</b>

        </div>

        <div>

            <small>Folder groups</small>

            <b>${plan.folders.length}</b>

        </div>

        <div>

            <small>Reference</small>

            <b>${esc(p.reference)}</b>

        </div>

        <div>

            <small>Supplier</small>

            <b>${esc(p.supplier)}</b>

        </div>

    `;

}


/* ==========================================================
   DOWNLOAD REQUEST JSON
   ========================================================== */

function download(p){

    const blob = new Blob(

        [JSON.stringify(p,null,2)],

        {type:'application/json'}

    );

    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');

    a.href = url;

    a.download =

        p.reference

        .replace(/[^a-z0-9 -]/gi,'_')

        .slice(0,70) +

        '-TRM-request.json';

    a.click();

    setTimeout(

        () => URL.revokeObjectURL(url),

        1000

    );

}


/* ==========================================================
   PREVENT MULTIPLE SUBMISSIONS
   ========================================================== */

async function run(fn){

    if(requestBusy) return;

    requestBusy = true;

    const btns = [

        'trmSend',

        'trmDownload',

        'trmValidate'

    ].map($);

    btns.forEach(b => {

        if(b) b.disabled = true;

    });

    try{

        await fn();

    }catch(e){

        message(

            e.message || String(e),

            'error'

        );

    }finally{

        requestBusy = false;

        btns.forEach(b => {

            if(b){

                b.disabled =

                    b.id === 'trmSend' &&

                    b.textContent.startsWith('Request sent');

            }

        });

    }

}


/* ==========================================================
   EXPORT TO EXISTING SPMS APP.JS
   ========================================================== */

root.SPMSTrade = {

    render,

    select:id => {

        selectedId = id;

        imported = null;

        sourceNote = '';

    },

    hasDraft:userId => !!draft(userId),

    reset

};

})(globalThis);
