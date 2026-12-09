'use strict';

// EXTRAVA CARE | EC-24-WEB-01
// Vercel Node.js function. Compatible with GAS EC-24-REVIEW-01.
// Never place ICUDEX_BRIDGE_SECRET in frontend or the public repository.
const MAX_REQUEST = 64 * 1024;
const MAX_RESPONSE = 4 * 1024 * 1024;
const TIMEOUT_MS = 23000; // browser deadline: 25000 ms
const ACTIONS = new Map([
  ['loginUser',2], ['logoutUser',1], ['getAppData',1], ['getCurrentUser',1],
  ['requestRegistrationOtp',3], ['requestInvitationOtp',1],
  ['completeRegistration',3], ['verifyRegistrationOtp',3],
  ['requestPasswordReset',1], ['requestPasswordResetOtp',1],
  ['resetPasswordWithOtp',3], ['confirmPasswordReset',3], ['changePassword',3],
  ['getUsers',1], ['createUser',2], ['setUserStatus',3], ['resetUserPassword',3],
  ['addMedicine',2], ['updateMedicine',3], ['verifyMedicine',4], ['getActivity',[1,2]],
  ['calculateFlowRate',3], ['calculateInfusion',3], ['getSystemStatus',0],
  ['getDischargeDoctors',1], ['createDischarge',2], ['listDischarges',1],
  ['getDischarge',2], ['transitionDischarge',5], ['getDischargeSummary',2]
]);
class BridgeError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const fail=(status,message)=>{throw new BridgeError(status,message);};
function send(res,status,data){return res.status(status).json(data);}
function getConfig(){
  const url=String(process.env.ICUDEX_GAS_URL||'').trim();
  const secret=String(process.env.ICUDEX_BRIDGE_SECRET||'').trim();
  if(!url||!secret)fail(503,'Konfigurasi server belum lengkap. Periksa Environment Variables Vercel.');
  let u;try{u=new URL(url);}catch(_){fail(503,'ICUDEX_GAS_URL tidak valid.');}
  if(u.protocol!=='https:'||u.hostname!=='script.google.com'||u.port||u.username||u.password||u.search||u.hash||!/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(u.pathname))fail(503,'Gunakan URL Web App Google Apps Script yang berakhir /exec.');
  return {url:u.href,secret};
}
function validateOrigin(req){
  const site=req.headers['sec-fetch-site'];
  if(site&&site!=='same-origin'&&site!=='none')fail(403,'Permintaan lintas situs tidak diizinkan.');
  const origin=req.headers.origin;
  if(origin){
    let u;try{u=new URL(origin);}catch(_){fail(403,'Origin tidak valid.');}
    if(!['http:','https:'].includes(u.protocol)||u.host.toLowerCase()!==String(req.headers.host||'').toLowerCase())fail(403,'Origin tidak diizinkan.');
  }
}
async function readRequest(req){
  const type=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
  if(type!=='application/json')fail(415,'Gunakan Content-Type application/json.');
  if(Number(req.headers['content-length'])>MAX_REQUEST)fail(413,'Permintaan terlalu besar.');
  let body=req.body;
  if(body===undefined){
    const chunks=[];let bytes=0;
    for await(const chunk of req){const b=Buffer.from(chunk);bytes+=b.length;if(bytes>MAX_REQUEST)fail(413,'Permintaan terlalu besar.');chunks.push(b);}
    body=Buffer.concat(chunks);
  }
  if(Buffer.isBuffer(body))body=body.toString('utf8');
  if(typeof body==='string'){
    if(Buffer.byteLength(body)>MAX_REQUEST)fail(413,'Permintaan terlalu besar.');
    try{body=JSON.parse(body);}catch(_){fail(400,'JSON permintaan tidak valid.');}
  }
  if(!body||typeof body!=='object'||Array.isArray(body))fail(400,'Format permintaan tidak valid.');
  if(Buffer.byteLength(JSON.stringify(body))>MAX_REQUEST)fail(413,'Permintaan terlalu besar.');
  if(typeof body.action!=='string'||!ACTIONS.has(body.action))fail(400,'Permintaan API tidak dikenal.');
  if(!Array.isArray(body.args)||body.args.length>12)fail(400,'Format parameter tidak valid.');
  const count=ACTIONS.get(body.action);
  if(Array.isArray(count)?!count.includes(body.args.length):count!==body.args.length)fail(400,'Jumlah parameter tidak sesuai.');
  return {action:body.action,args:body.args};
}
async function readResponse(response){
  if(Number(response.headers.get('content-length'))>MAX_RESPONSE)fail(502,'Respons backend terlalu besar.');
  const chunks=[];let bytes=0;
  if(response.body){
    for await(const chunk of response.body){const b=Buffer.from(chunk);bytes+=b.length;if(bytes>MAX_RESPONSE)fail(502,'Respons backend terlalu besar.');chunks.push(b);}
  }
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch(_){fail(502,'Backend tidak mengembalikan JSON. Periksa URL /exec, akses deployment dan versi GAS.');}
  if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.success!=='boolean')fail(502,'Format respons backend tidak sesuai.');
  if(data.success===true&&!Object.prototype.hasOwnProperty.call(data,'data'))fail(502,'Data respons backend tidak tersedia.');
  return data;
}
async function callBackend(config,body,signal){
  const payload=JSON.stringify({secret:config.secret,action:body.action,args:body.args});
  if(Buffer.byteLength(payload)>MAX_REQUEST)fail(413,'Permintaan terlalu besar.');
  const common={signal,redirect:'manual',cache:'no-store'};
  let response=await fetch(config.url,{...common,method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:payload});
  // Google ContentService delivers the result through a one-time URL.
  // Only follow the official result host, using GET WITHOUT credentials or POST body.
  for(let i=0;[301,302,303,307,308].includes(response.status);i++){
    const location=response.headers.get('location');
    if(i>=2||!location)fail(502,'Pengalihan backend tidak valid.');
    let target;try{target=new URL(location,config.url);}catch(_){fail(502,'Pengalihan backend tidak valid.');}
    if(target.protocol!=='https:'||target.hostname!=='script.googleusercontent.com'||target.port||target.username||target.password)fail(502,'Akses backend ditolak atau diarahkan ke halaman login Google. Periksa deployment.');
    if(response.status===307||response.status===308)fail(502,'Pengalihan backend memerlukan pengiriman ulang POST. Dibatalkan demi keamanan.');
    if(response.body)await response.body.cancel();
    response=await fetch(target.href,{...common,method:'GET',headers:{'Accept':'application/json'}});
  }
  if(!response.ok)fail(502,'Backend Google Apps Script gagal (HTTP '+response.status+').');
  return readResponse(response);
}
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','no-store, private, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Extrava-Build','EC-24-WEB-01');
  if(req.method!=='POST'){res.setHeader('Allow','POST');return send(res,405,{success:false,error:'Gunakan metode POST.'});}
  let timer,controller;
  try{
    validateOrigin(req);
    const body=await readRequest(req),config=getConfig();
    controller=new AbortController();timer=setTimeout(()=>controller.abort(),TIMEOUT_MS);
    const result=await callBackend(config,body,controller.signal);
    if(!result.success){
      let message=typeof result.error==='string'?result.error.slice(0,600):'Permintaan ditolak backend.';
      if(message.includes(config.secret))message='Permintaan ditolak backend.';
      if(message==='Akses API tidak diizinkan.')fail(502,'Kunci API backend tidak sesuai. Periksa Environment Variables Vercel.');
      return send(res,400,{success:false,error:message});
    }
    return send(res,200,{success:true,data:result.data});
  }catch(e){
    if(controller?.signal.aborted)return send(res,504,{success:false,error:'Backend melebihi batas waktu. Operasi mungkin masih berjalan; periksa hasil sebelum mengulang.'});
    if(e instanceof BridgeError)return send(res,e.status,{success:false,error:e.message});
    // Do not log request bodies, credentials, tokens, upstream URLs or secrets.
    return send(res,502,{success:false,error:'Koneksi ke backend gagal. Periksa deployment dan konfigurasi server.'});
  }finally{clearTimeout(timer);}
};
