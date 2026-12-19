/* SPMS paid payment → locally paired TRM automation draft. No database writes. */
(function(root){
'use strict';
const E=InvoiceEngine,P=SPMSProtocol,DRAFT_KEY='spms-trm-daily-draft-v1';
let selectedId='',imported=null,rawRows=null,blocks=[],workbook=null,context=null,requestBusy=false,sourceNote='';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const val=id=>$(id).value.trim();
function dateLocal(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function sessionOK(){if(!context||!context.requireSession())throw Error('Your SPMS session has expired. Sign in again.')}
function draft(userId,take=false){try{const s=JSON.parse(sessionStorage.getItem(DRAFT_KEY)||'null');if(!s)return null;if(s.userId!==userId||Date.now()-s.time>30*60*1000||!Array.isArray(s.rows)||s.rows.length>1000){sessionStorage.removeItem(DRAFT_KEY);return null}if(take)sessionStorage.removeItem(DRAFT_KEY);return s}catch{sessionStorage.removeItem(DRAFT_KEY);return null}}
function reset(){selectedId='';imported=null;rawRows=null;blocks=[];workbook=null;context=null;sourceNote='';requestBusy=false;sessionStorage.removeItem(DRAFT_KEY)}
function message(text,kind=''){const n=$('trmRequestMessage');if(!n)return;n.textContent=text;n.className='trm-notice '+kind;n.hidden=false}
function selectedRequest(){return context?.requests.find(r=>r.id===selectedId&&r.status==='Paid')}
function bridge(action,payload){
 return new Promise((resolve,reject)=>{
  if(!/^https?:$/.test(location.protocol)){reject(Error('Serve the SPMS website over HTTPS or localhost.'));return}
  const id=crypto.randomUUID();let timer;
  const listener=event=>{if(event.source!==window||event.origin!==location.origin||event.data?.channel!=='SPMS_TRM_RESPONSE_V1'||event.data.id!==id)return;clearTimeout(timer);window.removeEventListener('message',listener);event.data.ok?resolve(event.data):reject(Error(event.data.error||'Connection failed.'))};
  window.addEventListener('message',listener);timer=setTimeout(()=>{window.removeEventListener('message',listener);reject(Error('TRM companion has not responded. Open the companion, pair this SPMS website, or download the request file.'))},5000);
  window.postMessage({channel:'SPMS_TRM_REQUEST_V1',id,action,payload},location.origin);
 })
}
async function checkConnection(){
 const status=$('trmConnectionStatus');if(!status)return;status.textContent='Checking companion…';status.className='trm-badge';
 try{await bridge('ping');if(!status.isConnected)return;status.textContent='Companion connected';status.className='trm-badge good'}
 catch{if(!status.isConnected)return;status.textContent='Companion not connected';status.className='trm-badge warn'}
}
function render(rootEl,ctx){
 context=ctx;sessionOK();const paid=ctx.requests.filter(r=>r.status==='Paid');if(!paid.some(r=>r.id===selectedId))selectedId='';
 const carried=draft(ctx.current.id,true);
 rootEl.innerHTML=`<div class="page-head"><div><h1>Trade Invoices</h1><p>Prepare a verified supplier payment and send it to the TRM companion.</p></div><span class="trm-badge" id="trmConnectionStatus">Checking companion…</span></div>
 <div class="trm-notice" id="trmRequestMessage" hidden role="status"></div>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Payment request</h2><button type="button" class="btn btn-light btn-small" id="trmCheckConnection">Check connection</button></div>
 <div class="field"><label>Paid payment request *</label><select id="trmPaymentSelect"><option value="">Select a paid payment request</option>${paid.map(r=>`<option value="${esc(r.id)}" ${r.id===selectedId?'selected':''}>${esc(r.paymentName)} · ${esc(r.company)} · ${esc(r.currency)} ${esc(r.amount)}</option>`).join('')}</select></div>
 <div id="trmRequestDetails" class="trm-details"></div>
 <div class="form-grid"><div class="field"><label>TRM supplier (exact name) *</label><input id="trmSupplier" placeholder="HIJAZ WAY TRANSPORT"></div><div class="field"><label>Invoice reference / payment heading *</label><input id="trmReference" placeholder="Hijaz Way Transport Pmt 12"></div>
 <div class="field"><label>Currency</label><input id="trmCurrency" readonly></div><div class="field"><label>Post date *</label><input type="date" id="trmPostDate" value="${dateLocal()}"></div>
 <div class="field"><label>TRM branch (optional)</label><input id="trmBranch" placeholder="Exact TRM branch"></div><label class="trm-check"><input type="checkbox" id="trmNormalize" checked> Treat TL123456 as folder 123456</label></div>
 </section>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Bank statement</h2></div><div class="form-grid"><div class="field"><label>Bank statement description *</label><textarea id="trmBankDescription" rows="3" placeholder="Paste bank payment description"></textarea></div><div class="field"><label>Actual GBP principal debit (£) *</label><input id="trmBankDebit" inputmode="decimal" placeholder="0.00"><small>Check the actual bank debit, not an estimated exchange rate.</small></div>
 <div class="field"><label>Separate charges statement description</label><textarea id="trmChargesDescription" rows="3"></textarea></div><div class="field"><label>Separate GBP charges (£)</label><input id="trmCharges" inputmode="decimal" value="0.00"><small>Enter zero if charges are already included in the debit.</small></div></div><div class="notice">GBP payments use the sheet total; foreign currency payments allocate the actual GBP bank debit plus separate charges. Verify the source amount and bank descriptions before requesting an invoice.</div></section>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Invoice details / folder lines</h2><span id="trmLineCount" class="trm-badge">0 rows</span></div><p class="muted">Import the Excel payment chunk with FOLDER or PROFILE # and TOTAL COST / TOTAL AMOUNT headers. You can also select rows from Daily Supplier Sheet.</p><div class="field"><label>Upload Excel or CSV</label><input id="trmFile" type="file" accept=".xlsx,.csv,.tsv,.txt"></div><div class="form-grid"><div class="field" id="trmSheetWrap" hidden><label>Worksheet</label><select id="trmSheet"></select></div><div class="field" id="trmBlockWrap" hidden><label>Payment chunk</label><select id="trmBlock"></select></div></div><div class="field"><label>Or paste Excel rows</label><textarea id="trmPaste" rows="6" placeholder="FOLDER&#9;TOTAL COST&#10;123456&#9;100.00"></textarea></div><div class="trm-actions"><button class="btn btn-light" id="trmImportPaste">Import pasted lines</button><button class="btn btn-light" id="trmClearLines">Clear lines</button><a href="daily-supplier-sheet.html" class="btn btn-light trm-link">Daily Supplier Sheet</a></div><div id="trmImportNote" class="muted trm-import-note"></div><div id="trmLines" class="table-wrap"><p class="empty">No folder lines imported.</p></div></section>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Request trade invoice</h2></div><div id="trmPreview" class="trm-details"></div><label class="trm-check"><input type="checkbox" id="trmReviewConfirmed"> I verified the supplier, folder lines, currency and actual bank deduction.</label><div class="trm-actions"><button type="button" class="btn btn-light" id="trmValidate">Validate & preview</button><button type="button" class="btn btn-primary" id="trmSend">Request Trade Invoice</button><button type="button" class="btn btn-light" id="trmDownload">Download request file</button></div><p class="muted">A request opens a draft in the Chrome companion. The companion matches exact TRM closings and requires review before creating an invoice. SPMS status remains Paid until you verify creation and update it yourself.</p></section>`;
 if(!paid.length)message('No Paid payment requests are available. Record the payment and change its status to Paid first.','warn');
 $('trmPaymentSelect').onchange=()=>{selectedId=val('trmPaymentSelect');prefill();$('trmReviewConfirmed').checked=false;clearPreview()};
 $('trmCheckConnection').onclick=checkConnection;
 $('trmImportPaste').onclick=()=>run(()=>importRows(E.parseDelimited($('trmPaste').value)));
 $('trmClearLines').onclick=()=>{imported=null;workbook=null;rawRows=null;blocks=[];sourceNote='';$('trmFile').value='';$('trmPaste').value='';$('trmSheetWrap').hidden=true;$('trmBlockWrap').hidden=true;renderLines()};
 $('trmFile').onchange=()=>run(async()=>{const file=$('trmFile').files[0];if(!file)return;imported=null;renderLines();workbook=null;$('trmSheetWrap').hidden=true;if(/\.xlsx$/i.test(file.name)){workbook=await XlsxReader.open(file);$('trmSheet').replaceChildren(...workbook.sheets.map((n,i)=>new Option(n,String(i))));$('trmSheetWrap').hidden=false;importRows(await workbook.readSheet(0))}else{if(file.size>20*1024*1024)throw Error('File too large');importRows(E.parseDelimited(await file.text()))}});
 $('trmSheet').onchange=()=>run(async()=>importRows(await workbook.readSheet(Number(val('trmSheet')))));
 $('trmBlock').onchange=()=>run(()=>importBlock(Number(val('trmBlock'))));
 $('trmValidate').onclick=()=>run(()=>{const p=payload(false);showPreview(p);message('Amount and folder totals validated. Check the invoice request details.','good')});
 $('trmSend').onclick=()=>run(async()=>{const p=payload(true);showPreview(p);const result=await bridge('request',p);message(result.message+' The SPMS payment remains Paid.','good')});
 $('trmDownload').onclick=()=>run(()=>{const p=payload(true);showPreview(p);download(p);message('Request file downloaded. Open the TRM companion and import it under SPMS connection.','good')});
 for(const id of ['trmSupplier','trmReference','trmPostDate','trmBranch','trmNormalize','trmBankDescription','trmBankDebit','trmChargesDescription','trmCharges'])$(id).addEventListener('input',()=>{$('trmReviewConfirmed').checked=false;clearPreview()});
 prefill();if(imported)renderLines();
 if(carried){run(()=>loadDaily(carried));}
 checkConnection();
}
function prefill(){
 const r=selectedRequest();$('trmRequestDetails').innerHTML=r?`<div><small>Company</small><b>${esc(r.company)}</b></div><div><small>Vendor</small><b>${esc(r.vendor)}</b></div><div><small>Request amount</small><b>${esc(r.currency)} ${esc(r.amount)}</b></div><div><small>Recorded settled amount</small><b>${r.settled===''?'—':esc(r.currency)+' '+esc(r.settled)}</b></div><div><small>Status</small><b>Paid</b></div>`:'<span class="muted">Select the paid payment request to prefill its details.</span>';
 $('trmSupplier').value=r?.vendor||'';$('trmReference').value=r?.paymentName||'';$('trmCurrency').value=r?.currency||'';$('trmBankDescription').value=r?.statement||'';
 $('trmBankDebit').value=r?.currency==='GBP'?String(r.amount):'';$('trmCharges').value='0.00';$('trmChargesDescription').value='';
 if(imported?.reference)$('trmReference').value=imported.reference;
}
function clearPreview(){$('trmPreview').replaceChildren();$('trmPreview').textContent='Validate to preview the amount and folder targets.';}
function renderLines(){
 $('trmReviewConfirmed').checked=false;clearPreview();
 if(!imported){$('trmLineCount').textContent='0 rows';$('trmLines').innerHTML='<p class="empty">No folder lines imported.</p>';$('trmImportNote').textContent='';return}
 $('trmLineCount').textContent=imported.lines.length+' rows';
 const sum=imported.lines.reduce((a,b)=>a+b.amount,0);$('trmImportNote').textContent=(sourceNote?sourceNote+' · ':'')+'Source total: '+E.fmt(sum)+(imported.currency?' '+imported.currency:' (verify currency)')+(imported.warnings?.length?' · '+imported.warnings.length+' non-Closed remarks require review':'');
 $('trmLines').innerHTML='<table><thead><tr><th>Row</th><th>Folder</th><th>Supplier invoice</th><th>Service</th><th>Total amount</th><th>Remarks</th></tr></thead><tbody>'+imported.lines.map(r=>'<tr><td>'+esc(r.row)+'</td><td>'+esc(r.folder)+'</td><td>'+esc(r.invoice)+'</td><td>'+esc(r.service)+'</td><td>'+esc(E.fmt(r.amount))+'</td><td>'+esc(r.remarks)+'</td></tr>').join('')+'</tbody></table>';
}
function importRows(rows){imported=null;renderLines();rawRows=rows;blocks=E.paymentBlocks(rows);if(!blocks.length)throw Error('No FOLDER / PROFILE # and amount header found.');$('trmBlockWrap').hidden=blocks.length<2;$('trmBlock').replaceChildren(...blocks.map((b,i)=>new Option(b.heading+' · row '+(b.header+1),String(i))));importBlock(0)}
function importBlock(i){imported=null;renderLines();const b=blocks[i];if(!b)throw Error('Choose a valid payment chunk.');imported=E.parseSheet(rawRows.slice(b.start,b.end));imported.lines.forEach(x=>x.row+=b.start);sourceNote='Imported invoice details';if(imported.reference)$('trmReference').value=imported.reference;renderLines();message('Invoice lines imported. Review the currency and payment totals.','good')}
function loadDaily(d){
 imported=null;renderLines();if(!d.rows.length)throw Error('No Daily Supplier Sheet rows selected.');
 const suppliers=[...new Set(d.rows.map(x=>String(x.supplier||'').trim()).filter(Boolean))];if(suppliers.length>1)throw Error('Select Daily Supplier Sheet records for one supplier per invoice request.');
 const rows=d.rows.map((x,i)=>({row:i+1,folder:String(x.folder||''),amount:E.money(x.amount),sheetGBP:null,invoice:'',service:'',remarks:''}));
 rows.forEach(x=>{E.folder(x.folder);if(x.amount<=0)throw Error('Daily Supplier Sheet contains a non-positive amount.')});
 imported={lines:rows,currency:'',reference:'',warnings:[]};sourceNote='Daily Supplier Sheet selection'+(suppliers.length?' · suppliers: '+suppliers.join(', '):'');renderLines();message('Selected Daily Supplier Sheet rows imported. Choose the paid payment and confirm their currency.','good');
}
function payload(requireConfirm){
 sessionOK();const r=selectedRequest();if(!r)throw Error('Select an existing Paid payment request.');if(!imported)throw Error('Import invoice folder lines first.');if(imported.currency&&imported.currency!==r.currency)throw Error('The Excel currency differs from the selected payment currency.');
 if(requireConfirm&&!$('trmReviewConfirmed').checked)throw Error('Confirm that you reviewed the payment details.');
 return P.validate({version:1,source:'SPMS',paymentId:r.id,company:r.company,vendor:r.vendor,reference:val('trmReference'),supplier:val('trmSupplier'),currency:r.currency,date:val('trmPostDate'),branch:val('trmBranch'),requestedAmount:E.money(String(r.amount)),bankDebit:E.money(val('trmBankDebit')),charges:E.money(val('trmCharges'),{blank:true}),bankDescription:val('trmBankDescription'),chargesDescription:val('trmChargesDescription'),stripTL:$('trmNormalize').checked,lines:imported.lines});
}
function showPreview(p){const plan=E.prepare(p.lines,p);$('trmPreview').innerHTML=`<div><small>Source payment</small><b>${esc(p.currency)} ${E.fmt(p.requestedAmount)}</b></div><div><small>Bank total</small><b>${E.gbp(plan.bankTotal)}</b></div><div><small>Trade invoice target</small><b>${E.gbp(plan.target)}</b></div><div><small>Folder groups</small><b>${plan.folders.length}</b></div><div><small>Reference</small><b>${esc(p.reference)}</b></div><div><small>Supplier</small><b>${esc(p.supplier)}</b></div>`}
function download(p){const blob=new Blob([JSON.stringify(p,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=p.reference.replace(/[^a-z0-9 -]/gi,'_').slice(0,70)+'-TRM-request.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function run(fn){if(requestBusy)return;requestBusy=true;const btns=['trmSend','trmDownload','trmValidate'].map($);btns.forEach(b=>{if(b)b.disabled=true});try{await fn()}catch(e){message(e.message||String(e),'error')}finally{requestBusy=false;btns.forEach(b=>{if(b)b.disabled=false})}}
root.SPMSTrade={render,select:id=>{selectedId=id;imported=null;sourceNote=''},hasDraft:userId=>!!draft(userId),reset};
})(globalThis);
