/* Explicit webpage-to-companion draft handoff, restricted to the locally paired origin in background.js. */
(()=>{
'use strict';
if(globalThis.__TIA_SPMS_SITE_BRIDGE)return;globalThis.__TIA_SPMS_SITE_BRIDGE=true;
window.addEventListener('message',async event=>{
 if(event.source!==window||event.origin!==location.origin)return;
 const m=event.data;if(!m||m.channel!=='SPMS_TRM_REQUEST_V1'||!['ping','request'].includes(m.action)||typeof m.id!=='string'||m.id.length>100)return;
 try{
  const result=await chrome.runtime.sendMessage({kind:'TIA_SPMS_V1',action:m.action,payload:m.action==='request'?m.payload:undefined});
  window.postMessage({channel:'SPMS_TRM_RESPONSE_V1',id:m.id,...(result||{ok:false,error:'No response from the companion.'})},location.origin);
 }catch{window.postMessage({channel:'SPMS_TRM_RESPONSE_V1',id:m.id,ok:false,error:'The companion connection is unavailable. Reload the extension or use request-file download.'},location.origin)}
});
})();
