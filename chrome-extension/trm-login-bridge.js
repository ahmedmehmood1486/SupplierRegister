/* Explicit user-triggered login fill. Runs only in the isolated extension world on the verified TRM login page. */
(()=>{
'use strict';
if(globalThis.__TIA_LOGIN_BRIDGE_V12||!globalThis.TRMConnection||TRMConnection.classify(location.href)!=='login')return;
globalThis.__TIA_LOGIN_BRIDGE_V12=true;
const visible=e=>!!e&&e.isConnected&&!e.disabled&&!e.readOnly&&e.getClientRects().length>0&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden';
function loginFields(){
 const passwords=[...document.querySelectorAll('input[type="password"]')].filter(visible);
 if(passwords.length!==1)throw Error('TRM login form is not recognized. Fill it manually.');
 const password=passwords[0],form=password.form||password.closest('form');
 if(!form)throw Error('TRM password field is not attached to a login form. Fill it manually.');
 const candidates=[...form.querySelectorAll('input')].filter(e=>visible(e)&&['text','email','tel'].includes(e.type));
 const recognized=candidates.filter(e=>{
  const names=[e.name,e.id,e.placeholder,e.autocomplete,e.getAttribute('aria-label'),...[...(e.labels||[])].map(l=>l.textContent)].join(' ');
  return /user.?name|email|login.?id|account.?name/i.test(names);
 });
 const username=recognized.length===1?recognized[0]:recognized.length===0&&candidates.length===1?candidates[0]:null;
 if(!username)throw Error('TRM username field is not uniquely recognized. Fill it manually.');
 // Never send a password to a form targeting an unrelated origin.
 const target=new URL(form.getAttribute('action')||location.href,location.href);
 if(target.origin!==location.origin||target.protocol!=='https:')throw Error('Login form destination does not match TRM. Fill it manually.');
 return {username,password};
}
function fill(input,value){const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 if(sender.id!==chrome.runtime.id||sender.url?.split('#')[0]?.split('?')[0]!==chrome.runtime.getURL('index.html')||message?.kind!=='TIA_LOGIN_V12')return;
 try{
  if(TRMConnection.classify(location.href)!=='login')throw Error('The page is no longer the TRM login page.');
  if(typeof message.username!=='string'||!message.username||message.username.length>512||typeof message.password!=='string'||!message.password||message.password.length>2048)throw Error('Invalid saved login.');
  const {username,password}=loginFields();
  fill(username,message.username);fill(password,message.password);
  respond({ok:true,message:'TRM login fields filled. Review the username and click Sign in yourself.'});
 }catch(e){respond({ok:false,error:e.message})}
});
})();
