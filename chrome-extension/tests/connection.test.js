const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const C=require('../trm-connection.js');
test('canonical purchase-order URL and query strings',()=>{
 assert.equal(C.classify('https://travelresourcemanager.com/purchase-order?supplier_id=382&branch='),'purchase');
 assert.equal(C.classify('https://www.travelresourcemanager.com/purchase-order/'),'purchase');
});
test('login and other TRM routes are identifiable',()=>{
 assert.equal(C.classify('https://travelresourcemanager.com/login'),'login');
 assert.equal(C.classify('https://travelresourcemanager.com/dashboard'),'trm');
});
test('reject other hosts and deceptive URLs',()=>{
 for(const url of ['https://travelresourcemanager.com.example.com/purchase-order','https://evil.example/purchase-order','http://travelresourcemanager.com/purchase-order','file:///purchase-order','https://user:pass@travelresourcemanager.com/purchase-order','https://travelresourcemanager.com:1234/purchase-order','chrome-extension://other/index.html'])assert.equal(C.classify(url),'other');
});
test('enumeration can detect login and pending purchase URLs',()=>{
 const tabs=C.findTabs([{id:1,url:'https://travelresourcemanager.com/login'},{id:2,pendingUrl:'https://www.travelresourcemanager.com/purchase-order'},{id:3,url:'https://example.com'}]);
 assert.deepEqual(tabs.map(t=>[t.id,t.kind]),[[1,'login'],[2,'purchase']]);
});
test('bridge ping is read-only and listener guarded from repeated injection',async()=>{
 let listeners=[];
 const sandbox={URL,location:{href:C.PURCHASE_URL},document:{readyState:'complete'},chrome:{runtime:{id:'test',onMessage:{addListener:f=>listeners.push(f)}}},setTimeout};
 vm.createContext(sandbox);
 for(const name of ['engine.js','trm-connection.js','trm-bridge.js','trm-bridge.js'])vm.runInContext(fs.readFileSync(require.resolve('../'+name),'utf8'),sandbox);
 assert.equal(listeners.length,1);
 const result=await new Promise(resolve=>listeners[0]({kind:'TIA',action:'ping'},{id:'test'},resolve));
 assert.equal(result.ok,true);assert.equal(result.data.version,'1.1.0');assert.equal(result.data.page,'purchase');
});
