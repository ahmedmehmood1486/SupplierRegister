/* SPMS TRM Closings — batch drafts, FX, scans and explicit admin approval.
   Uses existing authenticated RPCs; never writes directly to TRM or claims jobs. */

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
        month: ['CLOSING MONTH','MONTH'],
        rate: ['RATE','EXCHANGE RATE','FX RATE','CONVERSION RATE']
    };
    function indexFor(h, k) {
        const found = h.map((v,i)=>names[k].includes(v)?i:-1).filter(i=>i>=0);
        if(found.length>1) throw Error('Duplicate '+k+' column.');
        return found[0] ?? -1;
    }
    const BASES = ['GBP','CAD','USD'];
    function validRate(value) {
        const s=tidy(value);
        if(!/^[0-9]{1,10}(\.[0-9]{1,10})?$/.test(s) || !/[1-9]/.test(s))
            throw Error('Exchange rate must be positive, with up to 10 decimal places.');
        return s;
    }
    // Exact decimal arithmetic, matching PostgreSQL round(numeric, 2), including refunds.
    function convertedAmount(sourceAmount, rate) {
        const [whole,fraction='']=validRate(rate).split('.');
        const divisor=BigInt(whole+fraction);
        const minor=toMinor(amountCell(sourceAmount,null).amount);
        const magnitude=minor<0n?-minor:minor;
        const numerator=magnitude*10n**BigInt(fraction.length);
        let rounded=numerator/divisor;
        if((numerator%divisor)*2n>=divisor) rounded++;
        if(rounded>=100000000000000n) throw Error('Converted amount exceeds database precision.');
        return minorString(minor<0n?-rounded:rounded);
    }
    function fxFields(sourceAmount, sourceCurrency, rateValue, baseValue, amountValue) {
        const hasRate=tidy(rateValue)!=='', hasAmount=tidy(amountValue)!=='';
        if(!hasRate&&!hasAmount) return {};
        const base=tidy(baseValue).toUpperCase();
        if(!BASES.includes(base)) throw Error('Select the quoted base currency (GBP, CAD or USD) for the rate/amount.');
        if(!sourceCurrency) throw Error('Select a source currency before entering exchange-rate details.');
        const rate=hasRate?validRate(rateValue):null;
        if(rate && sourceCurrency===base && Number(rate)!==1)
            throw Error('Same-currency rows must use a rate of 1.');
        const source=amountCell(sourceAmount,null).amount;
        const quoted=hasAmount?amountCell(amountValue,base).amount:null;
        const calculated=rate?convertedAmount(source,rate):sourceCurrency===base?source:null;
        if(quoted!==null && calculated!==null && quoted!==calculated)
            throw Error('Quoted '+base+' amount '+quoted+' differs from source amount divided by rate ('+calculated+').');
        if(quoted!==null && calculated===null &&
            ((toMinor(quoted)<0n && toMinor(source)>0n)||(toMinor(quoted)>0n && toMinor(source)<0n)||
             (toMinor(source)===0n && toMinor(quoted)!==0n)))
            throw Error('Quoted amount has an inconsistent sign.');
        return {input_fx_rate:rate,input_fx_base_currency:base,input_fx_base_amount:quoted};
    }
    function displayFx(row) {
        const base=row.input_fx_base_currency;
        if(!base) return 'Not supplied';
        const rate=row.input_fx_rate;
        let amount=row.input_fx_base_amount;
        try {
            if(amount===null || amount===undefined) amount=rate?convertedAmount(row.source_amount??row.amount,rate):null;
        } catch(_) { return base+' · Review rate'; }
        return [amount!==null&&amount!==undefined?base+' '+amount:base,rate?'Rate '+rate:null]
            .filter(Boolean).join(' · ');
    }
    function quotedColumn(headers) {
        const matches=headers.flatMap((h,i)=>{
            const m=h.match(/^(?:AMOUNT IN |AMOUNT \(?|)(GBP|CAD|USD)(?: AMOUNT|\))?$/);
            // Bare currency codes are not treated as amount-column headers.
            return m && h!==m[1]?[{index:i,base:m[1]}]:[];
        });
        if(matches.length>1) throw Error('More than one quoted base amount column. Import one quoted currency per sheet.');
        return matches[0]??null;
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
    function normalizeBatchFX(rows) {
        const withFX = rows.filter(r => r.input_fx_base_currency ||
            r.input_fx_rate != null || r.input_fx_base_amount != null);
        if (!withFX.length) return rows;

        const bases = new Set(withFX.map(r => r.input_fx_base_currency));
        if (bases.size !== 1 || !BASES.includes([...bases][0]))
            throw Error('Use one quoted base currency for the entire batch.');

        const rateRows = withFX.filter(r => r.input_fx_rate != null);
        if (!rateRows.length) throw Error('Enter one rate for the entire batch.');
        const rate = validRate(rateRows[0].input_fx_rate);

        const rateKey = value => {
            const [whole, frac = ''] = validRate(value).split('.');
            return BigInt(whole + frac.padEnd(10,'0')).toString();
        };
        if (rateRows.some(r => rateKey(r.input_fx_rate) !== rateKey(rate)))
            throw Error('Use one exchange rate for the entire batch.');

        const base = [...bases][0];
        const sources = new Set(rows.map(r => r.currency));
        if (sources.size !== 1 || ![...sources][0])
            throw Error('Split mixed or unspecified source currencies before applying batch FX.');

        return rows.map(r => {
            const fx=fxFields(r.amount,r.currency,rate,base,r.input_fx_base_amount ?? '');
            return {...r,...fx,input_fx_base_amount:convertedAmount(r.amount,rate)};
        });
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
        const quoted=quotedColumn(h);
        const chosenBase=tidy(opts.fxBase).toUpperCase();
        if(quoted&&chosenBase&&quoted.base!==chosenBase) throw Error('Quoted base currency selection conflicts with the sheet header.');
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
                const fx=fxFields(parsed.amount,parsed.currency,get('rate'),quoted?.base||chosenBase,quoted?tidy(r[quoted.index]):'');
                rows.push({folder,supplier_invoice:invoice,pax_name:pax||null,
                    payment_for:service||null,amount:parsed.amount,currency:parsed.currency,closing_month:closingMonth,...fx});
            } catch(err) {
                throw Error('Sheet row '+(i+1)+': '+err.message);
            }
            if(rows.length>1000) throw Error('Split the sheet into chunks of at most 1,000 rows.');
        }
        if(!rows.length) throw Error('No closing rows found.');
        return normalizeBatchFX(rows);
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
        keys.push('input_fx_rate','input_fx_base_currency','input_fx_base_amount','base_currency','status','status_message');
        headers.push('SUPPLIED FX RATE','QUOTED BASE CURRENCY','SUPPLIED BASE AMOUNT','TRM BASE CURRENCY','SCAN STATUS','SCAN MESSAGE');
        return '\uFEFF'+[headers.map(x=>csvCell(x)).join(','),...rows.map(r=>keys.map(k=>csvCell(r[k],['source_amount','input_fx_rate','input_fx_base_amount'].includes(k))).join(','))].join('\r\n');
    }

    const LIVE_TERMINAL_REVIEW=new Set(['needs_review','cancelled']);
    const LIVE_ACTIVE=new Set(['queued','verifying','saving','saved','closing','unknown']);
    const moneyMinor=v=>toMinor(amountCell(v,null).amount);
    const rowSection=p=>{
        const s=tidy(p).toLowerCase();
        return ['visa','visas'].includes(s)?'visa':
            ['transport','transfer','transfers'].includes(s)?'transport':null;
    };
    // Reserve the shared balance in sheet order. References are scoped to a
    // folder and supplier. A row with prior buying must never be reposted in full.
    function rowEligibility(rows,jobs){
        const plans=new Map(), funds=new Map(),blocked=new Set();
        for(const j of jobs){
            if(!LIVE_TERMINAL_REVIEW.has(j.status)||j.record_number)blocked.add(String(j.folder));
        }
        for(const r of rows){
            const f=String(r.folder), d=r.scan_result||{};
            try{
                const opening=moneyMinor(d.available_balance_observed);
                if(!funds.has(f))funds.set(f,{opening,left:opening,currency:r.base_currency});
                const state=funds.get(f);
                if(state.opening!==opening||state.currency!==r.base_currency)blocked.add(f);
            }catch{blocked.add(f);}
        }
        for(const r of rows){
            const f=String(r.folder),d=r.scan_result||{},state=funds.get(f);
            const put=(note,eligible=false,loss=null)=>plans.set(r.id,{note,eligible,loss});
            try{
                if(r.trm_record_number){put('TRM record exists · '+r.trm_record_number);continue;}
                if(blocked.has(f)){put('Folder on hold · check jobs and refresh balance');continue;}
                const sections=Object.values(d.service_sections||{}),h=d.credit_history;
                if(!tidy(r.supplier_invoice)||d.historical_credit_notes_verified!==true||h?.status!=='history_verified'||
                   !sections.length||sections.some(x=>x.ambiguous_structure!==false)){
                    put('Verify reference and credit history');continue;
                }
                const target=moneyMinor(d.target_in_base),net=moneyMinor(d.verified_net_buying??d.reference_net_buying);
                const val=n=>r.base_currency+' '+minorString(n);
                if(target<=0n){put('Credit or zero amount · review separately');continue;}
                if(net>=target){put('Already covered · '+val(net));continue;}
                if(net!==0n){put('Prior net '+val(net)+' · difference '+val(target-net)+' · verify before posting');continue;}
                if(sections.some(x=>String(x.matched_locked_rows)!=='0'||String(x.matched_unlocked_rows)!=='0')||
                   String(h.matched_reference_records)!=='0'||moneyMinor(h.observed_matched_credit_buying)!==0n){
                    put('Matching TRM history · inspect before posting');continue;
                }
                if(state.left<target){const short=target-(state.left>0n?state.left:0n);put('Insufficient balance · short '+val(short),false,minorString(short));continue;}
                state.left-=target;
                const verified=[d.service_draft_preflight,d.others_draft_preflight].some(p=>p?.status==='draft_values_verified');
                put(verified?'Eligible · awaiting folder authorization':'Eligible · service verification required',true,'0.00');
            }catch{put('Incomplete scan · verify amount and history');}
        }
        return plans;
    }
    function approvalOptions(batch,rows,jobs) {
        const checks=rowEligibility(rows,jobs);
        if(batch.mode!=='supplier_payment'||!['scanned','needs_review'].includes(batch.status)||
            !batch.closing_date||!tidy(batch.supplier)||/^test version/i.test(tidy(batch.batch_reference)))return [];
        // The server remains authoritative. These checks only decide whether
        // the UI should offer an explicit admin authorization.
        const byFolder=new Map();
        for(const row of rows){
            const k=String(row.folder);
            if(!byFolder.has(k))byFolder.set(k,[]);
            byFolder.get(k).push(row);
        }
        const result=[];
        for(const [folder,all] of byFolder){
            let group=all;
            if(!/^\d{1,30}$/.test(folder)||group.length>10||
                jobs.some(j=>String(j.folder)===folder&&!LIVE_TERMINAL_REVIEW.has(j.status)))continue;
            const repeated=group.length>1;
            const saved=group.some(r=>r.scan_result?.service_draft_preflight?.saved_only===true);
            if(!saved){
                const ref=r=>tidy(r.supplier_invoice).toUpperCase().replace(/\s+/g,' ');
                const candidates=all.filter(r=>checks.get(r.id)?.eligible&&
                    [r.scan_result?.service_draft_preflight,r.scan_result?.others_draft_preflight].some(p=>p?.status==='draft_values_verified'));
                // Never split an intentional repeated reference across authorizations.
                group=candidates.filter(r=>!all.some(x=>ref(x)===ref(r)&&!candidates.includes(x)));
                if(!group.length)continue;
            }
            if(saved){
                const first=group[0].scan_result?.service_draft_preflight;
                if(group.length!==2||!group.every((r,i)=>{
                    const p=r.scan_result?.service_draft_preflight;
                    return p?.saved_only===true&&p.status==='saved_values_verified'&&p.section===['visa','transport'][i]&&
                        r.supplier_invoice===group[0].supplier_invoice&&p.selected_supplier_id===first?.selected_supplier_id&&
                        Array.isArray(p.baseline_receipts)&&JSON.stringify(p.baseline_receipts)===JSON.stringify(first?.baseline_receipts)&&
                        ['visa','transport'].every(k=>r.scan_result.service_sections?.[k]?.matched_unlocked_rows===1);
                })) continue;
            }
            const lines=[],keys=new Set();
            let total=0n,opening=null,currency=null,agent=null,valid=true;
            for(const r of group){
                try {
                    const d=r.scan_result;
                    if(!d||!['scanned','needs_review'].includes(r.status)||moneyMinor(r.source_amount)<=0n||
                        !tidy(r.supplier_invoice)||tidy(r.supplier_invoice).toLowerCase()==='test spms'||
                        !BASES.includes(r.base_currency)||!tidy(r.booked_by)||
                        d.scanner_version!=='closing-scan-v8'||d.historical_credit_notes_verified!==true)
                        throw Error('Not ready');
                    const existing=saved||d.service_draft_preflight?.status==='draft_values_verified';
                    const p=existing?d.service_draft_preflight:d.others_draft_preflight;
                    if(!p||p.status!==(saved?'saved_values_verified':'draft_values_verified')||p.save_attempted!==false||
                        p.supplier_verified!==true||p.reference_verified!==true||
                        p.version!==(existing?'service-draft-preflight-v1':'others-draft-preflight-v3'))
                        throw Error('Not verified');
                    const section=existing?p.section:'others';
                    if(existing){
                        if(section!==rowSection(r.payment_for)||p.unrelated_fields_unchanged!==true||
                            !/^\d{1,20}$/.test(p.candidate_key||'')||
                            !/^[0-9a-f]{64}$/.test(p.candidate_hash||'')||
                            !/^[0-9a-f]{64}$/.test(p.expected_reference_hash||''))throw Error('Unverified row identity');
                        const k=section+':'+p.candidate_key;
                        if(keys.has(k))throw Error('Duplicate service');
                        keys.add(k);
                    }
                    const a=p.planned_amounts;
                    const buying=moneyMinor(a.buying),selling=moneyMinor(a.selling),commission=moneyMinor(a.commission);
                    const balance=moneyMinor(d.available_balance_observed);
                    if(a.base_currency!==r.base_currency||a.loss_approval_required!==false||
                        buying<=0n||selling!==buying||commission!==0n||balance<buying)
                        throw Error('Unsupported amount');
                    if(repeated){
                        if(p.shared_folder_probe!==true||d.credit_history?.status!=='history_verified'||
                            String(d.credit_history?.matched_reference_records)!=='0'||
                            moneyMinor(d.credit_history?.observed_matched_credit_buying)!==0n||
                            moneyMinor(d.reference_net_buying)!==0n||moneyMinor(d.target_in_base)!==buying||
                            !d.service_sections||!Object.keys(d.service_sections).length||
                            Object.entries(d.service_sections).some(([k,x])=>x.ambiguous_structure!==false||
                               String(x.matched_locked_rows)!=='0'||String(x.matched_unlocked_rows)!==(saved&&['visa','transport'].includes(k)?'1':'0')))
                            throw Error('History not verified');
                    }else if(p.shared_folder_probe===true){
                        throw Error('Shared folder requires group approval');
                    }
                    if(opening===null){opening=balance;currency=r.base_currency;agent=r.booked_by;}
                    if(balance!==opening||currency!==r.base_currency||agent!==r.booked_by)throw Error('Inconsistent folder');
                    total+=buying;
                    lines.push({id:r.id,row:r.row_number,invoice:r.supplier_invoice,section,supplierId:p.selected_supplier_id||null,
                        buying:minorString(buying),selling:minorString(selling),commission:minorString(commission)});
                }catch(_){valid=false;break;}
            }
            if(valid&&lines.length===group.length&&total<=opening)
                result.push({folder,repeated:repeated||lines.some(l=>l.section!=='others'),saved,currency,total:minorString(total),opening:minorString(opening),
                    remaining:minorString(opening-total),lines});
        }
        return result;
    }
    function latestRows(jobs){
        const map=new Map();
        for(const j of jobs)map.set(j.row_id||j.id,j);
        return [...map.values()];
    }
    const confirmed=j=>j.status==='created'&&/^[-A-Za-z0-9/]{1,80}$/.test(tidy(j.record_number))&&/\d/.test(j.record_number);
    function livePanel(batch,rows,jobs,jobError,enabled,options,completeJobs=false) {
        const previous=jobs.length;
        jobs=latestRows(jobs);
        const trmStatus={queued:'Queued',verifying:'Verifying',saving:'Saving service',saved:'Service saved',
            closing:'Posting closing',created:'Closed',needs_review:'Review required',unknown:'Inspect TRM — do not retry',cancelled:'Cancelled'};
        return `<section style="margin-top:18px"><h3>Live closing approval</h3>
            ${previous>jobs.length?'<p class="muted">Showing the latest attempt per service. Earlier attempts remain in the audit history.</p>':''}
            ${jobs.length?`<div class="table-wrap"><table><thead><tr><th>Folder</th><th>Invoice</th><th>Section</th><th>Closing amount</th><th>Status</th><th>TRM record</th></tr></thead><tbody>
            ${jobs.map(j=>`<tr><td>${esc(j.folder)}</td><td>${esc(j.supplier_invoice)}</td><td>${esc(j.plan?.service_section||'others')}</td><td>${esc(j.plan?.base_currency)} ${esc(j.plan?.buying)}</td><td>${esc(trmStatus[j.status]||j.status)}<small style="display:block">${esc(j.status_message)}</small></td><td>${esc(j.record_number||'—')}</td></tr>`).join('')}</tbody></table></div>`:''}
            ${completeJobs?'<p class="muted">All rows closed. No further submission is required.</p>':jobError?`<p class="trm-notice error">Live queue unavailable. Approval is blocked: ${esc(jobError)}</p>`:
              !enabled?'<p class="muted">Live posting is disabled. Verified drafts may be prepared.</p>':
              (!options.length&&jobs.some(j=>LIVE_ACTIVE.has(j.status)))?'<p class="muted">Check the listed jobs. Do not resubmit a queued or uncertain closing.</p>':
              options.length?`<p class="muted">Review the exact amounts, then authorize actual TRM posting. The scheduled worker processes each authorized group in order.</p>
              ${options.map((o,i)=>`<div style="border:1px solid #d9d1cb;border-radius:10px;padding:14px;margin-bottom:10px">
                ${o.saved?'<p>Verified saved services. The worker will check receipts again and close each row in order without editing the booking.</p>':''}<h4 style="margin:0 0 8px">Folder ${esc(o.folder)} · ${o.lines.length} closing${o.lines.length===1?'':'s'}</h4>
                <div class="table-wrap"><table><thead><tr><th>Invoice</th><th>Section</th><th>Buying</th><th>Selling</th><th>Commission</th></tr></thead><tbody>
                  ${o.lines.map(l=>`<tr><td>${esc(l.invoice)}</td><td>${esc(l.section)}${l.supplierId?' · Supplier ID '+esc(l.supplierId):''}</td><td>${esc(o.currency)} ${esc(l.buying)}</td><td>${esc(o.currency)} ${esc(l.selling)}</td><td>${esc(l.commission)}</td></tr>`).join('')}</tbody></table></div>
                <p><b>Total: ${esc(o.currency)} ${esc(o.total)}</b> · Projected balance: ${esc(o.currency)} ${esc(o.remaining)}</p>
                <button class="btn btn-primary" type="button" id="clLiveApprove${i}">Reviewed – Proceed with Actual Closing (${o.lines.length} rows)</button></div>`).join('')}`:
              '<p class="muted">No new verified, zero-loss closing is ready for authorization. Complete the scan or review existing live jobs.</p>'}
            </section>`;
    }

    function closingReview(rows,jobs,options,queueHold=false) {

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
        const checks=rowEligibility(rows,jobs);
        const eligibleCount=[...checks.values()].filter(x=>x.eligible).length;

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

            const check=checks.get(r.id);
            let loss=check?.loss??null;

            // Once posted, use the commission verified against the TRM receipt.
            if(job && confirmed(job)) {
                try {
                    const postedCommission=moneyMinor(job.plan?.commission);
                    loss=minorString(postedCommission<0n?-postedCommission:0n);
                } catch { loss=null; }
            }
            const commission = p?.changed_controls?.find(
                c => c.id === 'COMMISSION' &&
                     c.name === 'f[comm]'
            );

            let note = '';

            if (job) {

                note = confirmed(job)?'Closed · TRM #'+job.record_number:job.status + ' · ' +
                    (job.status_message || '');

            } else if (ready) {

                note = queueHold?'Verified · posting paused':'Ready for approval';

            } else if (check) {
                note=check.note;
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

            <h3>Closing Review</h3><small>Review 11 · ${eligibleCount} rows meet reference and balance checks. Inhand shows the original scan balance.</small>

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
                Loss is estimated until a receipt is verified.
            </p>

            ${
                !options.length && !jobs.some(j=>!LIVE_TERMINAL_REVIEW.has(j.status))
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

    function confirmClosing(batch, group) {
        return new Promise(resolve=>{
            const dialog=document.createElement('dialog');
            dialog.setAttribute('aria-labelledby','clConfirmTitle');
            dialog.style.cssText='width:min(510px,90vw);padding:24px;border:1px solid #ddd;border-radius:16px;color:#25201e;background:white;box-shadow:0 16px 60px #0003';
            dialog.innerHTML='<h3 id="clConfirmTitle" style="margin-top:0">Confirm actual TRM closing</h3>'+
                '<p><b>'+esc(batch.supplier)+'</b><br>Folder '+esc(group.folder)+' · '+esc(batch.closing_date)+'</p>'+
                group.lines.map(l=>'<p>'+esc(l.invoice)+' · '+esc(l.section)+' · '+esc(group.currency)+' '+esc(l.buying)+' · Commission '+esc(l.commission)+'</p>').join('')+
                '<p><b>Total '+esc(group.currency)+' '+esc(group.total)+'</b><br>Projected balance '+esc(group.currency)+' '+esc(group.remaining)+'</p>'+
                '<p>Confirming queues a live closing through SPMS. Check the job status before any further request.</p>'+
                '<div style="display:flex;justify-content:flex-end;gap:12px"><button type="button" class="btn btn-light" autofocus>Cancel</button><button type="button" class="btn btn-primary">Confirm and queue closing</button></div>';
            const [cancel,submit]=dialog.querySelectorAll('button');
            cancel.onclick=()=>dialog.close('cancel');
            submit.onclick=()=>{submit.disabled=true;dialog.close('submit')};
            dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='submit')};
            document.body.append(dialog);
            try{dialog.showModal()}catch{dialog.remove();resolve(false)}
        });
    }

    function render(host,ctx) {
        if(ctx.current?.role!=='Admin' || !ctx.requireSession()) return;
        const area=document.createElement('section');
        host.replaceChildren(area);
        const $=id=>area.querySelector('#'+id);
        const client=()=>root.spmsSupabase;
        const active=()=>area.isConnected && ctx.requireSession();
        let mode='supplier_payment', raw=null, workbook=null, preview=null, requestKey=null, saveBusy=false, settingsOK=false, liveEnabled=false, settingsError=false, historySeq=0, importSeq=0, draftUncertain=false;
        const today=pkDate();
        area.innerHTML=`
            <div class="trm-panel">
                <div class="trm-panel-head"><h2>TRM Closings</h2><span class="trm-badge warn" id="clStatus">Checking database…</span></div>
                <div id="clReceipts" role="status" aria-live="polite" style="position:fixed;z-index:10000;bottom:18px;right:18px;width:min(420px,90vw);max-height:50vh;overflow:auto"></div>
                <div id="clBackendProgress" role="status" style="padding:12px;border:1px solid #d9d1cb;border-radius:8px;margin:12px 0">Loading backend status…</div><p class="muted" id="clPostingInfo">Prepare payment batches, scan TRM folders and approve verified closings.</p>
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
                    <div class="field"><label for="clFxBase">Quoted base currency (if rate supplied)</label><select id="clFxBase"><option value="">Detect from AMOUNT IN GBP / CAD / USD header</option>${BASES.map(x=>'<option>'+x+'</option>').join('')}</select><small>1 unit of base currency = rate units of source currency.</small></div>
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
        for(const id of ['clReference','clSupplier','clDate','clCurrency','clFxBase','clDescription','clMonth']) {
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
                const rows=parseRows(data,{mode,defaultCurrency:$('clCurrency').value,defaultDescription:$('clDescription').value,defaultMonth:$('clMonth').value,fxBase:$('clFxBase').value});
                const reference=tidy($('clReference').value), supplier=mode==='commission'?'INHOUSE':tidy($('clSupplier').value);
                const closingDate=mode==='commission'?null:$('clDate').value;
                if(!reference || !supplier || (mode==='supplier_payment'&&!closingDate)) throw Error('Enter batch reference, supplier and closing date.');
                preview={mode,reference,supplier,closingDate,rows};
                requestKey=crypto.randomUUID();
                const table=rows.map((r,i)=>`<tr><td>${i+1}</td><td>${esc(r.folder)}</td><td>${esc(r.supplier_invoice)}</td><td>${esc(mode==='commission'?r.closing_month:r.payment_for)}</td><td>${esc(r.currency||'Folder base')}</td><td>${esc(r.amount)}</td><td>${esc(displayFx(r))}</td><td>Pending TRM check</td></tr>`).join('');
                $('clPreviewArea').innerHTML=`<div class="trm-details"><div><small>Rows preserved</small><b>${rows.length}</b></div>${totals(rows).map(t=>`<div><small>${esc(t.currency)}</small><b>${esc(t.amount)}</b></div>`).join('')}</div><div class="table-wrap"><table><thead><tr><th>Row</th><th>Folder</th><th>Supplier Invoice</th><th>${mode==='commission'?'Closing month':'PMT. FOR'}</th><th>Currency</th><th>Amount</th><th>Supplied conversion</th><th>Remarks</th></tr></thead><tbody>${table}</tbody></table></div>`;
                $('clSave').disabled=!settingsOK || draftUncertain;
                message('Preview ready. Repeated references remain separate rows.','good');
            } catch(e) { message(e.message,'error'); }
        };
        $('clSave').onclick=async()=>{
            if(!active() || saveBusy || !preview || !settingsOK || draftUncertain) return;
            saveBusy=true; $('clSave').disabled=true; $('clPreview').disabled=true;
            const p=preview, key=requestKey;
            try {
                const {data,error}=await client().rpc('spms_trm_closing_import_v2',{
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
                await showBatch(data.batch_id);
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
        let detailSeq=0, openBatchId=null, detailBusy=false, detailDirty=false;
        const inactiveStatuses=new Set(['draft','scanned','needs_review','failed']);
        const batchColumns='id,mode,batch_reference,supplier,closing_date,row_count,status,status_message,created_at,updated_at';
        function setDetailMessage(text,kind='warn') {
            const e=$('clDetailMessage');
            if(e){e.hidden=false;e.className='trm-notice '+kind;e.textContent=text;}
        }
        // Queue inserts are already watched by the database dispatcher.
        async function dispatchClosing(){return ' Waiting for the database worker.';}
        const watchKey='spms.pending.closings.'+ctx.current.id;
        let watched=new Set();
        try{watched=new Set(JSON.parse(sessionStorage.getItem(watchKey)||'[]'));}catch{}
        function observe(jobs){
            if(!active())return;
            for(const j of jobs){
                if(!j.id)continue;
                if(['queued','verifying','saving','saved','closing'].includes(j.status))watched.add(j.id);
                if(LIVE_TERMINAL_REVIEW.has(j.status))watched.delete(j.id);
                if(!confirmed(j)||!watched.delete(j.id))continue;
                const el=document.createElement('div');
                el.style.cssText='padding:16px;margin:6px;background:#14553e;color:white;border-radius:10px;box-shadow:0 4px 18px #0003;line-height:1.6';
                const dismiss=document.createElement('button');
                dismiss.type='button';dismiss.textContent='×';dismiss.setAttribute('aria-label','Dismiss receipt');
                dismiss.style.cssText='float:right;color:white;background:transparent;border:none;font-size:20px;cursor:pointer';
                dismiss.onclick=()=>el.remove();
                const title=document.createElement('strong');
                title.textContent='Closing confirmed · TRM #'+j.record_number;
                el.append(dismiss,title,document.createElement('br'),document.createTextNode(
                    [j.plan?.service_section||'Others',j.folder,j.supplier_invoice,j.plan?.base_currency+' '+j.plan?.buying].join(' · ')));
                $('clReceipts').append(el);
            }
            try{sessionStorage.setItem(watchKey,JSON.stringify([...watched].slice(-200)));}catch{}
        }
        let polling=false, lastDetailSignature=null;
        async function pollProgress(){
            if(!active()||polling)return;
            polling=true;
            try {
                const {data:w,error}=await client().rpc('spms_trm_worker_status');
                const stamp=w?.last_poll_at;
                const time=stamp?new Date(stamp).toLocaleString('en-GB',{timeZone:'Asia/Karachi'}):'Not reported';
                let html='<b>Live backend progress</b><p>Shared worker: '+esc(w?.state||'Unknown')+' · Last heartbeat: '+esc(time)+' PKT</p>';
                if(stamp&&Date.now()-Date.parse(stamp)>20*60000)html+='<p>Heartbeat overdue; worker activity not confirmed.</p>';
                if(openBatchId){
                    const id=openBatchId;
                    const [br,jr]=await Promise.all([client().from('spms_trm_closing_batches').select(batchColumns).eq('id',id).single(),client().from('spms_trm_closing_live_jobs').select('id,row_id,folder,supplier_invoice,plan,status,status_message,record_number,created_at').eq('batch_id',id).order('created_at',{ascending:true}).limit(1000)]);
                    if(br.error||jr.error)throw Error(br.error?.message||jr.error?.message);
                    if(id!==openBatchId)return;
                    if(!Array.isArray(jr.data)||jr.data.length>=1000)throw Error('Incomplete closing history');
                    const jobs=latestRows(jr.data),done=jobs.filter(confirmed).length,total=br.data.row_count;
                    observe(jobs);
                    html+='<p>'+esc(br.data.batch_reference)+' · '+esc(done===total?'Closed':jobs.length?'Closing progress':br.data.status)+'</p>';
                    if(jobs.length)html+='<p>Confirmed closed: '+done+' / '+total+' services</p><progress max="'+total+'" value="'+done+'"></progress>'+jobs.map(j=>'<div>'+esc(j.plan?.service_section||'Others')+' · '+esc(confirmed(j)?'Closed · TRM #'+j.record_number:j.status+' · '+j.status_message)+'</div>').join('');
                    else html+='<p>Scan progress is reported at batch completion; no row percentage available yet.</p>';
                    const sig=JSON.stringify([id,br.data.updated_at,jobs]);
                    if(sig!==lastDetailSignature&&!detailBusy&&!detailDirty){lastDetailSignature=sig;await refreshHistory(true);}
                }
                if(active())$('clBackendProgress').innerHTML=html;
            }catch(e){if(active())$('clBackendProgress').textContent='Backend status unavailable: '+e.message;}
            finally{polling=false;}
        }
        async function showBatch(batchId) {
            if (!active() || detailBusy) return;
            if (detailDirty) {
                setDetailMessage('Save or discard the unsaved batch FX before switching batches.');
                return;
            }

            openBatchId = batchId;
            const seq = ++detailSeq;
            const pane = $('clBatchRows');
            pane.textContent = 'Loading rows…';

            try {
                const {data:batch,error:batchError} = await client()
                    .from('spms_trm_closing_batches')
                    .select(batchColumns).eq('id',batchId).single();
                if (batchError) throw Error(batchError.message);

                const {data,error} = await client()
                    .from('spms_trm_closing_rows')
                    .select('id,row_number,folder,supplier_invoice,pax_name,payment_for,source_amount,source_currency,closing_month,booked_by,lead_pax_name,remarks,status,trm_record_number,input_fx_rate,input_fx_base_currency,input_fx_base_amount,base_currency,status_message,scan_result')
                    .eq('batch_id',batch.id).order('row_number').limit(1000);

                if (error) throw Error(error.message);
                if (!active() || seq !== detailSeq) return;

                const rows = data || [];
                if (!rows.length || rows.length !== batch.row_count)
                    throw Error('Could not verify complete batch rows.');

                let jobs=[],jobError=null;
                try {
                    const {data:liveRows,error:liveError}=await client().from('spms_trm_closing_live_jobs')
                        .select('id,row_id,folder,supplier_invoice,plan,status,status_message,record_number,created_at')
                        .eq('batch_id',batch.id).order('created_at',{ascending:true}).limit(1000);
                    if(liveError)throw Error(liveError.message);
                    if(!Array.isArray(liveRows)||liveRows.length>=1000||
                        liveRows.some(j=>!j.id||!j.folder||!j.status))throw Error('Complete live job history could not be verified.');
                    jobs=liveRows;
                }catch(e){jobError=e.message;}
                if(!active()||seq!==detailSeq)return;
                if(!jobError)observe(latestRows(jobs));
                const completeJobs=!jobError&&rows.length>0&&rows.every(r=>jobs.some(j=>j.row_id===r.id&&confirmed(j)));
                detailDirty = false;
                const hasProtectedJobs=jobs.some(j=>!LIVE_TERMINAL_REVIEW.has(j.status));
                const editable = settingsOK && !hasProtectedJobs && !(liveEnabled&&jobError) && inactiveStatuses.has(batch.status);
                const queueHold=jobs.some(j=>LIVE_ACTIVE.has(j.status));
                const candidates=liveEnabled&&!jobError?approvalOptions(batch,rows,jobs):[];
                const options=queueHold?[]:candidates;
                // Only include verified whole folders. Never retry uncertain writes.
                const safeGroup=(o,history,list)=>o.lines.length>0 && !o.saved &&
                    o.lines.every(l=>moneyMinor(l.commission)===0n && !list.find(r=>r.id===l.id)?.trm_record_number) &&
                    history.filter(j=>String(j.folder)===o.folder).every(j=>!j.record_number && j.status==='needs_review' &&
                        (/^Closing blocked before save \|/.test(j.status_message)||j.status_message==='Earlier group row was not completed; no posting performed'));
                const bulk=candidates.filter(o=>safeGroup(o,jobs,rows)).sort((a,b)=>Number(jobs.some(j=>String(j.folder)===a.folder))-Number(jobs.some(j=>String(j.folder)===b.folder)));
                const count=bulk.reduce((n,o)=>n+o.lines.length,0);
                const currencies = [...new Set(rows.map(x => x.source_currency || ''))];
                const source = currencies.length === 1 ? currencies[0] : '';
                const anyFX = rows.some(x => x.input_fx_rate != null ||
                    x.input_fx_base_currency != null || x.input_fx_base_amount != null);
                const rateRow = rows.find(x => x.input_fx_rate != null && x.input_fx_base_currency);
                const initialRate = rateRow?.input_fx_rate == null ? '' : String(rateRow.input_fx_rate);
                const initialBase = rateRow?.input_fx_base_currency || '';
                const complete = !!source && !!initialBase && !!initialRate && rows.every(x => {
                    try {
                        return x.input_fx_base_currency === initialBase &&
                            Number(x.input_fx_rate) === Number(initialRate) &&
                            x.input_fx_base_amount != null &&
                            amountCell(x.input_fx_base_amount,null).amount ===
                            convertedAmount(x.source_amount,initialRate);
                    } catch (_) { return false; }
                });
                const needsFix = anyFX && !complete;

                pane.innerHTML = `
                <div class="trm-panel-head" style="margin-top:16px;flex-wrap:wrap">
                    <h2>${esc(batch.batch_reference)}</h2>
                    <div class="trm-actions">
                        <button type="button" class="btn btn-light btn-small" id="clDetailRefresh">Refresh batch</button>
                        <button type="button" class="btn btn-light btn-small" id="clExport">Export CSV</button>
                    </div>
                </div>
                <div class="trm-details">
                    <div><small>Batch status</small><b>${esc(completeJobs?'Closed':batch.status)}</b></div>
                    <div><small>Supplier</small><b>${esc(batch.supplier)}</b></div>
                    <div><small>Rows</small><b>${rows.length}</b></div>
                    <div><small>Closing date</small><b>${esc(batch.closing_date || 'Per row closing month')}</b></div>
                </div>
                <p class="muted">${esc(completeJobs?'All services have verified TRM receipts.':jobs.length?'Current service status is shown below.':batch.status_message || (liveEnabled?'Live posting requires explicit approval.':'Live posting disabled.'))}</p>
                <div id="clDetailMessage" role="status" hidden></div>
                ${completeJobs?'<style>#clBatchRows #spmsClosingActionPanel{display:none!important}</style>':''}
                <section style="margin:14px 0" id="clZeroPanel">
                  ${queueHold?'<p role="status">Posting paused. '+jobs.filter(j=>LIVE_ACTIVE.has(j.status)).map(j=>'Folder '+esc(j.folder)+' / '+esc(j.supplier_invoice)+' · '+esc(j.status)).join(' | ')+'. Do not resubmit an uncertain write.</p>':''}
                  ${queueHold&&count?'<p>Verified invoices waiting for the queue · '+bulk.map(o=>esc(o.folder)+' ('+o.lines.map(l=>esc(l.invoice)).join(', ')+')').join(' · ')+'</p>':''}
                  <button type="button" class="btn btn-primary" id="clZeroAll" ${count&&!queueHold?'':'disabled'}>Close all verified zero-commission rows (${count})</button>
                  <small style="display:block;margin-top:6px">${bulk.length} eligible folders · ${rows.length-count} rows excluded. Authorization requires verified service drafts. Check Remarks for each excluded row.</small>
                  <button type="button" class="btn btn-light" id="clStopBulk" hidden>Stop after current request</button>
                </section>
                ${closingReview(rows,jobs,candidates,queueHold)}
                ${livePanel(batch,rows,jobs,jobError,liveEnabled,options,completeJobs)}
                <details><summary style="cursor:pointer;margin:12px 0">Scan details and original remarks</summary>
                <div class="table-wrap"><table><thead><tr>
                    <th>Row</th><th>Folder</th><th>Invoice</th><th>Source amount</th>
                    <th>Supplied conversion</th><th>TRM base</th><th>Sales person</th><th>Status / remarks</th>
                </tr></thead><tbody>
                ${rows.map(x => `<tr>
                    <td>${esc(x.row_number)}</td><td>${esc(x.folder)}</td>
                    <td>${esc(x.supplier_invoice)}</td>
                    <td>${esc(x.source_currency || 'Folder base')} ${esc(x.source_amount)}</td>
                    <td>${esc(displayFx(x))}</td><td>${esc(x.base_currency || 'Pending')}</td>
                    <td>${esc(x.booked_by || 'Pending')}</td>
                    <td>${esc(x.status_message || x.remarks || x.status)}
                    ${x.scan_result ? `<details><summary>Scan details</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-width:36rem">${esc(JSON.stringify(x.scan_result,null,2))}</pre></details>` : ''}</td>
                </tr>`).join('')}
                </tbody></table></div>
                </details>
                ${editable ? `
                <h3 style="margin-top:16px">Exchange rate for the whole batch</h3>
                <p class="muted">One rate and one quoted base currency apply to all ${rows.length} rows. Amounts are calculated separately; TRM folder currency must still be verified.</p>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
                    <div class="field"><label>Source currency</label><input value="${esc(source || 'Mixed / unspecified')}" readonly></div>
                    <div class="field"><label for="clSavedBase">Quoted base currency</label><select id="clSavedBase"><option value="">Choose currency</option>${BASES.map(x => '<option>'+x+'</option>').join('')}</select></div>
                    <div class="field"><label for="clSavedRate">Rate (source per 1 base)</label><input id="clSavedRate" inputmode="decimal" placeholder="e.g. 348"></div>
                </div>
                <p class="muted" id="clFxCalculation" aria-live="polite"></p>
                <div class="trm-actions">
                    <button type="button" class="btn btn-primary" id="clFxSave" disabled>Save batch rate</button>
                    <button type="button" class="btn btn-light" id="clFxClear">Clear batch rate</button>
                </div>
                <div class="trm-actions">
                    <button type="button" class="btn btn-primary" id="clRequestScan">Request TRM scan</button>
                </div>` : ''}
                <p class="muted">A scan does not post any closing. Use the approval controls after a verified scan.</p>
                `;

                $('clDetailRefresh').onclick = async() => {await settings();await refreshHistory(true);};
                $('clExport').onclick = () => { if (active()) downloadBatch(batch,rows); };
                async function queueVerified(o){
                    let phrase=o.repeated?'POST REAL TRM CLOSING GROUP':'POST REAL TRM CLOSING';
                    if(o.repeated&&!o.saved)phrase+=':'+JSON.stringify(o.lines.map(l=>({id:l.id,invoice:l.invoice,section:l.section,
                        buying:l.buying,currency:o.currency,supplier:batch.supplier,date:batch.closing_date})));
                    const rpc=o.repeated?'spms_trm_closing_live_request_group':'spms_trm_closing_live_request';
                    const args=o.repeated?{p_batch_id:batch.id,p_folder:o.folder,p_expected_total:o.total,p_confirm:phrase}:
                        {p_batch_id:batch.id,p_row_number:o.lines[0].row,p_expected_buying:o.total,p_confirm:phrase};
                    const {data,error}=await client().rpc(rpc,args);
                    if(error)throw Error(error.message);
                    if(data?.status!=='queued'||(o.repeated?(!data.group_id||data.batch_id!==batch.id||
                       String(data.folder)!==o.folder||!Array.isArray(data.jobs)||data.jobs.length!==o.lines.length||
                       moneyMinor(data.group_total)!==moneyMinor(o.total)||data.jobs.some((j,i)=>!j.job_id||
                               String(j.row_number)!==String(o.lines[i].row)||j.supplier_invoice!==o.lines[i].invoice||
                               j.section!==o.lines[i].section||moneyMinor(j.buying)!==moneyMinor(o.lines[i].buying))):!data.job_id))
                        throw Error('Authorization response could not be verified.');
                    observe((o.repeated?data.jobs:[data]).map(j=>({id:j.job_id,status:'queued'})));
                    return (o.repeated?data.jobs:[data]).map(j=>j.job_id);
                }
                const bulkButton=$('clZeroAll');
                bulkButton.onclick=async()=>{
                    let stopped=false,done=0,folder='',msg='',kind='warn';
                    const current=()=>!stopped&&active()&&liveEnabled&&!detailDirty&&seq===detailSeq&&openBatchId===batch.id&&bulkButton.isConnected;
                    if(!current()||detailBusy||bulkButton.disabled||!count)return;
                    const totals=new Map();
                    const review=bulk.map(o=>{
                        totals.set(o.currency,(totals.get(o.currency)||0n)+moneyMinor(o.total));
                        return 'Folder '+o.folder+(jobs.some(j=>String(j.folder)===o.folder)?' (previously stopped before save)':'')+' · '+o.currency+' '+o.total+'\n'+o.lines.map(l=>l.invoice+' / '+l.section+' / '+l.buying).join(', ');
                    });
                    const amount=[...totals].map(([c,n])=>c+' '+minorString(n)).join(', ');
                    const dialog=document.createElement('dialog');
                    dialog.style.cssText='width:min(680px,90vw);max-height:85vh;overflow:auto;border:1px solid #ddd;border-radius:14px;padding:22px';
                    dialog.innerHTML='<h3>Confirm actual TRM closings</h3><p></p><div style="white-space:pre-wrap;max-height:40vh;overflow:auto"></div><p>Keep this page open. Each folder waits for verified receipts. Stopping leaves submitted jobs in place.</p><button type="button" class="btn btn-light" autofocus>Cancel</button> <button type="button" class="btn btn-primary">Confirm and queue '+count+' rows</button>';
                    dialog.querySelector('p').textContent=[batch.batch_reference,batch.supplier,batch.closing_date,amount,'Zero commission',rows.length-count+' excluded'].join(' · ');
                    dialog.querySelector('div').textContent=review.join('\n\n');
                    const [cancel,submit]=dialog.querySelectorAll('button');
                    detailBusy=true;
                    try{
                        document.body.append(dialog);
                        cancel.onclick=()=>dialog.close('cancel');
                        submit.onclick=()=>{submit.disabled=true;dialog.close('approve')};
                        const decision=new Promise(resolve=>dialog.onclose=()=>resolve(dialog.returnValue));
                        dialog.showModal();
                        if(await decision!=='approve'||!current())return;
                        const stop=$('clStopBulk');
                        pane.querySelectorAll('button,input,select').forEach(e=>e.disabled=e!==stop);
                        stop.hidden=false;
                        stop.onclick=()=>{stopped=true;stop.disabled=true;};
                        const assertCurrent=()=>{if(!current())throw Error('Stopped. Check already submitted jobs.');};
                        for(const o of bulk){
                            assertCurrent();folder=o.folder;
                            setDetailMessage(done+'/'+count+' closed. Checking folder '+folder+'…');
                            const [b,r,h]=await Promise.all([
                                client().from('spms_trm_closing_batches').select(batchColumns).eq('id',batch.id).single(),
                                client().from('spms_trm_closing_rows').select('id,row_number,folder,supplier_invoice,pax_name,payment_for,source_amount,source_currency,closing_month,booked_by,lead_pax_name,remarks,status,trm_record_number,input_fx_rate,input_fx_base_currency,input_fx_base_amount,base_currency,status_message,scan_result').eq('batch_id',batch.id).order('row_number').limit(1000),
                                client().from('spms_trm_closing_live_jobs').select('id,row_id,folder,status,status_message,record_number').eq('batch_id',batch.id).limit(1000)
                            ]);
                            if(b.error||r.error||h.error||!b.data||r.data?.length!==rows.length||!Array.isArray(h.data)||h.data.length>=1000||
                               ['supplier','batch_reference','closing_date','row_count','mode'].some(k=>b.data[k]!==batch[k])||
                               h.data.some(j=>!j.id||!j.folder||!j.status||LIVE_ACTIVE.has(j.status)))throw Error('Batch or queue changed. Refresh and review.');
                            const fresh=approvalOptions(b.data,r.data,h.data).find(g=>g.folder===folder);
                            if(!fresh||!safeGroup(fresh,h.data,r.data)||JSON.stringify(fresh)!==JSON.stringify(o)||
                               h.data.some(j=>String(j.folder)===folder&&!jobs.some(old=>old.id===j.id)))throw Error('Approval details changed. Review again.');
                            assertCurrent();
                            const ids=await queueVerified(o);
                            if(ids.some(id=>!id)||new Set(ids).size!==o.lines.length)throw Error('Job IDs unavailable. Inspect the queue.');
                            const until=Date.now()+20*60*1000;
                            setDetailMessage(done+'/'+count+' closed. Waiting for TRM receipts for folder '+folder+'.');
                            for(;;){
                                await new Promise(resolve=>setTimeout(resolve,4000));assertCurrent();
                                const {data,error}=await client().from('spms_trm_closing_live_jobs').select('id,row_id,folder,status,status_message,record_number').eq('batch_id',batch.id).in('id',ids);
                                if(error||data?.length!==ids.length||!o.lines.every(l=>data.some(j=>j.row_id===l.id&&String(j.folder)===folder)))throw Error('Cannot verify queued jobs. Inspect status.');
                                if(data.every(confirmed)){done+=ids.length;break;}
                                const blocked=data.find(j=>!confirmed(j)&&!['queued','verifying','saving','saved','closing'].includes(j.status));
                                if(blocked||Date.now()>until)throw Error(blocked?.status_message||'Receipt not verified. Check the queue.');
                            }
                        }
                        msg=done+' zero-commission closing receipts verified.';kind='good';
                    }catch(e){kind='error';msg='Bulk closing stopped at '+folder+'. '+done+' previously confirmed. '+e.message+' No automatic retry.';}
                    finally{
                        dialog.remove();detailBusy=false;
                        if(msg&&active()&&openBatchId===batch.id){await refreshHistory();await showBatch(batch.id);setDetailMessage(msg,kind);}
                    }
                };
                options.forEach((o,i)=>{
                    const approve=$('clLiveApprove'+i);
                    if(!approve)return;
                    approve.onclick=async()=>{
                        if(!active()||!liveEnabled||detailBusy||detailDirty||approve.disabled||!approve.isConnected||seq!==detailSeq||openBatchId!==batch.id)return;
                        detailBusy=true;
                        try{if(!await confirmClosing(batch,o))return;}finally{detailBusy=false;}
                        if(!active()||!liveEnabled||detailDirty||approve.disabled||!approve.isConnected||seq!==detailSeq||openBatchId!==batch.id)return;
                        setDetailMessage('Submitting for verification. Please wait for the queue status.','warn');

                       
                        detailBusy=true;
                        pane.querySelectorAll('button,input,select').forEach(e=>e.disabled=true);
                        let msg='Live closing authorized and queued. Run the GitHub worker in process mode or wait for its scheduled run.',kind='good';
                        try{
                            await queueVerified(o);
                            msg='Live closing authorized and queued.'+await dispatchClosing(batch.id);
                        }catch(e){msg='Authorization not confirmed: '+e.message+' Review live jobs before attempting any new request.';kind='error';}
                        finally{
                            detailBusy=false;
                            if(active()){await refreshHistory();await showBatch(batch.id);setDetailMessage(msg,kind);}
                        }
                    };
                });
                if (!editable) return;

                let dirty = false;

                function readBatchFX() {
                    const rate = validRate($('clSavedRate').value);
                    const base = $('clSavedBase').value;
                    if (!BASES.includes(base)) throw Error('Choose a quoted base currency.');
                    if (!source) throw Error('Split mixed or unspecified source currencies before applying batch FX.');
                    let sum = 0n;
                    for (const x of rows) {
                        fxFields(x.source_amount,source,rate,base,'');
                        sum += toMinor(convertedAmount(x.source_amount,rate));
                    }
                    return {rate,base,total:minorString(sum)};
                }

                function syncCalc() {
                    let valid = false;
                    try {
                        const f = readBatchFX();
                        $('clFxCalculation').textContent =
                            'Converted batch total: ' + f.base + ' ' + f.total +
                            ' across ' + rows.length + ' rows (each rounded to 2 decimals).' +
                            (needsFix && !dirty ? ' Save batch rate to apply to every row.' : '');
                        valid = true;
                    } catch (e) {
                        $('clFxCalculation').textContent = dirty || needsFix
                            ? e.message : 'Enter one base currency and rate for the batch.';
                    }
                    detailDirty = dirty;
                    $('clFxSave').disabled = !valid || (!dirty && complete);
                    $('clFxClear').textContent = dirty ? 'Discard changes' : 'Clear batch rate';
                    $('clFxClear').disabled = !dirty && !anyFX;
                    $('clRequestScan').disabled = dirty || needsFix;
                    $('clDetailRefresh').disabled = dirty;
                    bulkButton.disabled=dirty||queueHold||!count;
                    options.forEach((_,i)=>{$('clLiveApprove'+i).disabled=dirty;});
                }

                function loadFX() {
                    $('clSavedBase').value = initialBase;
                    $('clSavedRate').value = initialRate;
                    dirty = false;
                    syncCalc();
                }

                for (const id of ['clSavedBase','clSavedRate']) {
                    $(id).oninput = () => { dirty = true; syncCalc(); };
                }

                async function mutate(rpc,args,success) {
                    if (!active() || detailBusy) return;
                    detailBusy = true;
                    pane.querySelectorAll('button,input,select').forEach(e => e.disabled=true);
                    let msg=success,kind='good';
                    try {
                        const {data,error} = await client().rpc(rpc,args);
                        if (error) throw Error(error.message);
                        if (data?.batch_id !== batch.id ||
                            (rpc.endsWith('_request_scan') && data.status !== 'queued') ||
                            (rpc.endsWith('_set_batch_fx') &&
                             (data.status !== 'draft' || data.row_count !== rows.length))) {
                            throw Error('Database response could not be verified.');
                        }
                        if(rpc.endsWith('_request_scan'))msg+=await dispatchClosing(batch.id);
                    } catch (e) {
                        msg='Request not confirmed: '+e.message+' Review the refreshed batch before retrying.';
                        kind='error';
                    } finally {
                        detailBusy=false;
                        detailDirty=false;
                        if (active()) {
                            await refreshHistory();
                            await showBatch(batch.id);
                            if (openBatchId===batch.id) setDetailMessage(msg,kind);
                        }
                    }
                }

                $('clFxSave').onclick = async () => {
                    try {
                        const f=readBatchFX();
                        await mutate('spms_trm_closing_set_batch_fx',{
                            p_batch_id:batch.id,
                            p_rate:f.rate,
                            p_base_currency:f.base
                        },'Batch FX saved for all '+rows.length+' rows.');
                    } catch (e) { setDetailMessage(e.message,'error'); }
                };

                $('clFxClear').onclick = async () => {
                    if (dirty) { loadFX(); return; }
                    if (!anyFX || !root.confirm('Clear the exchange rate for every row in this batch?')) return;
                    await mutate('spms_trm_closing_set_batch_fx',{
                        p_batch_id:batch.id,p_rate:null,p_base_currency:null
                    },'Batch exchange rate cleared.');
                };

                $('clRequestScan').onclick = async () => {
                    if (dirty || needsFix) return;
                    if (!root.confirm('Queue read-only TRM scan? No transaction will be posted.')) return;
                    await mutate('spms_trm_closing_request_scan',{
                        p_batch_id:batch.id
                    },'Read-only scan queued. No live posting has been authorized by this scan.');
                };

                loadFX();
            } catch (e) {
                if (active() && seq===detailSeq)
                    pane.textContent='Cannot load batch: '+e.message;
            }
        }
        async function refreshHistory(refreshDetail=false) {
            if(!active())return;
            if(refreshDetail&&detailDirty){setDetailMessage('Save or discard the unsaved exchange-rate change before refreshing.','warn');return;}
            const seq=++historySeq;
            try {
                const {data,error}=await client().from('spms_trm_closing_batches')
                    .select(batchColumns)
                    .order('created_at',{ascending:false}).limit(100);
                if(error)throw Error(error.message);
                if(!active()||seq!==historySeq)return;
                const history=data||[];
                const closed=new Set();
                if(history.length){
                    const response=await client().from('spms_trm_closing_live_jobs')
                        .select('batch_id,row_id,status,record_number').in('batch_id',history.map(b=>b.id))
                        .neq('status','cancelled').limit(1000);
                    if(!active()||seq!==historySeq)return;
                    if(!response.error&&Array.isArray(response.data)&&response.data.length<1000){
                        for(const batch of history){
                            const records=response.data.filter(j=>j.batch_id===batch.id&&j.status!=='needs_review');
                            if(records.length>0&&records.length===Number(batch.row_count)&&records.every(j=>j.row_id&&confirmed(j))&&
                               new Set(records.map(j=>j.row_id)).size===records.length&&new Set(records.map(j=>j.record_number)).size===records.length)
                                closed.add(batch.id);
                        }
                    }
                }
                if(!history.length) { $('clHistory').textContent='No closing batches yet.'; return; }
                $('clHistory').innerHTML='<div class="table-wrap"><table><thead><tr><th>Batch reference</th><th>Mode</th><th>Supplier</th><th>Rows</th><th>Status</th><th></th></tr></thead><tbody>'+history.map((b,i)=>`<tr><td>${esc(b.batch_reference)}</td><td>${b.mode==='commission'?'Commission':'Supplier payment'}</td><td>${esc(b.supplier)}</td><td>${esc(b.row_count)}</td><td>${esc(closed.has(b.id)?"Closed":b.status)}</td><td><button type="button" class="btn btn-light btn-small" data-batch-index="${i}">View</button></td></tr>`).join('')+'</tbody></table></div>';
                $('clHistory').querySelectorAll('[data-batch-index]').forEach(b=>b.onclick=()=>showBatch(history[Number(b.dataset.batchIndex)].id));
                if(refreshDetail&&openBatchId&&!detailBusy)await showBatch(openBatchId);
            } catch(e) { if(active()&&seq===historySeq)$('clHistory').textContent='Closing history unavailable: '+e.message; }
        }
        $('clRefresh').onclick=async()=>{await settings();await refreshHistory(true);};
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
                if(typeof data?.live_posting_enabled!=='boolean')throw Error('Closing settings are invalid.');
                settingsOK=true;
                if(settingsError){$('clMessage').hidden=true;settingsError=false;}
                liveEnabled=data.live_posting_enabled;
                $('clStatus').textContent=liveEnabled?'Live posting enabled':'Read-only · Live posting disabled';
                $('clStatus').className='trm-badge '+(liveEnabled?'good':'warn');
                $('clPostingInfo').textContent=liveEnabled
                  ?'Create batches, scan folders, and approve verified closings. The worker posts only authorized jobs.'
                  :'Create batches and scan folders. Live posting is disabled.';
                if(preview)$('clSave').disabled=draftUncertain;
            }catch(e){if(active()){settingsOK=false;liveEnabled=false;settingsError=true;$('clStatus').textContent='Database unavailable';$('clSave').disabled=true;message(e.message,'error');}}
        }
        chooseMode(mode);
        void settings().then(()=>refreshHistory()); void refreshApprovers();
        void pollProgress();
        const progressTimer=setInterval(()=>{if(!area.isConnected){clearInterval(progressTimer);return;}void pollProgress();},2000);
    }

    const api={render,parseRows,amountCell,totals,rowsCSV,fxFields,convertedAmount,displayFx,approvalOptions};
    if(typeof module!=='undefined'&&module.exports)module.exports=api;
    root.SPMSClosings=api;
})(globalThis);
