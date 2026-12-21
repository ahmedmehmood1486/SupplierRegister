/* Admin-only SPMS→Supabase queue→GitHub Python worker. */
(function(root){
'use strict';
const E=InvoiceEngine,P=SPMSProtocol,DRAFT_KEY='spms-trm-daily-draft-v1';
let selectedId='',imported=null,rawRows=null,blocks=[],workbook=null,context=null,requestBusy=false,sourceNote='';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const val=id=>$(id).value.trim();
function dateLocal(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function sessionOK(){if(!context||!context.requireSession())throw Error('Your SPMS session has expired. Sign in again.');if(context.current.role!=='Admin')throw Error('Only Admin users may request trade invoices.');}
function draft(userId,take=false){try{const s=JSON.parse(sessionStorage.getItem(DRAFT_KEY)||'null');if(!s)return null;if(s.userId!==userId||Date.now()-s.time>30*60*1000||!Array.isArray(s.rows)||s.rows.length>1000){sessionStorage.removeItem(DRAFT_KEY);return null}if(take)sessionStorage.removeItem(DRAFT_KEY);return s}catch{sessionStorage.removeItem(DRAFT_KEY);return null}}
function reset(){workerSeq++;jobSeq++;jobs=[];snapshot=refreshed=null;selectedId='';imported=null;rawRows=null;blocks=[];workbook=null;context=null;sourceNote='';requestBusy=false;workerPostingEnabled=false;clearInterval(refreshTimer);sessionStorage.removeItem(DRAFT_KEY)}
function message(text,kind=''){const n=$('trmRequestMessage');if(!n)return;n.textContent=text;n.className='trm-notice '+kind;n.hidden=false}
function selectedRequest(){return context?.requests.find(r=>r.id===selectedId&&r.status==='Paid')}
let refreshTimer=null, workerPostingEnabled=false;
const db=()=>window.spmsSupabase;
async function rpc(name,args={}){sessionOK();const {data,error}=await db().rpc(name,args);if(error)throw Error(error.message);return data;}
async function scheduledQueueMessage(){return "Saved to queue. The scheduled GitHub worker will pick it up; use Run workflow in GitHub Actions for an immediate manual check."}
let snapshot=null, jobs=[], refreshed=null, workerSeq=0, jobSeq=0;
function pkt(t){
 return t?new Date(t).toLocaleString('en-GB',{timeZone:'Asia/Karachi',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'No record';
}
function nextSlot(){
 const d=new Date();d.setUTCSeconds(0,0);
 d.setUTCMinutes(d.getUTCMinutes()+15-((d.getUTCMinutes()+8)%15));
 return pkt(d);
}
function progress(){
 const area=$('trmProgress');if(!area)return;
 const pending=jobs.filter(j=>['queued','scanning','approved','verifying','posting'].includes(j.status));
 const j=pending.find(x=>['scanning','verifying','posting'].includes(x.status))||pending[0]||jobs.find(x=>x.status!=='cancelled')||jobs[0];
 const last=snapshot?.last_poll_at;
 const facts=[['Last worker check',snapshot?pkt(last):'Unavailable'],['Last TRM login',snapshot?pkt(snapshot.last_login_at):'Unavailable'],['Invoice list refreshed',refreshed?pkt(refreshed):'Unavailable']];
 if(pending.length)facts.push(['Next scheduled run¹',nextSlot()]);
 let html='<div class="trm-details">'+facts.map(([k,v])=>'<div><small>'+k+'</small><b>'+v+'</b></div>').join('')+'</div>';
 if(j){
   const label=j.request_payload?.reference||j.id;
   const elapsed=Math.max(0,Math.floor((Date.now()-Date.parse(j.created_at))/60000));
   const stage=['queued','scanning','awaiting_approval','approved','verifying','posting','created'].indexOf(j.status);
   let note=j.status_message||'';
   if(j.status==='queued'){
     note='Queued for '+elapsed+' min. '+(!snapshot?'Worker status unavailable.':!last||Date.parse(last)<Date.parse(j.created_at)?'No worker check recorded since submission.':'A worker check was recorded. This request is still waiting to be claimed.');
   }else if(j.status==='approved'&&snapshot?.posting_enabled===false)note='Approved. Live posting is disabled.';
   else if(j.status==='scanning')note='The worker claimed this request. TRM sign-in or purchase matching is in progress.';
   else if(j.status==='unknown')note='Check the invoice directly in TRM before taking further action.';
   html+='<div style="overflow-wrap:anywhere"><b>'+esc(label)+'</b> · <strong>'+esc(badgeStatus(j.status))+'</strong></div>';
   if(stage>=0)html+='<ol style="display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:12px 0">'+['Queued','Scanning','Matched','Authorized','Verifying','Posting','Created'].map((name,i)=>'<li '+(i===stage?'aria-current="step" ':'')+'class="trm-badge '+(i<stage?'good':'')+'" style="'+(i===stage?'background:var(--burgundy,#542331);color:white;':'')+'">'+(i<stage?'✓ ':'')+name+'</li>').join('')+'</ol>';
   html+='<p style="margin:8px 0">'+esc(note)+'</p><small>Submitted '+pkt(j.created_at)+' · Updated '+pkt(j.updated_at)+'</small>';
 }
 html+='<p class="muted" style="margin-bottom:0">Pakistan time · Refreshes every 30 seconds while visible.'+(pending.length?' ¹ GitHub runs may be delayed.':'')+'</p>';
 if(area.innerHTML!==html)area.innerHTML=html;
}

function updateApproval(button) {
 const enabled = workerPostingEnabled && button.dataset.exact === 'yes';
 button.disabled = !enabled;
 button.style.opacity = enabled ? '1' : '0.62';
 button.style.cursor = enabled ? 'pointer' : 'not-allowed';
 button.textContent = enabled ? 'Approve TRM invoice'
   : button.dataset.exact !== 'yes' ? 'Approval locked · Check preview'
   : snapshot?.posting_enabled === false ? 'Approval locked · Posting disabled'
   : 'Approval locked · Worker unverified';
 button.title = enabled ? 'Approve this invoice for live processing' : button.textContent;
}

function approvalControls(action, job) {
 const p = job.request_payload || {};
 const preview = job.preview;
 const folders = Array.isArray(preview?.folders) ? preview.folders : [];
 const exact = preview?.exact === true && Number.isSafeInteger(preview.total) &&
   preview.total > 0 && folders.length > 0 &&
   folders.every(f => f.status === 'matched' && Number.isSafeInteger(f.target) &&
     Array.isArray(f.closings) && f.closings.length &&
     f.closings.every(c => Number.isSafeInteger(c.amount)) &&
     f.closings.reduce((sum,c) => sum+c.amount,0) === f.target) &&
   folders.reduce((sum,f) => sum+f.target,0) === preview.total;
 const summary = () => [
   'Supplier: ' + p.supplier, 'Reference: ' + p.reference,
   'Post date: ' + p.date, 'Total: ' + E.gbp(preview.total),
   'Folders: ' + folders.length + ' · Closings: ' + folders.reduce((n,f)=>n+f.closings.length,0),
   ...folders.slice(0,10).map(f => f.folder + '   ' +
      f.closings.slice(0,6).map(c=>E.gbp(c.amount)).join(' + ') +
      (f.closings.length>6?' …':'') + ' → ' + E.gbp(f.target)),
   'Review all services and references under Review closing combinations.'
 ].join('\n');

 // Simulation has no approval RPC, even if live posting is enabled later.
 const test = document.createElement('button');
 test.type = 'button';
 test.className = 'btn btn-light';
 test.textContent = 'Test approval (no posting)';
 test.onclick = () => {
   try {
     sessionOK();
     if (!exact) return alert('Cannot verify all closing amounts. Refresh the invoice preview.');
     if (confirm('TEST ONLY — no approval will be saved and nothing will be posted.\n\n'+summary()))
       alert('Test complete. No approval was sent. The invoice status was left unchanged.');
   } catch (error) { alert(error.message); }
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
   if (!exact || !workerPostingEnabled || live.disabled) return;
   if (!confirm('LIVE APPROVAL — the worker may create this invoice in TRM.\n\n'+summary())) return;
   live.disabled = true;
   try {
     const fresh = await rpc('spms_trm_worker_status');
     if (fresh?.posting_enabled !== true || !fresh.last_poll_at || !live.isConnected)
       throw Error('Live approval blocked. Refresh worker status and review again.');
     await rpc('spms_trm_approve',{p_job_id:job.id});
     message(await scheduledQueueMessage(),'good');
   } catch (err) {
     alert('Check invoice history before trying again. '+err.message);
   } finally {
     await refreshJobs();
     await checkConnection();
   }
 });
 action.append(live);
}

async function checkConnection(){
 const seq=++workerSeq;
 const status=$('trmConnectionStatus');if(!status)return;status.textContent='Checking GitHub worker…';status.className='trm-badge';workerPostingEnabled=false;document.querySelectorAll('[data-trm-approve]').forEach(updateApproval);
 try{const data=await rpc('spms_trm_worker_status');if(!status.isConnected||seq!==workerSeq)return;snapshot=data;progress();
  if(!data?.last_poll_at){status.textContent='Worker not started';status.className='trm-badge warn';$('trmWorkerInfo').textContent='Run the GitHub Actions workflow once after configuring the SQL migration and secrets.';return}
  const last=new Date(data.last_poll_at);
  workerPostingEnabled=data.posting_enabled===true;document.querySelectorAll('[data-trm-approve]').forEach(updateApproval);
  status.textContent='Worker · '+String(data.state||'unknown').replaceAll('_',' ');
  status.className='trm-badge '+(data.state==='login_failed'?'warn':'good');
  $('trmWorkerInfo').textContent=data.posting_enabled?'Live posting enabled':'Review only · Live posting disabled';
 }catch(e){if(!status.isConnected||seq!==workerSeq)return;snapshot=null;document.querySelectorAll('[data-trm-approve]').forEach(updateApproval);progress();status.textContent='Worker status unavailable';status.className='trm-badge warn';$('trmWorkerInfo').textContent='Could not refresh worker status. '+e.message}
}
const badgeStatus=s=>({queued:'Queued',scanning:'Scanning TRM',awaiting_approval:'Ready for approval',approved:'Approved / queued',verifying:'Verifying',posting:'Posting',created:'Created',needs_review:'Needs review',failed:'Failed',unknown:'Verify outcome in TRM',cancelled:'Cancelled'})[s]||s;
async function refreshJobs(){
 const seq=++jobSeq;
 const root=$('trmJobs');if(!root)return;
 try{sessionOK();const {data,error}=await db().from('spms_trm_invoice_jobs').select('id,payment_id,requested_by,status,status_message,request_payload,preview,result,invoice_number,created_at,updated_at').order('created_at',{ascending:false}).limit(100);if(error)throw Error(error.message);if(!root.isConnected||seq!==jobSeq)return;
  const openJobs=new Set(Array.from(root.querySelectorAll('details[open]'),d=>d.parentElement.dataset.job));
  jobs=data||[];refreshed=new Date();progress();
  root.replaceChildren();if(!data?.length){root.innerHTML='<p class="empty">No trade invoice requests yet.</p>';return}
  for(const job of data){const p=job.request_payload||{},preview=job.preview||job.result;const box=document.createElement('div');box.className='trm-job';box.dataset.job=job.id;
   const cls=job.status==='created'||job.status==='awaiting_approval'?'good':['failed','needs_review','unknown'].includes(job.status)?'warn':'';
   box.innerHTML=`<div class="trm-panel-head"><div><b>${esc(p.reference||'Trade invoice request')}</b><div class="muted">${esc(p.company||'')} · ${esc(p.supplier||'')} · ${esc(p.currency||'')} ${esc(E.fmt(Number(p.requestedAmount||0)))} · ${esc(new Date(job.created_at).toLocaleString())}</div></div><span class="trm-badge ${cls}">${esc(badgeStatus(job.status))}</span></div><p class="muted">${esc(job.status_message||'')}${job.invoice_number?' · Invoice '+esc(job.invoice_number):''}</p>`;
   if(preview?.folders&&Array.isArray(preview.folders)){const details=document.createElement('details');details.innerHTML='<summary>Review closing combinations · target '+esc(E.gbp(preview.total))+'</summary><div class="table-wrap"><table><thead><tr><th>Folder</th><th>GBP target</th><th>Match</th><th>Selected closing amounts / service / reference</th></tr></thead><tbody>'+preview.folders.map(f=>'<tr><td>'+esc(f.folder)+'</td><td>'+esc(E.gbp(f.target))+'</td><td>'+esc(f.status)+'</td><td>'+((f.closings||[]).map(c=>esc(E.gbp(c.amount)+' · '+(c.service||'')+' '+(c.reference||''))).join('<br>')||'—')+'</td></tr>').join('')+'</tbody></table></div>';details.open=openJobs.has(job.id);box.append(details);}
   const stamp=document.createElement('small');stamp.textContent='Submitted '+pkt(job.created_at)+' · Updated '+pkt(job.updated_at)+' PKT';box.append(stamp);
   const action=document.createElement('div');action.className='trm-actions';
   if(context.current.role==='Admin'){
    if(job.status==='awaiting_approval' && job.id!=='82c20c8a-e116-4cb6-b325-25e32c937771') approvalControls(action,job);
    if(['queued','approved'].includes(job.status)){const b=document.createElement('button');b.className='btn btn-light';b.textContent='Refresh status';b.onclick=()=>run(async()=>{await refreshJobs();await checkConnection()});action.append(b);}
    if(['queued','awaiting_approval','approved','needs_review','failed'].includes(job.status)){const b=document.createElement('button');b.className='btn btn-light';b.textContent='Cancel request';b.onclick=()=>run(async()=>{if(!confirm('Cancel this unposted invoice request?'))return;await rpc('spms_trm_cancel',{p_job_id:job.id});message('Request cancelled.','good');await refreshJobs()});action.append(b);}
   }
   if(job.status==='unknown'){const warn=document.createElement('p');warn.className='notice';warn.textContent='Do not submit again. Check actual TRM invoice records and update SPMS manually only after verification.';box.append(warn);}
   if(job.status==='created'){const warn=document.createElement('p');warn.className='notice';warn.textContent='Verify the invoice in TRM, then update the existing payment status to Trade Invoice.';box.append(warn);}
   box.append(action);root.append(box);
  }
 }catch(e){if(root.isConnected&&seq===jobSeq){jobs=[];refreshed=null;progress();root.textContent='Invoice queue unavailable. '+e.message;}}
}
function scheduleJobs(){clearInterval(refreshTimer);refreshTimer=setInterval(()=>{if(!$('trmJobs')){clearInterval(refreshTimer);return}if(!document.hidden){refreshJobs();checkConnection()}},30000)}
function render(rootEl,ctx){
 jobs=[];snapshot=refreshed=null;context=ctx;if(ctx.current.role!=='Admin'){rootEl.textContent='Only Admin users may request trade invoices.';return;}sessionOK();const paid=ctx.requests.filter(r=>r.status==='Paid');if(!paid.some(r=>r.id===selectedId))selectedId='';
 const carried=draft(ctx.current.id,true);
 rootEl.innerHTML=`<div class="page-head"><div><h1>Trade Invoices</h1><p>One-click creation · The scheduled worker checks each folder before creating the TRM invoice.</p></div><span class="trm-badge" id="trmConnectionStatus">Checking GitHub worker…</span></div>
 <div class="trm-notice" id="trmRequestMessage" hidden role="status"></div>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Invoice progress</h2><button type="button" class="btn btn-light btn-small" id="trmRefreshJobs">Refresh status & requests</button></div><p id="trmWorkerInfo" class="muted">Checking backend…</p><div id="trmProgress" aria-live="polite"></div></section><section class="trm-panel"><div class="trm-panel-head"><h2>Payment request</h2><button type="button" class="btn btn-light btn-small" id="trmCheckConnection">Check connection</button></div>
 <div class="field"><label>Paid payment request *</label><select id="trmPaymentSelect"><option value="">Select a paid payment request</option>${paid.map(r=>`<option value="${esc(r.id)}" ${r.id===selectedId?'selected':''}>${esc(r.paymentName)} · ${esc(r.company)} · ${esc(r.currency)} ${esc(r.amount)}</option>`).join('')}</select></div>
 <div id="trmRequestDetails" class="trm-details"></div>
 <div class="form-grid"><div class="field"><label>TRM supplier (exact name) *</label><input id="trmSupplier" placeholder="HIJAZ WAY TRANSPORT"></div><div class="field"><label>Invoice reference / payment heading *</label><input id="trmReference" placeholder="Hijaz Way Transport Pmt 12"></div>
 <div class="field"><label>Currency</label><input id="trmCurrency" readonly></div><div class="field"><label>Post date *</label><input type="date" id="trmPostDate" value="${dateLocal()}"></div>
 <div class="field"><label>TRM branch (optional)</label><input id="trmBranch" placeholder="Exact TRM branch"></div><label class="trm-check"><input type="checkbox" id="trmNormalize" checked> Treat TL123456 as folder 123456</label></div>
 </section>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Bank statement</h2></div><div class="form-grid"><div class="field"><label>Bank statement description *</label><textarea id="trmBankDescription" rows="3" placeholder="Paste bank payment description"></textarea></div><div class="field"><label>Actual GBP principal debit (£) *</label><input id="trmBankDebit" inputmode="decimal" placeholder="0.00"><small>Check the actual bank debit, not an estimated exchange rate.</small></div>
 <div class="field"><label>Separate charges statement description</label><textarea id="trmChargesDescription" rows="3"></textarea></div><div class="field"><label>Separate GBP charges (£)</label><input id="trmCharges" inputmode="decimal" value="0.00"><small>Enter zero if charges are already included in the debit.</small></div></div><div class="notice">GBP payments use the sheet total; foreign currency payments allocate the actual GBP bank debit plus separate charges. Verify the source amount and bank descriptions before requesting an invoice.</div></section>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Invoice details / folder lines</h2><span id="trmLineCount" class="trm-badge">0 rows</span></div><p class="muted">Import the Excel payment chunk with FOLDER or PROFILE # and TOTAL COST / TOTAL AMOUNT headers. You can also select rows from Daily Supplier Sheet.</p><div class="field"><label>Upload Excel or CSV</label><input id="trmFile" type="file" accept=".xlsx,.csv,.tsv,.txt"></div><div class="form-grid"><div class="field" id="trmSheetWrap" hidden><label>Worksheet</label><select id="trmSheet"></select></div><div class="field" id="trmBlockWrap" hidden><label>Payment chunk</label><select id="trmBlock"></select></div></div><div class="field"><label>Or paste Excel rows</label><textarea id="trmPaste" rows="6" placeholder="FOLDER&#9;TOTAL COST&#10;123456&#9;100.00"></textarea></div><div class="trm-actions"><button class="btn btn-light" id="trmImportPaste">Import pasted lines</button><button class="btn btn-light" id="trmClearLines">Clear lines</button><a href="daily-supplier-sheet.html" class="btn btn-light trm-link">Daily Supplier Sheet</a></div><div id="trmImportNote" class="muted trm-import-note"></div><div id="trmLines" class="table-wrap"><p class="empty">No folder lines imported.</p></div></section>
 <section class="trm-panel"><div class="trm-panel-head"><h2>Request trade invoice</h2></div><div id="trmPreview" class="trm-details"></div><div class="notice" id="liveInvoiceNotice"><strong>Live invoice creation</strong> · Request Trade Invoice authorizes creation in TRM after an exact match. There is no second confirmation. This does not pay the invoice.</div><p id="oneClickResult" role="status" style="overflow-wrap:anywhere"></p><div class="trm-actions"><button type="button" class="btn btn-light" id="trmValidate">Validate & preview</button><button type="button" class="btn btn-primary" aria-describedby="liveInvoiceNotice" id="trmSend">Request Trade Invoice</button><button type="button" class="btn btn-light" id="trmDownload">Download request file</button></div><p class="muted">Validation and preview are optional to run separately. The scheduled worker rechecks every closing before creating the invoice. Keep the original payment marked Paid until creation is verified. You can close this page after the request is saved.</p></section><section class="trm-panel"><div class="trm-panel-head"><h2>Trade invoice request history</h2></div><div id="trmJobs">Loading requests…</div></section>`;
 if(!paid.length)message('No Paid payment requests are available. Record the payment and change its status to Paid first.','warn');
 $('trmPaymentSelect').onchange=()=>{selectedId=val('trmPaymentSelect');prefill();clearPreview()};
 $('trmCheckConnection').onclick=checkConnection;
 $('trmRefreshJobs').onclick=()=>{checkConnection();refreshJobs()};
 $('trmImportPaste').onclick=()=>run(()=>importRows(E.parseDelimited($('trmPaste').value)));
 $('trmClearLines').onclick=()=>{imported=null;workbook=null;rawRows=null;blocks=[];sourceNote='';$('trmFile').value='';$('trmPaste').value='';$('trmSheetWrap').hidden=true;$('trmBlockWrap').hidden=true;renderLines()};
 $('trmFile').onchange=()=>run(async()=>{const file=$('trmFile').files[0];if(!file)return;imported=null;renderLines();workbook=null;$('trmSheetWrap').hidden=true;if(/\.xlsx$/i.test(file.name)){workbook=await XlsxReader.open(file);$('trmSheet').replaceChildren(...workbook.sheets.map((n,i)=>new Option(n,String(i))));$('trmSheetWrap').hidden=false;importRows(await workbook.readSheet(0))}else{if(file.size>20*1024*1024)throw Error('File too large');importRows(E.parseDelimited(await file.text()))}});
 $('trmSheet').onchange=()=>run(async()=>importRows(await workbook.readSheet(Number(val('trmSheet')))));
 $('trmBlock').onchange=()=>run(()=>importBlock(Number(val('trmBlock'))));
 $('trmValidate').onclick=()=>run(()=>{const p=payload();showPreview(p);message('Amount and folder totals validated. Check the invoice request details.','good')});
 const sentPayments=new Set();
 const send=$('trmSend'), notice=$('oneClickResult');
 function syncRequestButton(){
   const sent=sentPayments.has(selectedId);
   send.disabled=requestBusy||sent;
   send.textContent=sent?'Request sent · See history':'Request Trade Invoice';
 }
 $('trmPaymentSelect').addEventListener('change',()=>{notice.textContent='';syncRequestButton()});
 send.onclick=async()=>{
   if(requestBusy||sentPayments.has(selectedId))return;
   await run(async()=>{
     notice.textContent='';
     let request;
     try{
       request=payload();
       showPreview(request);
     }catch(e){notice.textContent=e.message;throw e}
     notice.textContent='Saving your live invoice request…';
     let result;
     try{
       result=await rpc('spms_trm_request_and_create',{p_request:request});
       if(!result?.id) throw Error('No job ID returned.');
     }catch(e){
       notice.textContent='Request unconfirmed. Check history before retrying. '+e.message;
       await refreshJobs();
       return;
     }
     sentPayments.add(request.paymentId);
     notice.textContent='Request saved for '+request.reference+' · '+result.id+'. The scheduled worker will verify and create the invoice. No further approval needed.';
     message(notice.textContent,'good');
     await Promise.all([refreshJobs(),checkConnection()]);
   });
   syncRequestButton();
 };
 $('trmDownload').onclick=()=>run(()=>{const p=payload();showPreview(p);download(p);message('Validated request file downloaded for your records. No job was queued.','good')});
 for(const id of ['trmSupplier','trmReference','trmPostDate','trmBranch','trmNormalize','trmBankDescription','trmBankDebit','trmChargesDescription','trmCharges'])$(id).addEventListener('input',()=>{clearPreview()});
 prefill();if(imported)renderLines();
 if(carried){run(()=>loadDaily(carried));}
 checkConnection();refreshJobs();scheduleJobs();
}
function prefill(){
 const r=selectedRequest();$('trmRequestDetails').innerHTML=r?`<div><small>Company</small><b>${esc(r.company)}</b></div><div><small>Vendor</small><b>${esc(r.vendor)}</b></div><div><small>Request amount</small><b>${esc(r.currency)} ${esc(r.amount)}</b></div><div><small>Recorded settled amount</small><b>${r.settled===''?'—':esc(r.currency)+' '+esc(r.settled)}</b></div><div><small>Status</small><b>Paid</b></div>`:'<span class="muted">Select the paid payment request to prefill its details.</span>';
 $('trmSupplier').value=r?.vendor||'';$('trmReference').value=r?.paymentName||'';$('trmCurrency').value=r?.currency||'';$('trmBankDescription').value=r?.statement||'';
 $('trmBankDebit').value=r?.currency==='GBP'?String(r.amount):'';$('trmCharges').value='0.00';$('trmChargesDescription').value='';
 if(imported?.reference)$('trmReference').value=imported.reference;
}
function clearPreview(){$('trmPreview').replaceChildren();$('trmPreview').textContent='Validate to preview the amount and folder targets.';}
function renderLines(){
 clearPreview();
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
function payload(){
 sessionOK();const r=selectedRequest();if(!r)throw Error('Select an existing Paid payment request.');if(!imported)throw Error('Import invoice folder lines first.');if(imported.currency&&imported.currency!==r.currency)throw Error('The Excel currency differs from the selected payment currency.');
 return P.validate({version:1,source:'SPMS',paymentId:r.id,company:r.company,vendor:r.vendor,reference:val('trmReference'),supplier:val('trmSupplier'),currency:r.currency,date:val('trmPostDate'),branch:val('trmBranch'),requestedAmount:E.money(String(r.amount)),bankDebit:E.money(val('trmBankDebit')),charges:E.money(val('trmCharges'),{blank:true}),bankDescription:val('trmBankDescription'),chargesDescription:val('trmChargesDescription'),stripTL:$('trmNormalize').checked,lines:imported.lines});
}
function showPreview(p){const plan=E.prepare(p.lines,p);$('trmPreview').innerHTML=`<div><small>Source payment</small><b>${esc(p.currency)} ${E.fmt(p.requestedAmount)}</b></div><div><small>Bank total</small><b>${E.gbp(plan.bankTotal)}</b></div><div><small>Trade invoice target</small><b>${E.gbp(plan.target)}</b></div><div><small>Folder groups</small><b>${plan.folders.length}</b></div><div><small>Reference</small><b>${esc(p.reference)}</b></div><div><small>Supplier</small><b>${esc(p.supplier)}</b></div>`}
function download(p){const blob=new Blob([JSON.stringify(p,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=p.reference.replace(/[^a-z0-9 -]/gi,'_').slice(0,70)+'-TRM-request.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function run(fn){if(requestBusy)return;requestBusy=true;const btns=['trmSend','trmDownload','trmValidate'].map($);btns.forEach(b=>{if(b)b.disabled=true});try{await fn()}catch(e){message(e.message||String(e),'error')}finally{requestBusy=false;btns.forEach(b=>{if(b)b.disabled=(b.id==="trmSend"&&b.textContent.startsWith("Request sent"))})}}
root.SPMSTrade={render,select:id=>{selectedId=id;imported=null;sourceNote=''},hasDraft:userId=>!!draft(userId),reset};
})(globalThis);
