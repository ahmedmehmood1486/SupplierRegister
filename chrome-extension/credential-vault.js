/* Encrypted credentials stored only as a local vault record; no credentials in source. */
(function(root){
'use strict';
const encoder=new TextEncoder(),decoder=new TextDecoder();
const VERSION=1,ITERATIONS=600000, STORAGE_KEY='tia-trm-vault-v1';
function encode(bytes){return btoa(String.fromCharCode(...bytes))}
function decode(value){return Uint8Array.from(atob(value),c=>c.charCodeAt(0))}
function validatePhrase(phrase){if(typeof phrase!=='string'||phrase.length<12||phrase.length>1024)throw Error('Use a vault passphrase of at least 12 characters.');}
function validateCredentials(credentials){if(!credentials||typeof credentials.username!=='string'||!credentials.username.trim()||credentials.username.length>512||typeof credentials.password!=='string'||!credentials.password||credentials.password.length>2048)throw Error('Enter a valid TRM username and password.');return {username:credentials.username.trim(),password:credentials.password};}
async function derive(phrase,salt){
 const material=await crypto.subtle.importKey('raw',encoder.encode(phrase),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function encrypt(credentials,phrase){
 validatePhrase(phrase);const clean=validateCredentials(credentials);
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),key=await derive(phrase,salt);
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('TIA-TRM-VAULT|1')},key,encoder.encode(JSON.stringify(clean)));
 return {version:VERSION,salt:encode(salt),iv:encode(iv),ciphertext:encode(new Uint8Array(ciphertext))};
}
async function decrypt(record,phrase){
 validatePhrase(phrase);
 try{
  if(record?.version!==VERSION||typeof record.salt!=='string'||typeof record.iv!=='string'||typeof record.ciphertext!=='string'||record.ciphertext.length>15000)throw Error('Invalid vault');
  const salt=decode(record.salt),iv=decode(record.iv),ciphertext=decode(record.ciphertext);
  if(salt.length!==16||iv.length!==12||ciphertext.length<17)throw Error('Invalid vault');
  const key=await derive(phrase,salt);
  const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode('TIA-TRM-VAULT|1')},key,ciphertext);
  return validateCredentials(JSON.parse(decoder.decode(plaintext)));
 }catch{throw Error('Cannot unlock saved credentials. Check the vault passphrase or reset the vault.')}
}
function read(storage){const record=storage.getItem(STORAGE_KEY);if(record===null)return null;try{return JSON.parse(record)}catch{throw Error('The stored credential vault is damaged. Reset it to save again.');}}
function write(storage,record){storage.setItem(STORAGE_KEY,JSON.stringify(record))}
function remove(storage){storage.removeItem(STORAGE_KEY)}
const api={encrypt,decrypt,read,write,remove,validatePhrase,STORAGE_KEY};
if(typeof module!=='undefined'&&module.exports)module.exports=api;root.TRMCredentialVault=api;
})(typeof globalThis!=='undefined'?globalThis:this);
