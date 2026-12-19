(()=>{
'use strict';
const V=TRMCredentialVault;
const $=id=>document.getElementById(id);
const enabled=typeof chrome!=='undefined'&&!!chrome.runtime?.id&&location.protocol==='chrome-extension:'&&!!crypto.subtle;
let busy=false;
function clearPasswords(){for(const id of ['trmPassword','vaultPhrase','vaultConfirm','newVaultPhrase','newVaultConfirm'])$(id).value=''}
function refresh(){
 let record=null,damaged=false;
 if(enabled){try{record=V.read(localStorage)}catch{damaged=true}}
 const stored=!!record||damaged;$('vaultBadge').textContent=damaged?'Vault needs reset':stored?'Saved locally':'Not saved';$('vaultBadge').className='pill '+(stored&&!damaged?'good':'');
 $('confirmVaultWrap').hidden=stored;$('changePhraseWrap').hidden=!stored||damaged;
 $('saveCredentials').disabled=!enabled||busy||damaged;$('editCredentials').disabled=!enabled||busy||!stored||damaged;$('fillLogin').disabled=!enabled||busy||!stored||damaged;$('deleteCredentials').disabled=!enabled||busy||!stored;
 if(!enabled)$('vaultStatus').textContent='Install the Chrome companion to use encrypted local credentials.';
 else if(damaged)$('vaultStatus').textContent='The vault cannot be read. Delete the saved credentials and create a new vault.';
 else if(stored){$('vaultStatus').textContent='Credentials are encrypted and stored locally in this Chrome profile. Enter your vault passphrase to edit or fill the TRM login form.';$('trmPassword').placeholder='Leave blank to retain the current password';}
 else {$('vaultStatus').textContent='Enter your TRM username and password once, then create a separate vault passphrase. No plaintext password is stored.';$('trmPassword').placeholder='Enter TRM password';}
}
async function save(){
 const record=V.read(localStorage),phrase=$('vaultPhrase').value;
 let current=record?await V.decrypt(record,phrase):null;
 if(!record&&phrase!==$('vaultConfirm').value)throw Error('Vault passphrase confirmation does not match.');
 const newPhrase=$('newVaultPhrase').value;
 if(newPhrase&&newPhrase!==$('newVaultConfirm').value)throw Error('New passphrase confirmation does not match.');
 const username=$('trmUsername').value.trim()||current?.username||'',password=$('trmPassword').value||current?.password||'';
 const encrypted=await V.encrypt({username,password},newPhrase||phrase);V.write(localStorage,encrypted);$('trmUsername').value='';clearPasswords();notice('TRM credentials saved in the encrypted local vault.','success');
}
async function edit(){const record=V.read(localStorage);if(!record)throw Error('Save credentials first.');const credentials=await V.decrypt(record,$('vaultPhrase').value);$('trmUsername').value=credentials.username;$('trmPassword').value='';notice('Username unlocked. Enter a new username or password and click Save encrypted credentials. A blank password preserves your existing password.','success')}
async function fill(){
 const record=V.read(localStorage);if(!record)throw Error('Save credentials first.');
 const tabs=(await chrome.tabs.query({})).filter(t=>TRMConnection.classify(t.url)==='login');
 if(tabs.length!==1)throw Error(tabs.length?'More than one TRM login page is open. Close the extra login tabs, then try again.':'Open the TRM login page in this Chrome profile using Connect to TRM, then fill login.');
 const tab=tabs[0],credentials=await V.decrypt(record,$('vaultPhrase').value);
 try{
  const latest=await chrome.tabs.get(tab.id);if(TRMConnection.classify(latest.url)!=='login')throw Error('TRM login page changed. Connect again.');
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['trm-connection.js','trm-login-bridge.js']});
  const result=await chrome.tabs.sendMessage(tab.id,{kind:'TIA_LOGIN_V12',username:credentials.username,password:credentials.password});
  if(!result?.ok)throw Error(result?.error||'TRM login form was not recognized.');
  notice(result.message,'success');await chrome.tabs.update(tab.id,{active:true});await chrome.windows.update(tab.windowId,{focused:true});
 }finally{clearPasswords();$('trmUsername').value=''}
}
function remove(){if(confirm('Delete the encrypted TRM credentials from this Chrome profile? You can save a new login later.')){V.remove(localStorage);$('trmUsername').value='';clearPasswords();notice('Saved TRM credentials removed.','success')}}
for(const [id,fn] of Object.entries({saveCredentials:save,editCredentials:edit,fillLogin:fill,deleteCredentials:remove}))$(id).onclick=async()=>{if(busy||!enabled)return;busy=true;refresh();try{await fn()}catch(e){showErr(e)}finally{busy=false;refresh()}};
refresh();
})();
