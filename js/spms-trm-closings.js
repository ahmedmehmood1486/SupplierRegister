/* SPMS TRM Closings — draft import, history and approvers.
   Requires the existing SPMS Supabase Auth client, XlsxReader and InvoiceEngine.
   No live-closing, worker claim, or posting operation is exposed here. */
(function(root) {
    'use strict';

    const tidy = v => String(v ?? '').replace(/\u00a0/g, ' ').trim();
    const heading = v => tidy(v).toUpperCase().replace(/[.#]/g, '').replace(/\s+/g, ' ');
    const esc = v => tidy(v).replace(/[&<>"']/g, c =>
        ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const supported = new Set(['tickets','aviate','aviate ticket','aviate tickets','hotel','transfers','transport','visa','visas']);
    const CURRENCIES = new Set(['GBP','SAR','USD','EUR','AED','PKR','CAD','AUD','QAR','OMR','KWD','BHD','CHF','JPY','INR','TRY','THB','IDR']);
    const currencyCode = v => {
        const x = tidy(v).toUpperCase();
        if (!x) return null;
        if (!CURRENCIES.has(x)) throw Error('Unsupported currency: ' + x);
        return x;
    };
    function amountCell(value, suppliedCurrency) {
        let s = tidy(value), negative = false, code = null;
        if (!s) throw Error('Amount is required.');
        if (/^\(.*\)$/.test(s)) {
            negative = true; s = s.slice(1,-1).trim();
        }
        if (s.startsWith('-')) {
            if (negative) throw Error('Invalid negative amount.');
            negative = true; s = s.slice(1).trim();
        }
        const takeCode = c => {
            const normalized = currencyCode(c);
            if (code && code !== normalized) throw Error('Conflicting amount currencies.');
            code = normalized;
        };
        const prefix = s.match(/^([A-Za-z]{3})\s*/);
        if (prefix) { takeCode(prefix[1]); s = s.slice(prefix[0].length).trim(); }
        if (s.startsWith('-')) {
            if (negative) throw Error('Invalid negative amount.');
            negative = true; s = s.slice(1).trim();
        }
        const suffix = s.match(/\s*([A-Za-z]{3})$/);
        if (suffix) { takeCode(suffix[1]); s = s.slice(0,-suffix[0].length).trim(); }
        if (s.startsWith('£') || s.startsWith('€')) {
            takeCode(s[0] === '£' ? 'GBP' : 'EUR');
            s = s.slice(1).trim();
        } else if (s.startsWith('$')) {
            if (!['USD','CAD','AUD'].includes(code || suppliedCurrency))
                throw Error('Choose the currency for $ amounts.');
            s = s.slice(1).trim();
        }
        if (!/^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?$/.test(s))
            throw Error('Invalid amount: ' + tidy(value));
        const [whole, fraction=''] = s.replace(/,/g,'').split('.');
        if (whole.length > 12) throw Error('Amount exceeds database precision.');
        const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2,'0'));
        if (suppliedCurrency && code && suppliedCurrency !== code)
            throw Error('Amount currency conflicts with the supplied currency.');
        return {amount: minorString(negative ? -minor : minor), currency: code || suppliedCurrency || null};
    }
    function minorString(n) {
        const sign = n < 0n ? '-' : '';
        const a = n < 0n ? -n : n;
        return sign + (a/100n).toString() + '.' + (a%100n).toString().padStart(2,'0');
    }
    const toMinor = s => {
        const v = String(s);
        const n = BigInt(v.replace('-','').replace('.',''));
        return v.startsWith('-') ? -n : n;
    };
    const names = {
        folder: ['FOLDER','FOLDERS','FOLDER NO','FOLDER NUMBER','PROFILE','PROFILE NO'],
        invoice: ['SUPPLIER INV','SUPPLIER INVOICE','INVOICE','REFERENCE'],
        pax: ['PAX NAME','PAX','PASSENGER NAME'],
        service: ['PMT FOR','PAYMENT FOR','SERVICE'],
        cost: ['TOTAL COST','TOTAL AMOUNT','AMOUNT','COST','COMMISSION'],
        currency: ['CURRENCY','CUR','CCY'],
        month: ['CLOSING MONTH','MONTH']
    };
    function indexFor(h, k) {
        const found = h.map((v,i)=>names[k].includes(v)?i:-1).filter(i=>i>=0);
        if(found.length>1) throw Error('Duplicate '+k+' column.');
        return found[0] ?? -1;
    }
    function monthValue(value) {
        const s = tidy(value);
        if (/^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(s)) return s.slice(0,7);
        const m = s.match(/^(0?[1-9]|1[0-2])[\/ -](\d{4})$/);
        if(m) return m[2]+'-'+m[1].padStart(2,'0');
        const n = s.match(/^([a-z]+)[ ,/-]+(\d{4})$/i);
        if(n) {
            const i = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(n[1].slice(0,3).toLowerCase());
            if(i>=0) return n[2]+'-'+String(i+1).padStart(2,'0');
        }
        throw Error('Closing month must be YYYY-MM (e.g. 2026-12).');
    }
    function parseRows(raw, opts) {
        const mode = opts.mode;
        if (!['supplier_payment','commission'].includes(mode)) throw Error('Select a closing type.');
        if (!Array.isArray(raw)) throw Error('No spreadsheet rows supplied.');
        const headers = raw.map((r,i) => {
            const h=r.map(heading);
            return h.some(x=>names.folder.includes(x)) && h.some(x=>names.cost.includes(x)) ? i : -1;
        }).filter(i=>i>=0);
        if(!headers.length) throw Error('No FOLDER and TOTAL COST / AMOUNT / COMMISSION headers found.');
        if(headers.length>1) throw Error('More than one payment block found. Import one block at a time.');
        const hi=headers[0], h=raw[hi].map(heading);
        const idx=Object.fromEntries(Object.keys(names).map(k=>[k,indexFor(h,k)]));
        if(mode==='supplier_payment' && (idx.invoice<0 || idx.service<0))
            throw Error('Supplier payment requires SUPPLIER INV. and PMT. FOR columns.');
        const fallback = currencyCode(opts.defaultCurrency);
        const rows=[];
        for(let i=hi+1;i<raw.length;i++) {
            const r=raw[i] || [];
            if(r.every(x=>!tidy(x))) continue;
            const get=k => idx[k]>=0?tidy(r[idx[k]]):'';
            let folder=get('folder');
            if(/^(TOTALS?|GRAND TOTAL|SUBTOTAL)$/i.test(folder)) break;
            try {
                if(!/^\d{1,30}$/.test(folder))
                    throw Error('Invalid folder number. Remove any extra titles or unlabeled total rows.');
                let invoice=get('invoice'), service=get('service'), pax=get('pax');
                let rawAmount=get('cost'), supplied = get('currency') ? currencyCode(get('currency')) : null;
                // Accounting spreadsheet layouts may place a currency code and numeric amount
                // in adjacent cells under a two-column merged TOTAL COST header.
                if((CURRENCIES.has(rawAmount.toUpperCase()) || ['£','$','€'].includes(rawAmount) || rawAmount==='') &&
                   !heading(h[idx.cost+1]) && tidy(r[idx.cost+1])) {
                    if(CURRENCIES.has(rawAmount.toUpperCase())) {
                        const code=currencyCode(rawAmount);
                        if(supplied && supplied!==code) throw Error('Conflicting currency columns.');
                        supplied=code;
                        rawAmount=tidy(r[idx.cost+1]);
                    } else rawAmount=(rawAmount ? rawAmount+' ' : '')+tidy(r[idx.cost+1]);
                }
                // Explicit per-row/amount currency overrides the batch fallback.
                const inferred=/(?:^[\s(-]*[A-Za-z]{3}\b|\b[A-Za-z]{3}\s*\)?$|[£€])/.test(rawAmount);
                const parsed=amountCell(rawAmount, supplied || (inferred?null:fallback));
                if(!parsed.currency) parsed.currency=fallback;
                let closingMonth=null;
                if(mode==='supplier_payment') {
                    if(!invoice || invoice.length>200) throw Error('Supplier invoice is required (1–200 characters).');
                    service=service.toLowerCase().replace(/\s+/g,' ');
                    if(!supported.has(service)) throw Error('Invalid PMT. FOR: ' + get('service'));
                    if(!parsed.currency) throw Error('Set the row or default payment currency.');
                    if(pax.length>250) throw Error('Passenger name exceeds 250 characters.');
                } else {
                    invoice=invoice || tidy(opts.defaultDescription);
                    if(!/^(Cancellation|Loss Adjustment)$/i.test(invoice)) throw Error('Select Cancellation or Loss Adjustment.');
                    invoice=invoice.toLowerCase()==='cancellation'?'Cancellation':'Loss Adjustment';
                    closingMonth=monthValue(get('month') || opts.defaultMonth);
                    if(toMinor(parsed.amount)===0n) throw Error('Commission amount cannot be zero.');
                    service=null; pax=null;
                }
                rows.push({folder,supplier_invoice:invoice,pax_name:pax||null,
                    payment_for:service||null,amount:parsed.amount,currency:parsed.currency,closing_month:closingMonth});
            } catch(err) {
                throw Error('Sheet row '+(i+1)+': '+err.message);
            }
            if(rows.length>1000) throw Error('Split the sheet into chunks of at most 1,000 rows.');
        }
        if(!rows.length) throw Error('No closing rows found.');
        return rows;
    }
    function totals(rows) {
        const result=new Map();
        for(const row of rows) {
            const key=row.currency || 'Folder base currency';
            result.set(key,(result.get(key)||0n)+toMinor(row.amount));
        }
        return [...result].map(([currency,amount])=>({currency,amount:minorString(amount)}));
    }
    function pkDate() {
        const p = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Karachi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
        return ['year','month','day'].map(k=>p.find(x=>x.type===k).value).join('-');
    }
    function csvCell(v, numeric=false) {
        let s=String(v??'');
        // Protect Excel from formula injection in text exported from TRM or uploads.
        if(!numeric && /^[\s]*[=+\-@]/.test(s)) s="'"+s;
        return '"'+s.replace(/"/g,'""')+'"';
    }
    function rowsCSV(rows, mode) {
        const commission=mode==='commission';
        const keys=commission ?
          ['folder','supplier_invoice','lead_pax_name','booked_by','source_amount','source_currency','closing_month','remarks','trm_record_number'] :
          ['folder','supplier_invoice','pax_name','payment_for','booked_by','source_amount','source_currency','remarks','trm_record_number'];
        const headers=commission ?
          ['FOLDER','SUPPLIER INVOICE','PAX NAME','SALE PERSON','AMOUNT','CURRENCY','CLOSING MONTH','REMARKS','TRM RECORD #'] :
          ['FOLDER','SUPPLIER INV.','PAX NAME','PMT. FOR','SALE PERSON','TOTAL COST','CURRENCY','REMARKS','TRM RECORD #'];
        return '\uFEFF'+[headers.map(x=>csvCell(x)).join(','),...rows.map(r=>keys.map(k=>csvCell(r[k],k==='source_amount')).join(','))].join('\r\n');
    }

    function render(host,ctx) {
        if(ctx.current?.role!=='Admin' || !ctx.requireSession()) return;
        const area=document.createElement('section');
        host.replaceChildren(area);
        const $=id=>area.querySelector('#'+id);
        const client=()=>root.spmsSupabase;
        const active=()=>area.isConnected && ctx.requireSession();
        let mode='supplier_payment', raw=null, workbook=null, preview=null, requestKey=null, saveBusy=false, settingsOK=false, historySeq=0, importSeq=0, draftUncertain=false;
        const today=pkDate();
        area.innerHTML=`
            <div class="trm-panel">
                <div class="trm-panel-head"><h2>TRM Closings</h2><span class="trm-badge warn" id="clStatus">Checking database…</span></div>
                <p class="muted">Prepare closing batches for TRM. This installation saves drafts only; it cannot create live closings.</p>
                <div class="trm-actions" role="group" aria-label="Closing type">
                    <button type="button" class="btn btn-primary" id="clSupplierMode">Supplier Payment Closings</button>
                    <button type="button" class="btn btn-light" id="clCommissionMode">Commission &amp; Loss Closings</button>
                </div>
                <div id="clMessage" role="status" hidden></div>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
                    <div class="field"><label for="clReference">Batch reference</label><input id="clReference" maxlength="180" placeholder="Payment batch or adjustment name"></div>
                    <div class="field" id="clSupplierField"><label for="clSupplier">Exact TRM supplier name</label><input id="clSupplier" maxlength="200" placeholder="e.g. AL TAIF"></div>
                    <div class="field" id="clDateField"><label for="clDate">Closing date</label><input id="clDate" type="date" value="${today}"></div>
                    <div class="field"><label for="clCurrency">Default source currency</label><select id="clCurrency"><option value="">Use row currency / folder base (commission)</option>${[...CURRENCIES].map(x=>'<option>'+x+'</option>').join('')}</select></div>
                    <div class="field" id="clDescriptionField" hidden><label for="clDescription">Default adjustment type</label><select id="clDescription"><option>Cancellation</option><option>Loss Adjustment</option></select></div>
                    <div class="field" id="clMonthField" hidden><label for="clMonth">Default closing month</label><input id="clMonth" type="month" value="${today.slice(0,7)}"></div>
                </div>
                <div class="field"><label for="clFile">Upload Excel (.xlsx) or CSV / TSV</label><input id="clFile" type="file" accept=".xlsx,.csv,.tsv,.txt"></div>
                <div class="field" id="clSheetField" hidden><label for="clSheet">Worksheet</label><select id="clSheet"></select></div>
                <div class="field"><label for="clPaste">Or paste your payment chunk</label><textarea id="clPaste" rows="6" placeholder="FOLDER\tSUPPLIER INV.\tPAX NAME\tPMT. FOR\tSALE PERSON\tTOTAL COST\tREMARKS"></textarea></div>
                <div class="trm-actions"><button class="btn btn-light" id="clPreview" type="button">Preview rows</button><button class="btn btn-primary" id="clSave" type="button" disabled>Save draft</button></div>
                <div id="clPreviewArea"></div>
            </div>
            <div class="trm-panel">
                <div class="trm-panel-head"><h2>Closing batches</h2><button type="button" class="btn btn-light btn-small" id="clRefresh">Refresh</button></div>
                <div id="clHistory" aria-live="polite">Loading…</div>
                <div id="clBatchRows"></div>
            </div>
            <div class="trm-panel">
                <div class="trm-panel-head"><h2>Loss approvers</h2><button class="btn btn-light btn-small" id="clRefreshApprovers">Refresh</button></div>
                <p class="muted">Only negative commission requires loss approval. Supplier credit notes do not.</p>
                <div id="clApproverList"></div>
                <form id="clApproverForm" class="trm-actions"><input class="btn btn-light" id="clApproverName" maxlength="120" placeholder="Add another approver" required><button type="submit" class="btn btn-primary btn-small">Add name</button></form>
                <p id="clApproverMessage" role="status"></p>
            </div>`;
        function message(text,kind='warn') {
            const b=$('clMessage'); b.hidden=false; b.className='trm-notice '+kind; b.textContent=text;
        }
        function invalidate() {
            preview=null; requestKey=null; $('clSave').disabled=true; $('clPreviewArea').replaceChildren();
        }
        function chooseMode(next) {
            if(saveBusy) return;
            mode=next; invalidate();
            const commission=mode==='commission';
            $('clSupplierMode').className='btn '+(commission?'btn-light':'btn-primary');
            $('clCommissionMode').className='btn '+(commission?'btn-primary':'btn-light');
            $('clSupplierField').hidden=commission; $('clDateField').hidden=commission;
            $('clDescriptionField').hidden=!commission; $('clMonthField').hidden=!commission;
            $('clPaste').placeholder=commission?'FOLDER\tSUPPLIER INVOICE\tAMOUNT\tCLOSING MONTH':'FOLDER\tSUPPLIER INV.\tPAX NAME\tPMT. FOR\tSALE PERSON\tTOTAL COST\tREMARKS';
        }
        $('clSupplierMode').onclick=()=>chooseMode('supplier_payment');
        $('clCommissionMode').onclick=()=>chooseMode('commission');
        for(const id of ['clReference','clSupplier','clDate','clCurrency','clDescription','clMonth']) {
            $(id).addEventListener('input',invalidate);
            $(id).addEventListener('change',invalidate);
        }
        $('clPaste').addEventListener('input',()=>{
            importSeq++; raw=null; workbook=null; $('clFile').value=''; $('clSheetField').hidden=true;
            invalidate();
        });
        async function selectSheet() {
            const seq=++importSeq; invalidate();
            try {
                if(!workbook) return;
                const rows=await workbook.readSheet(Number($('clSheet').value));
                if(!active() || seq!==importSeq) return;
                raw=rows; message('Worksheet loaded. Click Preview rows.','good');
            } catch(e) { if(active() && seq===importSeq) message(e.message,'error'); }
        }
        $('clSheet').onchange=selectSheet;
        $('clFile').onchange=async()=>{
            const seq=++importSeq; invalidate(); raw=null; workbook=null; $('clPaste').value=''; $('clSheetField').hidden=true;
            try {
                const file=$('clFile').files[0]; if(!file) return;
                if(file.size>20*1024*1024) throw Error('File exceeds 20 MB.');
                if(/\.xlsx$/i.test(file.name)) {
                    if(!root.XlsxReader) throw Error('Excel reader is not loaded.');
                    const w=await root.XlsxReader.open(file);
                    if(!active() || seq!==importSeq) return;
                    workbook=w; $('clSheet').replaceChildren(...w.sheets.map((n,i)=>{
                        const e=document.createElement('option'); e.value=String(i); e.textContent=n; return e;
                    }));
                    $('clSheetField').hidden=false; await selectSheet();
                } else {
                    const text=await file.text();
                    if(!active() || seq!==importSeq) return;
                    raw=root.InvoiceEngine.parseDelimited(text);
                    message('File loaded. Click Preview rows.','good');
                }
            } catch(e) { if(active() && seq===importSeq) message(e.message,'error'); }
        };
        $('clPreview').onclick=()=>{
            if(!active() || saveBusy) return;
            invalidate();
            try {
                const data=raw || (tidy($('clPaste').value)?root.InvoiceEngine.parseDelimited($('clPaste').value):null);
                if(!data) throw Error('Upload or paste a closing sheet.');
                const rows=parseRows(data,{mode,defaultCurrency:$('clCurrency').value,defaultDescription:$('clDescription').value,defaultMonth:$('clMonth').value});
                const reference=tidy($('clReference').value), supplier=mode==='commission'?'INHOUSE':tidy($('clSupplier').value);
                const closingDate=mode==='commission'?null:$('clDate').value;
                if(!reference || !supplier || (mode==='supplier_payment'&&!closingDate)) throw Error('Enter batch reference, supplier and closing date.');
                preview={mode,reference,supplier,closingDate,rows};
                requestKey=crypto.randomUUID();
                const table=rows.map((r,i)=>`<tr><td>${i+1}</td><td>${esc(r.folder)}</td><td>${esc(r.supplier_invoice)}</td><td>${esc(mode==='commission'?r.closing_month:r.payment_for)}</td><td>${esc(r.currency||'Folder base')}</td><td>${esc(r.amount)}</td><td>Pending TRM check</td></tr>`).join('');
                $('clPreviewArea').innerHTML=`<div class="trm-details"><div><small>Rows preserved</small><b>${rows.length}</b></div>${totals(rows).map(t=>`<div><small>${esc(t.currency)}</small><b>${esc(t.amount)}</b></div>`).join('')}</div><div class="table-wrap"><table><thead><tr><th>Row</th><th>Folder</th><th>Supplier Invoice</th><th>${mode==='commission'?'Closing month':'PMT. FOR'}</th><th>Currency</th><th>Amount</th><th>Remarks</th></tr></thead><tbody>${table}</tbody></table></div>`;
                $('clSave').disabled=!settingsOK || draftUncertain;
                message('Preview ready. Repeated references remain separate rows.','good');
            } catch(e) { message(e.message,'error'); }
        };
        $('clSave').onclick=async()=>{
            if(!active() || saveBusy || !preview || !settingsOK || draftUncertain) return;
            saveBusy=true; $('clSave').disabled=true; $('clPreview').disabled=true;
            const p=preview, key=requestKey;
            try {
                const {data,error}=await client().rpc('spms_trm_closing_import',{
                    p_request_key:key,p_mode:p.mode,p_batch_reference:p.reference,p_supplier:p.supplier,
                    p_closing_date:p.closingDate,p_rows:p.rows
                });
                if(error) throw Error(error.message);
                if(!data?.batch_id || data.status!=='draft' || data.row_count!==p.rows.length)
                    throw Error('Draft save response could not be verified.');
                if(!active()) return;
                invalidate();
                message('Draft saved: '+data.row_count+' rows. No TRM posting was requested.','good');
                await refreshHistory();
            } catch(e) {
                if(active()) {
                    draftUncertain=true;
                    message('Draft save was not confirmed: '+e.message+' Review Closing batches and reload the page before attempting another import.','error');
                    await refreshHistory();
                }
            } finally {
                saveBusy=false;
                if(active()) $('clPreview').disabled=false;
            }
        };
        function downloadBatch(batch,rows) {
            const blob=new Blob([rowsCSV(rows,batch.mode)],{type:'text/csv;charset=utf-8'});
            const url=URL.createObjectURL(blob); const a=document.createElement('a');
            a.href=url; a.download='TRM_Closing_'+batch.id+'.csv'; a.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
        }
        let detailSeq=0;
        async function showBatch(batch) {
            if(!active()) return;
            const seq=++detailSeq, pane=$('clBatchRows'); pane.textContent='Loading rows…';
            try {
                const {data,error}=await client().from('spms_trm_closing_rows')
                    .select('row_number,folder,supplier_invoice,pax_name,payment_for,source_amount,source_currency,closing_month,booked_by,lead_pax_name,remarks,status,trm_record_number')
                    .eq('batch_id',batch.id).order('row_number').limit(1000);
                if(error) throw Error(error.message);
                if(!active() || seq!==detailSeq) return;
                const r=data||[];
                if(r.length!==batch.row_count) throw Error('Could not verify complete batch rows.');
                pane.innerHTML=`<div class="trm-panel-head" style="margin-top:16px"><h2>${esc(batch.batch_reference)}</h2><button class="btn btn-light btn-small" id="clExport">Export CSV</button></div><div class="table-wrap"><table><thead><tr><th>Row</th><th>Folder</th><th>Invoice</th><th>Amount</th><th>Currency</th><th>Sales person</th><th>Remarks</th></tr></thead><tbody>${r.map(x=>`<tr><td>${esc(x.row_number)}</td><td>${esc(x.folder)}</td><td>${esc(x.supplier_invoice)}</td><td>${esc(x.source_amount)}</td><td>${esc(x.source_currency||'Folder base')}</td><td>${esc(x.booked_by||'Pending')}</td><td>${esc(x.remarks||'Pending TRM check')}</td></tr>`).join('')}</tbody></table></div>`;
                $('clExport').onclick=()=>{if(active())downloadBatch(batch,r);};
            } catch(e) {if(active()&&seq===detailSeq)pane.textContent='Cannot load batch: '+e.message;}
        }
        async function refreshHistory() {
            if(!active())return;
            const seq=++historySeq;
            try {
                const {data,error}=await client().from('spms_trm_closing_batches')
                    .select('id,mode,batch_reference,supplier,closing_date,row_count,status,created_at')
                    .order('created_at',{ascending:false}).limit(100);
                if(error)throw Error(error.message);
                if(!active()||seq!==historySeq)return;
                const history=data||[];
                if(!history.length) { $('clHistory').textContent='No closing batches yet.'; return; }
                $('clHistory').innerHTML='<div class="table-wrap"><table><thead><tr><th>Batch reference</th><th>Mode</th><th>Supplier</th><th>Rows</th><th>Status</th><th></th></tr></thead><tbody>'+history.map((b,i)=>`<tr><td>${esc(b.batch_reference)}</td><td>${b.mode==='commission'?'Commission':'Supplier payment'}</td><td>${esc(b.supplier)}</td><td>${esc(b.row_count)}</td><td>${esc(b.status)}</td><td><button type="button" class="btn btn-light btn-small" data-batch-index="${i}">View</button></td></tr>`).join('')+'</tbody></table></div>';
                $('clHistory').querySelectorAll('[data-batch-index]').forEach(b=>b.onclick=()=>showBatch(history[Number(b.dataset.batchIndex)]));
            } catch(e) { if(active()&&seq===historySeq)$('clHistory').textContent='Closing history unavailable: '+e.message; }
        }
        $('clRefresh').onclick=refreshHistory;
        async function refreshApprovers() {
            if(!active())return;
            try {
                const {data,error}=await client().from('spms_trm_closing_approvers').select('name,active').eq('active',true).order('name');
                if(error)throw Error(error.message);
                if(!active())return;
                const list=data||[];
                $('clApproverList').innerHTML=list.length?list.map(x=>`<span class="trm-badge" style="margin:3px">${esc(x.name)}</span>`).join(''):'No saved approvers.';
            } catch(e) {if(active())$('clApproverList').textContent='Cannot load approvers: '+e.message;}
        }
        $('clRefreshApprovers').onclick=refreshApprovers;
        $('clApproverForm').onsubmit=async e=>{
            e.preventDefault(); if(!active())return;
            const name=tidy($('clApproverName').value), button=$('clApproverForm').querySelector('button');
            if(button.disabled || name.length<2)return;
            button.disabled=true;
            try{
                const {data,error}=await client().rpc('spms_trm_closing_add_approver',{p_name:name});
                if(error)throw Error(error.message);
                if(!data?.id)throw Error('Approver save not confirmed.');
                if(active()){$('clApproverName').value='';$('clApproverMessage').textContent='Approver saved.';await refreshApprovers();}
            }catch(e){if(active())$('clApproverMessage').textContent=e.message;}
            finally{if(active())button.disabled=false;}
        };
        async function settings(){
            try{
                const {data,error}=await client().from('spms_trm_closing_settings').select('live_posting_enabled').eq('singleton',true).single();
                if(error)throw Error(error.message);
                if(!active())return;
                if(data?.live_posting_enabled!==false)throw Error('Unexpected live-posting configuration; draft import disabled.');
                settingsOK=true; $('clStatus').textContent='Draft only · Live posting disabled';
                if(preview)$('clSave').disabled=draftUncertain;
            }catch(e){if(active()){settingsOK=false;$('clStatus').textContent='Database unavailable';$('clSave').disabled=true;message(e.message,'error');}}
        }
        chooseMode(mode);
        void settings(); void refreshHistory(); void refreshApprovers();
    }

    const api={render,parseRows,amountCell,totals,rowsCSV};
    if(typeof module!=='undefined'&&module.exports)module.exports=api;
    root.SPMSClosings=api;
})(globalThis);
