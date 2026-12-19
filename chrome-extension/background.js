importScripts('engine.js','spms-protocol.js');
const P=SPMSProtocol;
chrome.action.onClicked.addListener(async () => {
 const url=chrome.runtime.getURL('index.html');
 const existing=(await chrome.tabs.query({})).find(t=>t.url===url||t.url?.startsWith(url+'#'));
 if(existing){await chrome.tabs.update(existing.id,{active:true});await chrome.windows.update(existing.windowId,{focused:true});}
 else await chrome.tabs.create({url});
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 if(message?.kind!=='TIA_SPMS_V1'||sender.id!==chrome.runtime.id||!sender.tab||!sender.url)return;
 (async()=>{
  const actual=P.originInfo(sender.url);
  const saved=(await chrome.storage.local.get('spmsPair')).spmsPair;
  if(!actual||!saved||saved.origin!==actual.origin)throw Error('This SPMS site is not paired. Pair it from the companion dashboard.');
  if(message.action==='ping')return {ok:true,message:'SPMS connected to TRM companion.'};
  if(message.action!=='request')throw Error('Unsupported action.');
  const request=P.validate(message.payload);
  const token=crypto.randomUUID(),key='spms-request:'+token;
  // Memory-only pending draft. A request never creates or posts a TRM invoice.
  await chrome.storage.session.set({[key]:{request,receivedAt:Date.now()}});
  try{await chrome.tabs.create({url:chrome.runtime.getURL('index.html')+'?request='+encodeURIComponent(token)});}
  catch(e){await chrome.storage.session.remove(key);throw e;}
  return {ok:true,message:'Invoice draft sent to the TRM companion. Review it before posting.'};
 })().then(respond,e=>respond({ok:false,error:e.message}));return true;
});
