/* Pair the authenticated SPMS site's exact origin, import validated draft requests. */
(()=>{
'use strict';
const P=SPMSProtocol;
const $=id=>document.getElementById(id);
const available=typeof chrome!=='undefined'&&!!chrome.runtime?.id&&location.protocol==='chrome-extension:';
let choices=[];
const clear=()=>{$('spmsPairBadge').textContent='Not paired';$('spmsPairBadge').className='pill';$('spmsPairStatus').textContent='No SPMS website paired. Open SPMS in this Chrome profile, refresh and pair its tab.'};
async function refresh(){
 if(!available){clear();$('spmsPairStatus').textContent='Pairing needs the installed Chrome companion. Request-file import remains available offline.';$('pairSpms').disabled=true;$('unpairSpms').disabled=true;return}
 const paired=(await chrome.storage.local.get('spmsPair')).spmsPair;
 choices=(await chrome.tabs.query({})).map(t=>({tab:t,info:P.originInfo(t.url)})).filter(x=>x.info);
 const prev=$('spmsSiteTab').value;const select=$('spmsSiteTab');
 select.replaceChildren(new Option(choices.length?'Choose your SPMS website':'Open your SPMS website first',''));
 for(const x of choices)select.append(new Option((x.tab.title||'Website')+' — '+x.info.origin,String(x.tab.id)));
 if(choices.some(x=>String(x.tab.id)===prev))select.value=prev;else if(paired){const found=choices.find(x=>x.info.origin===paired.origin);if(found)select.value=String(found.tab.id);}
 if(paired){$('spmsPairBadge').textContent='SPMS paired';$('spmsPairBadge').className='pill good';$('spmsPairStatus').textContent='Paired website: '+paired.origin+'. Reload SPMS if its connection is not yet detected.';}else clear();
 $('unpairSpms').disabled=!paired;
}
async function pair(){
 if(!available)throw Error('Use the installed Chrome extension.');
 const x=choices.find(a=>String(a.tab.id)===$('spmsSiteTab').value);if(!x)throw Error('Choose the Supplier Payments website tab.');
 // Request the optional exact host permission immediately from this direct click.
 const allowed=await chrome.permissions.request({origins:[x.info.pattern]});if(!allowed)throw Error('Permission not granted. Use request-file download instead.');
 const actual=await chrome.tabs.get(x.tab.id);if(P.originInfo(actual.url)?.origin!==x.info.origin)throw Error('Website changed. Refresh and select the SPMS tab again.');
 const old=(await chrome.storage.local.get('spmsPair')).spmsPair;
 await chrome.scripting.unregisterContentScripts({ids:['spms-site-bridge']}).catch(()=>{});
 await chrome.storage.local.remove('spmsPair');
 try{
  await chrome.scripting.registerContentScripts([{id:'spms-site-bridge',matches:[x.info.pattern],js:['spms-site-bridge.js'],runAt:'document_idle',persistAcrossSessions:true}]);
  await chrome.storage.local.set({spmsPair:x.info});
  await chrome.scripting.executeScript({target:{tabId:x.tab.id},files:['spms-site-bridge.js']});
 }catch(e){await chrome.storage.local.remove('spmsPair');await chrome.scripting.unregisterContentScripts({ids:['spms-site-bridge']}).catch(()=>{});throw Error('Pairing failed: '+e.message);}
 if(old&&old.pattern!==x.info.pattern)await chrome.permissions.remove({origins:[old.pattern]}).catch(()=>{});
 await refresh();notice('SPMS paired. Return to the website, open Trade Invoices and send a request.','success');
}
async function unpair(){
 if(!available)return;const old=(await chrome.storage.local.get('spmsPair')).spmsPair;
 await chrome.storage.local.remove('spmsPair');await chrome.scripting.unregisterContentScripts({ids:['spms-site-bridge']}).catch(()=>{});if(old)await chrome.permissions.remove({origins:[old.pattern]}).catch(()=>{});await refresh();notice('SPMS connection removed.','success');
}
function importRequest(raw){
 const r=P.validate(raw);
 // The dashboard owns all invoice actions; receiving a request never triggers TRM.
 state.imported={lines:r.lines,reference:r.reference,currency:r.currency,warnings:r.lines.filter(l=>l.remarks&&!/^closed$/i.test(l.remarks)).map(l=>'Row '+l.row+': remarks are '+l.remarks)};
 state.demo=false;state.rawRows=null;state.workbook=null;$('file').value='';$('paymentPaste').value='';$('closingPaste').value='';$('filename').textContent='SPMS request imported';$('sheetWrap').hidden=true;$('blockWrap').hidden=true;
 $('confirmDuplicates').checked=false;$('confirmRemarks').checked=false;
 $('reference').value=r.reference;$('supplier').value=r.supplier;$('date').value=r.date;$('currency').value=r.currency;$('branch').value=r.branch;$('stripTL').checked=r.stripTL;
 $('bankDescription').value=r.bankDescription;$('bankDebit').value=InvoiceEngine.fmt(r.bankDebit);$('charges').value=InvoiceEngine.fmt(r.charges);$('chargesDescription').value=r.chargesDescription;
 $('incomingRequest').hidden=false;$('incomingRequestInfo').textContent=r.company+' · '+r.vendor+' · '+r.reference+' · '+r.currency+' '+InvoiceEngine.fmt(r.requestedAmount)+' · Payment ID '+r.paymentId;
 state.spmsRequest=r;invalidate();notice('SPMS request imported. Review the payment, then click Calculate GBP targets.','success');
 window.location.hash='payment';
}
async function pending(){
 if(!available)return;
 const token=new URL(location.href).searchParams.get('request');if(!token)return;
 if(!/^[0-9a-f-]{36}$/i.test(token))throw Error('Invalid SPMS request token.');
 const key='spms-request:'+token,entry=(await chrome.storage.session.get(key))[key];
 if(!entry||Date.now()-entry.receivedAt>30*60*1000){await chrome.storage.session.remove(key);throw Error('This SPMS request expired. Send it again from the website.')}
 importRequest(entry.request);await chrome.storage.session.remove(key);
 history.replaceState(null,'',chrome.runtime.getURL('index.html')+'#payment');
}
function bindLocal(id,fn){$(id).addEventListener('click',async()=>{const b=$(id);if(b.disabled)return;b.disabled=true;try{await fn()}catch(e){showErr(e)}finally{b.disabled=false;if(id==='unpairSpms')refresh().catch(showErr)}})}
bindLocal('refreshSpmsSites',refresh);bindLocal('pairSpms',pair);bindLocal('unpairSpms',unpair);
$('spmsRequestFile').addEventListener('change',async()=>{try{const f=$('spmsRequestFile').files[0];if(!f)return;if(f.size>2*1024*1024)throw Error('Request file too large.');importRequest(JSON.parse(await f.text()))}catch(e){showErr(e)}finally{$('spmsRequestFile').value=''}});
refresh().catch(showErr);pending().catch(showErr);
})();
