'use strict';
const E=InvoiceEngine,C=TRMConnection,$=id=>document.getElementById(id),ext=typeof chrome!=='undefined'&&!!chrome.tabs&&!!chrome.runtime?.id&&location.protocol==='chrome-extension:';
const state={imported:null,workbook:null,rawRows:null,blocks:[],plan:null,matched:null,choices:new Map(),source:null,snapshot:null,tabId:null,prepared:null,busy:false,demo:false};
const el=(tag,props={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(props)){if(k==='className')e.className=v;else if(k==='text')e.textContent=v;else if(k==='checked'||k==='disabled')e[k]=v;else e.setAttribute(k,v)}for(const c of children)e.append(c instanceof Node?c:document.createTextNode(String(c)));return e};
const cell=(s,cls='')=>el('td',{className:cls},s??'');
function table(where,headers,rows){let t=el('table'),head=el('thead'),tr=el('tr');headers.forEach(h=>tr.append(el('th',{},h)));head.append(tr);t.append(head);const body=el('tbody');rows.forEach(r=>body.append(r));t.append(body);$(where).replaceChildren(t);$(where).hidden=false}
function notice(msg,kind=''){const n=$('notice');n.textContent=msg;n.className=kind;n.hidden=false;window.clearTimeout(notice.timer);notice.timer=window.setTimeout(()=>{n.hidden=true},12000)}
function showErr(e){notice(e.message||String(e),'error')}
function dateLocal(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function val(id){return E.tidy($(id).value)}
const fields=['reference','supplier','currency','date','branch','bankDescription','bankDebit','chargesDescription','charges','stripTL','confirmDuplicates','confirmRemarks'];
function meta(){return {reference:val('reference'),supplier:val('supplier'),currency:val('currency'),date:val('date'),branch:val('branch'),bankDescription:val('bankDescription'),chargesDescription:val('chargesDescription')}}
function resetMatch(){state.matched=null;state.choices.clear();state.snapshot=null;state.source=null;state.prepared=null;$('matchStatus').textContent='Not scanned';$('matchStatus').className='pill';$('matchTable').replaceChildren(el('div',{className:'empty'},state.plan?'Scan TRM or paste available closing rows.':'Calculate GBP targets, then scan TRM or paste closings.'));renderReview()}
function invalidate(){state.plan=null;resetMatch();['mSource','mBank','mTarget','mFolders'].forEach(id=>$(id).textContent='—');renderPayment();renderHint()}
function renderHint(){$('currencyHint').textContent=val('currency')==='GBP'?'GBP: use the sheet amounts directly. Separate bank charges remain in the audit record, outside the trade invoice.':'Foreign currency: allocate the payment debit plus separate GBP charges proportionally to folder totals. The rounded allocations will equal the bank total exactly.'}
function renderPayment(){
 if(!state.imported){$('paymentTable').hidden=true;$('importStatus').textContent='No rows imported.';$('duplicateWrap').hidden=true;$('remarksWrap').hidden=true;return}
 const {lines,warnings,currency}=state.imported;let count=0;try{const map=new Set();for(const r of lines){const key=JSON.stringify([E.folder(r.folder,$('stripTL').checked),r.amount,r.invoice,r.service]);if(map.has(key))count++;map.add(key)}}catch(e){}
 $('importStatus').textContent=lines.length+' payment rows imported'+(currency?' · source currency '+currency:' · verify the selected currency')+(count?' · '+count+' potentially repeated row(s) retained':'')+(warnings.length?' · '+warnings.length+' non-Closed remarks':'')+'.';
 $('duplicateWrap').hidden=!count;$('remarksWrap').hidden=!warnings.length;
 if(state.plan){table('paymentTable',['Folder','Source amount','Sheet GBP','Allocated GBP','Lines'],state.plan.folders.map(g=>el('tr',{},cell(g.folder),cell(state.plan.currency+' '+E.fmt(g.source),'num'),cell(g.hasSheetGBP?E.gbp(g.sheetGBP):'—','num'),cell(E.gbp(g.target),'num'),cell(g.rows.length,'num'))))}
 else table('paymentTable',['Excel row','Folder','Supplier invoice','Service','Source amount','Sheet GBP','Remarks'],lines.map(r=>el('tr',{},cell(r.row),cell(r.folder),cell(r.invoice),cell(r.service),cell(E.fmt(r.amount),'num'),cell(r.sheetGBP==null?'—':E.gbp(r.sheetGBP),'num'),cell(r.remarks))));
}
function importRows(rows){state.spmsRequest=null;$('incomingRequest').hidden=true;if(state.demo){['supplier','reference','bankDebit','bankDescription','chargesDescription','branch'].forEach(id=>$(id).value='');$('charges').value='0.00';$('closingPaste').value='';}state.imported=null;state.demo=false;invalidate();state.rawRows=rows;state.blocks=E.paymentBlocks(rows);if(state.blocks.length>1){$('blockWrap').hidden=false;$('blockSelect').replaceChildren(...state.blocks.map((b,i)=>el('option',{value:i},b.heading+' · row '+(b.header+1))));}else $('blockWrap').hidden=true;importBlock(0)}
function importBlock(index){state.imported=null;state.demo=false;invalidate();const b=state.blocks[index];if(!b)throw Error('No payment heading found.');const parsed=E.parseSheet(state.rawRows.slice(b.start,b.end));parsed.lines.forEach(x=>x.row+=b.start);state.imported=parsed;state.demo=false;$('confirmDuplicates').checked=false;$('confirmRemarks').checked=false;if(parsed.reference)$('reference').value=parsed.reference;if(parsed.currency)$('currency').value=parsed.currency;invalidate();notice(parsed.lines.length+' payment rows imported. Check supplier, post date and bank details.','success')}
async function importFile(file){if(!file)return;state.imported=null;invalidate();state.workbook=null;$('sheetWrap').hidden=true;$('filename').textContent=file.name;if(/\.xlsx$/i.test(file.name)){const w=await XlsxReader.open(file);state.workbook=w;$('sheetSelect').replaceChildren(...w.sheets.map((n,i)=>el('option',{value:i},n)));$('sheetWrap').hidden=false;importRows(await w.readSheet(0));}else{if(file.size>20*1024*1024)throw Error('File too large');importRows(E.parseDelimited(await file.text()))}}
function calculate(){
 if(!state.imported)throw Error('Import your payment sheet first.');
 const m=meta();if(!m.reference||!m.supplier||!m.date||!m.bankDescription)throw Error('Enter payment reference, exact supplier, post date and bank statement description.');
 if(m.reference.length>180)throw Error('Reference is too long.');
 if(state.imported.currency&&state.imported.currency!==m.currency)throw Error('Selected currency differs from the currency detected in the payment.');
 const debit=E.money(val('bankDebit')),fees=E.money(val('charges'),{blank:true});
 if(fees>0&&!m.chargesDescription)throw Error('Enter the separate bank charges statement description.');
 const p=E.prepare(state.imported.lines,{currency:m.currency,bankDebit:debit,charges:fees,stripTL:$('stripTL').checked});
 if(state.spmsRequest&&(p.sourceTotal!==state.spmsRequest.requestedAmount||p.currency!==state.spmsRequest.currency))throw Error('SPMS source currency or amount was changed. Return to SPMS and correct the request.');
 if(p.duplicates&&!$('confirmDuplicates').checked)throw Error('Review and confirm the potentially repeated payment rows before continuing.');
 if(state.imported.warnings.length&&!$('confirmRemarks').checked)throw Error('Review the non-Closed remarks before continuing.');
 state.plan={...p,meta:m};resetMatch();renderPayment();$('mSource').textContent=m.currency+' '+E.fmt(p.sourceTotal);$('mBank').textContent=E.gbp(p.bankTotal);$('mTarget').textContent=E.gbp(p.target);$('mFolders').textContent=String(p.folders.length);
 notice(m.currency==='GBP'?'GBP folder targets calculated.':'GBP targets allocated exactly. Effective rate: '+p.rate.toFixed(6)+' '+m.currency+' per GBP.','success');
 $('matching').scrollIntoView({behavior:'smooth',block:'start'});return state.plan;
}
function loadMatches(closings,source,snapshot=null,tabId=null){
 if(!state.plan)throw Error('Calculate GBP targets first.');
 state.matched=E.match(state.plan,closings);state.choices=new Map();state.source=source;state.snapshot=snapshot;state.tabId=tabId;state.prepared=null;for(const m of state.matched){if(m.status==='matched')state.choices.set(m.folder,new Set(m.options[0]));else state.choices.set(m.folder,new Set())}renderMatches();
}
function sums(m){const ids=state.choices.get(m.folder)||new Set(),sum=m.candidates.filter(c=>ids.has(c.id)).reduce((s,c)=>s+c.amount,0);return {ids,sum,exact:ids.size>0&&sum===m.target}}
function status(m){const s=sums(m);return s.exact?'Exact match':m.status==='ambiguous'?'Multiple combinations':m.status==='complex'?'Manual selection needed':m.status==='unmatched'?'No exact match':'Selection changed'}
function renderMatches(){
 if(!state.matched)return;
 let good=0;
 const rows=state.matched.map(m=>{const s=sums(m);if(s.exact)good++;
 const candidates=el('div',{className:'candidate-list'});for(const c of m.candidates){const check=el('input',{type:'checkbox',checked:s.ids.has(c.id)});check.addEventListener('change',()=>{const selected=state.choices.get(m.folder);check.checked?selected.add(c.id):selected.delete(c.id);state.prepared=null;renderMatches()});const desc=c.service||c.reference||'Closing';candidates.append(el('label',{className:'match-row'},check,el('span',{},E.gbp(c.amount)+' · '+desc+(c.reference&&c.service?' · '+c.reference:''))))}
 if(!m.candidates.length)candidates.append(el('span',{className:'muted'},'No available rows'));
 const options=el('div');if(m.status==='ambiguous')for(let i=0;i<m.options.length;i++){const b=el('button',{className:'btn secondary',type:'button'},'Use combination '+(i+1));b.addEventListener('click',()=>{state.choices.set(m.folder,new Set(m.options[i]));state.prepared=null;renderMatches()});options.append(b)}
 const ctd=el('td',{className:'wrap'},candidates,options);
 return el('tr',{},cell(m.folder),cell(E.gbp(m.target),'num'),cell(E.gbp(s.sum),'num'),el('td',{},el('strong',{className:s.exact?'goodtext':'badtext'},status(m)),el('div',{className:'muted'},m.candidates.length+' candidate(s)')),ctd)
 });
 table('matchTable',['Folder','Target GBP','Selected GBP','Status','Closing records'],rows);$('matchStatus').textContent=good+' / '+state.matched.length+' exact';$('matchStatus').className='pill '+(good===state.matched.length?'good':'bad');renderReview()
}
function selection(){if(!state.plan||!state.matched||!state.matched.every(m=>sums(m).exact))return null;const ids=state.matched.flatMap(m=>[...sums(m).ids]);if(new Set(ids).size!==ids.length)return null;const total=state.matched.reduce((s,m)=>s+sums(m).sum,0);return total===state.plan.target?{ids,total}:null}
function ledger(){try{const a=JSON.parse(localStorage.getItem('tia-attempts-v1')||'[]');return Array.isArray(a)?a:null}catch{return null}}
function keyFor(p){return JSON.stringify([p.meta.supplier.trim().toUpperCase(),p.meta.reference.trim().toUpperCase()])}
function repeated(){return !!state.plan&&(!ledger()||ledger().some(x=>x.key===keyFor(state.plan)||(state.spmsRequest&&x.spmsPaymentId===state.spmsRequest.paymentId)))}
function renderReview(){
 const p=state.plan,s=selection(),exact=!!s,live=state.source==='trm'&&ext&&!state.demo;
 $('exportAudit').disabled=!p;$('prepare').disabled=!exact||!live||repeated()||state.busy;$('submit').disabled=!state.prepared||!exact||!live||repeated()||state.busy;$('showTRM').disabled=!state.tabId;
 if(!p){$('reviewSummary').replaceChildren(el('div',{className:'empty'},'Complete the payment and matching steps first.'));return}
 const m=p.meta;const values=[['Supplier',m.supplier],['Reference',m.reference],['Post date',m.date],['Invoice total',E.gbp(p.target)],['Bank debit + fees',E.gbp(p.bankTotal)],['Match status',exact?s.ids.length+' closings · exact':state.matched?'Needs review':'Not matched']];
 const g=el('div',{className:'review-grid'},...values.map(([k,v])=>el('div',{},el('small',{},k),el('strong',{},v))));
 const notes=[];if(p.currency!=='GBP')notes.push('Effective rate: '+p.rate.toFixed(6)+' '+p.currency+' / GBP (including separate charges).');else if(p.charges)notes.push('Separate GBP bank fees '+E.gbp(p.charges)+' remain outside invoice amount.');if(state.demo)notes.push('Example data — cannot post to TRM.');else if(state.source==='manual')notes.push('Offline matching only. Scan the live TRM purchase table to prepare an invoice.');if(repeated())notes.push('Submission already attempted for this supplier/reference. Check TRM before creating another invoice.');if(state.prepared)notes.push('Prepared and verified in TRM. Review the selected records before creating.');
 $('reviewSummary').replaceChildren(g,...notes.map(x=>el('p',{className:'hint'},x)))
}
function renderHistory(){const items=ledger();if(!items){$('historyTable').replaceChildren(el('div',{className:'empty badtext'},'Local attempt log cannot be read. Posting is blocked.'));return}if(!items.length){$('historyTable').replaceChildren(el('div',{className:'empty'},'No submission attempts recorded.'));return}
 table('historyTable',['Time','Supplier','Reference','Total','Status'],items.slice().reverse().map(x=>el('tr',{},cell(x.time),cell(x.supplier),cell(x.reference),cell(E.gbp(x.total),'num'),cell(x.status))));
}
let connectionCheck=0,refreshTimer;
let readyTab=null;
function showConnection(status,details,good=false){
 $('connectionBadge').textContent=status;$('connectionBadge').className='pill '+(good?'good':'');
 $('connectionDetails').textContent=details;$('connectionDetails').className='connection-details '+(good?'connected':'');
}
async function getTRMTabs(){return C.findTabs(await chrome.tabs.query({}));}
async function sendBridge(id,action,params={}){return chrome.tabs.sendMessage(id,{kind:'TIA',action,...params})}
async function ensureBridge(id){
 const tab=await chrome.tabs.get(id);
 if(C.classify(tab.url)!=='purchase')throw Error('This tab is not on the TRM Purchase Order page. Connect to TRM first.');
 if(tab.status==='loading')throw Error('TRM is still loading. Wait for the purchase-order page.');
 let reply;
 try{reply=await sendBridge(id,'ping')}catch{
  // A page opened before extension install/reload may have no content script.
  // Only inject the packaged read-only bridge on the verified TRM purchase page.
  try{await chrome.scripting.executeScript({target:{tabId:id},files:['engine.js','trm-connection.js','trm-bridge.js']});reply=await sendBridge(id,'ping')}
  catch(e){throw Error('Chrome could not attach the TRM bridge. Refresh the TRM page once. If needed, check that this extension has site access to travelresourcemanager.com. ('+e.message+')')}
 }
 if(!reply?.ok||reply.data?.version!=='1.1.0'||reply.data?.page!=='purchase')throw Error('TRM bridge is old or unavailable. Reload the purchase-order tab and try Connect to TRM again.');
 return reply.data;
}
async function refreshTabs(){
 const check=++connectionCheck;
 if(!ext){showConnection('Offline preview','This page is opened as a file, not as the installed Chrome extension. Open the extension from Chrome’s toolbar.');return}
 const tabs=await getTRMTabs();if(check!==connectionCheck)return;
 const purchases=tabs.filter(t=>t.kind==='purchase'),logins=tabs.filter(t=>t.kind==='login');
 const previous=val('trmTab');
 $('trmTab').replaceChildren(el('option',{value:''},purchases.length?'Choose a TRM purchase-order tab':'No purchase-order tab found'),...purchases.map(t=>el('option',{value:t.id},(t.title||'Purchase Order')+' · Tab '+t.id)));
 const selected=purchases.find(t=>String(t.id)===previous)|| (purchases.length===1?purchases[0]:null);
 if(selected)$('trmTab').value=String(selected.id);
 if(previous&&val('trmTab')!==previous)resetMatch();
 readyTab=null;
 if(!purchases.length){
  if(logins.length)showConnection('Sign-in required','TRM login page found in Chrome. Sign in there, then open Purchase Order. The dashboard will reconnect automatically.');
  else if(tabs.length)showConnection('TRM page found','TRM is open, but not on Purchase Order. Click Connect to TRM to open the required page.');
  else showConnection('No TRM tab','No TRM website is open in this Chrome profile. Click Connect to TRM and sign in there. A TRM tab in Firefox or another Chrome profile cannot connect.');
  $('bridgeHint').textContent='Use Connect to TRM to open the correct page.';return;
 }
 if(!selected){showConnection('Choose TRM tab','Multiple purchase-order tabs found. Choose the correct supplier’s tab from the list.');return;}
 if(selected.status==='loading'){showConnection('Loading TRM','Purchase-order page is loading. Connection will be checked again when it finishes.');return}
 try{await ensureBridge(selected.id);if(check!==connectionCheck)return;readyTab=selected.id;showConnection('Connected to TRM','Connected to the actual TRM Purchase Order page in this Chrome profile. Select the supplier and fetch purchases, then scan.',true);$('bridgeHint').textContent='TRM bridge connected. Fetch and scan eligible closing rows.'}
 catch(e){if(check!==connectionCheck)return;showConnection('TRM tab found',e.message);$('bridgeHint').textContent='The tab is detected, but the bridge is not responding.'}
}
async function connectTRM(){
 if(!ext)throw Error('Open this dashboard from the installed Chrome extension, not the index.html file.');
 const tabs=await getTRMTabs(),purchases=tabs.filter(t=>t.kind==='purchase'),login=tabs.find(t=>t.kind==='login');
 const chosen=purchases.find(t=>String(t.id)===val('trmTab'))||(purchases.length===1?purchases[0]:null);
 if(purchases.length>1&&!chosen){await refreshTabs();notice('Choose the correct purchase-order tab from the list.');return}
 if(chosen){await refreshTabs();$('trmTab').value=String(chosen.id);await refreshTabs();if(readyTab===chosen.id){notice('Connected to TRM. Choose the supplier and fetch purchases.','success');return}await focusTab(chosen.id);return;}
 if(login){await focusTab(login.id);notice('Sign in to TRM, then navigate to Purchase Order. This dashboard will detect the page.');return}
 const tab=await chrome.tabs.create({url:C.PURCHASE_URL});await focusTab(tab.id);notice('TRM opened in this Chrome profile. Sign in if required, then open Purchase Order.');scheduleRefresh();
}
function scheduleRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>refreshTabs().catch(showErr),300)}
function needTab(){if(!ext)throw Error('TRM integration requires the Chrome extension. Open the extension from Chrome’s toolbar.');const id=Number(val('trmTab'));if(!id)throw Error('Click Connect to TRM. Sign in and open Purchase Order in the same Chrome profile.');return id}
async function bridge(id,action,params={}){
 // Never retry a write after a send error. Ping/injection happens only before safe actions.
 if(['scan','fetch'].includes(action))await ensureBridge(id);
 let r;try{r=await sendBridge(id,action,params)}catch(e){throw Error('The TRM connection was interrupted. Check the purchase-order tab. ('+e.message+')')}
 if(!r?.ok)throw Error(r?.error||'TRM bridge did not respond');return r.data;
}
async function focusTab(id){await chrome.tabs.update(id,{active:true});const t=await chrome.tabs.get(id);await chrome.windows.update(t.windowId,{focused:true})}
async function scan(){if(state.demo)throw Error('Clear the example and import a real payment before connecting to TRM.');if(!state.plan)throw Error('Calculate GBP targets first.');const id=needTab(),snap=await bridge(id,'scan');if(!snap.supplier||snap.supplier.toUpperCase()!==state.plan.meta.supplier.toUpperCase())throw Error('Supplier mismatch. TRM supplier: '+(snap.supplier||'not readable')+'. Choose the exact supplier in TRM and fetch purchases.');if(state.plan.meta.branch&&snap.branch.toUpperCase()!==state.plan.meta.branch.toUpperCase())throw Error('TRM branch mismatch.');loadMatches(snap.rows,'trm',snap,id);notice('Scanned '+snap.rows.length+' available closing rows. Review exact and ambiguous matches.','success')}
function parseClosings(raw){const rows=E.parseDelimited(raw),h=rows[0].map(x=>E.tidy(x).toUpperCase()),fi=h.findIndex(x=>['FOLDER','PROFILE #','FOLDER NUMBER'].includes(x)),ai=h.indexOf('AMOUNT'),ri=h.indexOf('REFERENCE'),si=h.indexOf('SERVICE');if(fi<0||ai<0)throw Error('Closing data needs FOLDER and AMOUNT headers.');return rows.slice(1).filter(r=>r.some(x=>E.tidy(x))).map((r,i)=>({id:'manual-'+i,folder:E.folder(r[fi],state.plan.stripTL),amount:E.money(r[ai],{allowNegative:true}),reference:r[ri]||'',service:r[si]||''}))}
function payload(){const sel=selection(),p=state.plan;if(!sel||!p||state.source!=='trm'||!state.snapshot)throw Error('Live exact matching is required.');return {...sel,supplier:p.meta.supplier,branch:p.meta.branch,date:p.meta.date,reference:p.meta.reference,signature:state.snapshot.signature,token:crypto.randomUUID()}}
async function prepareLive(){if(repeated())throw Error('Existing submission attempt. Verify TRM before any repeat.');const p=payload();const verified=await bridge(state.tabId,'prepare',{payload:p});state.prepared=p;notice('Prepared '+verified.count+' exact closing records for '+E.gbp(verified.total)+'. Reference and date verified.','success');renderReview()}
async function submitLive(){
 if(repeated()||!state.prepared||!selection())throw Error('No eligible fresh prepared invoice.');
 const p=state.prepared,verified=await bridge(state.tabId,'verify');if(!confirm('Create a real trade invoice in TRM?\n\nSupplier: '+p.supplier+'\nReference: '+p.reference+'\nDate: '+p.date+'\nAmount: '+E.gbp(verified.total)+'\nClosings: '+verified.count+'\n\nThis posts an accounting record. Confirm only after checking the bank statement and closing selections.'))return;
 const entry={spmsPaymentId:state.spmsRequest?.paymentId||null,key:keyFor(state.plan),time:new Date().toLocaleString(),supplier:p.supplier,reference:p.reference,total:p.total,status:'Attempt started — verify in TRM'};const list=ledger();if(!list||list.some(x=>x.key===entry.key||(entry.spmsPaymentId&&x.spmsPaymentId===entry.spmsPaymentId)))throw Error('Duplicate or unavailable attempt log. Posting blocked.');list.push(entry);localStorage.setItem('tia-attempts-v1',JSON.stringify(list));state.prepared=null;renderHistory();renderReview();
 try{const res=await bridge(state.tabId,'submit',{token:p.token});entry.status='Create clicked — verify invoice number';notice(res.message,'success')}catch(e){entry.status='Outcome unknown — inspect TRM';notice(e.message+' Do not retry until you verify the invoice outcome.','error')}finally{localStorage.setItem('tia-attempts-v1',JSON.stringify(list));renderHistory();renderReview();await focusTab(state.tabId)}
}
function csvCell(v){let s=String(v??'');if(/^[=+\-@\t\r]/.test(s)&&!/^[-]?\d+(?:\.\d+)?$/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'}
function exportAudit(){const p=state.plan;if(!p)throw Error('Calculate first');const rows=[['SPMS payment ID',state.spmsRequest?.paymentId||''],['SPMS company',state.spmsRequest?.company||''],['Reference',p.meta.reference],['Supplier',p.meta.supplier],['Post date',p.meta.date],['Branch',p.meta.branch],['Currency',p.currency],['Source total',E.fmt(p.sourceTotal)],['Payment debit GBP',E.fmt(p.bankDebit)],['Bank charges GBP',E.fmt(p.charges)],['Total bank GBP',E.fmt(p.bankTotal)],['Invoice target GBP',E.fmt(p.target)],['Effective source units per GBP',p.rate.toFixed(8)],['Payment statement',p.meta.bankDescription],['Charge statement',p.meta.chargesDescription],['Match source',state.source||'Not matched'],['Ready',selection()?'Exact selections':'Not ready'],[],['Folder','Original folders','Source amount','Sheet GBP','Target GBP','Matched GBP','Status']];for(const g of p.folders){const m=state.matched?.find(x=>x.folder===g.folder);rows.push([g.folder,g.originalFolders.join('; '),E.fmt(g.source),g.hasSheetGBP?E.fmt(g.sheetGBP):'',E.fmt(g.target),m?E.fmt(sums(m).sum):'',m?status(m):'Not matched'])}
 rows.push([],['Excel row','Original folder','Supplier invoice','Service','Source amount','Allocated GBP']);for(const l of p.lines)rows.push([l.row,l.folder,l.invoice,l.service,E.fmt(l.amount),E.fmt(l.gbp)]);rows.push([],['Folder','Closing reference','Service','Amount GBP','Closing identity']);for(const m of state.matched||[]){const ids=sums(m).ids;for(const c of m.candidates.filter(c=>ids.has(c.id)))rows.push([m.folder,c.reference,c.service,E.fmt(c.amount),c.id])}
 const blob=new Blob(['\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=el('a',{href:url,download:p.meta.reference.replace(/[^a-z0-9 -]/gi,'_').slice(0,80)+'-trade-invoice-audit.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function extractAmount(text){
 const tagged=[...text.matchAll(/(?:£|\bGBP\s*)\s*([0-9][0-9,]*(?:\.\d{1,2})?)(?![\d.])/gi),...text.matchAll(/([0-9][0-9,]*(?:\.\d{1,2})?)\s*\bGBP\b/gi)].map(x=>E.money(x[1]));
 const values=[...new Set(tagged)];if(values.length===1)return values[0];if(values.length>1)throw Error('Multiple GBP amounts in statement line; enter the debit manually.');
 const cols=text.split('\t').map(x=>x.trim());if(cols.length>1){const match=cols.at(-1);if(/^-?[0-9,]+\.\d{2}$/.test(match))return E.money(match.replace(/^-/,''))}
 throw Error('No unambiguous GBP amount in statement. Enter the positive debit manually.');
}
function demo(){const rows=[['Example Transport Pmt 01'],['FOLDER','SUPPLIER INV.','PMT. FOR','TOTAL COST','REMARKS'],['TL123456','EX-01','TRANSPORT','GBP 100.00','Closed'],['TL123457','EX-02','TRANSPORT','GBP 25.00','Closed']];importRows(rows);$('supplier').value='EXAMPLE SUPPLIER';$('bankDescription').value='EXAMPLE TRANSFER 125.00 GBP';$('bankDebit').value='125.00';$('charges').value='0.00';$('chargesDescription').value='';$('branch').value='';state.demo=true;calculate();$('closingPaste').value='FOLDER\tAMOUNT\tREFERENCE\tSERVICE\n123456\t40.00\tC1\tTransport\n123456\t60.00\tC2\tTransport\n123456\t80.00\tC3\tOther\n123457\t30.00\tC4\tTransport\n123457\t-5.00\tC5\tRefund';loadMatches(parseClosings(val('closingPaste')),'manual');notice('Example loaded: £100 matches £40 + £60, and £25 matches £30 − £5. Example cannot post.','success')}
function bind(id,fn){$(id).addEventListener('click',async()=>{if(state.busy)return;state.busy=true;renderReview();try{await fn()}catch(e){showErr(e)}finally{state.busy=false;renderReview()}})}
fields.forEach(id=>$(id).addEventListener('input',invalidate));$('trmTab').addEventListener('change',()=>{resetMatch();refreshTabs().catch(showErr)});$('date').value=dateLocal();
$('file').addEventListener('change',async()=>{try{await importFile($('file').files[0])}catch(e){showErr(e)}});$('blockSelect').addEventListener('change',()=>{try{importBlock(Number(val('blockSelect')))}catch(e){showErr(e)}});$('sheetSelect').addEventListener('change',async()=>{try{importRows(await state.workbook.readSheet(Number(val('sheetSelect'))))}catch(e){showErr(e)}})
bind('extractAmounts',()=>{const payment=extractAmount(val('bankDescription'));const charge=val('chargesDescription')?extractAmount(val('chargesDescription')):0;$('bankDebit').value=E.fmt(payment);$('charges').value=E.fmt(charge);invalidate();notice('Extracted amounts. Verify the debit and charge against your bank statement before calculating.','success')});bind('parsePaste',()=>importRows(E.parseDelimited(val('paymentPaste'))));bind('clearPayment',()=>{state.spmsRequest=null;$('incomingRequest').hidden=true;if(state.demo){['supplier','reference','bankDebit','bankDescription','chargesDescription','branch'].forEach(id=>$(id).value='');$('charges').value='0.00';}state.imported=null;state.demo=false;state.workbook=null;$('file').value='';$('paymentPaste').value='';$('closingPaste').value='';$('filename').textContent='No file chosen';$('sheetWrap').hidden=true;$('blockWrap').hidden=true;invalidate()});bind('calculate',calculate);bind('demo',demo);bind('refreshTabs',refreshTabs);bind('openTRM',connectTRM);bind('connectTRM',connectTRM);bind('fetch',async()=>{if(state.demo)throw Error('Example data cannot be fetched in TRM.');const supplier=val('supplier');if(!supplier)throw Error('Enter supplier first.');const id=needTab();resetMatch();try{const res=await bridge(id,'fetch',{supplier});notice(res.message)}catch(e){showErr(e)}await focusTab(id)});bind('scan',scan);bind('matchManual',()=>{if(!state.plan)throw Error('Calculate GBP targets first.');loadMatches(parseClosings(val('closingPaste')),'manual');notice('Offline matches calculated.','success')});bind('prepare',prepareLive);bind('submit',submitLive);bind('showTRM',()=>focusTab(state.tabId));bind('exportAudit',exportAudit);
document.querySelectorAll('.nav').forEach(a=>a.addEventListener('click',()=>{document.querySelectorAll('.nav').forEach(x=>x.classList.remove('active'));a.classList.add('active')}));
renderHint();renderReview();renderHistory();refreshTabs().catch(showErr);
if(ext){
 chrome.tabs.onUpdated.addListener((id,change,tab)=>{if((change.url||change.status==='complete')&&(C.classify(tab.url||change.url)!=='other'||String(id)===val('trmTab')))scheduleRefresh()});
 chrome.tabs.onRemoved.addListener(()=>scheduleRefresh());
 chrome.tabs.onCreated.addListener(tab=>{if(C.classify(tab.url||tab.pendingUrl)!=='other')scheduleRefresh()});
 window.addEventListener('focus',scheduleRefresh);
}

