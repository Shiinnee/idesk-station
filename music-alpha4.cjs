const fs = require('fs');
const crypto = require('crypto');
const privateTracks = [];
const base = 'http://127.0.0.1:3000';
async function request(path, params) {
  const u = new URL(base + path);
  for (const [k,v] of Object.entries(params)) u.searchParams.set(k,String(v));
  u.searchParams.set('timestamp',String(Date.now()));
  const r = await fetch(u,{signal:AbortSignal.timeout(30000)});
  if (!r.ok) throw new Error('API HTTP '+r.status);
  return r.json();
}
async function probe(raw) {
  let r;
  try {
    const u = new URL(raw);
    u.protocol = 'https:';
    r = await fetch(u,{headers:{Range:'bytes=0-1023'},redirect:'manual',signal:AbortSignal.timeout(15000)});
    const type = r.headers.get('content-type') || '';
    const range = r.headers.get('content-range') || '';
    const reader = r.body && r.body.getReader();
    let bytes = 0;
    if (reader) {
      try { const chunk = await reader.read(); bytes = chunk.value ? chunk.value.length : 0; }
      finally { await reader.cancel().catch(()=>{}); }
    }
    return {host:u.hostname,status:r.status,contentType:type,contentRange:range,bytesRead:bytes,ok:r.status===206 && /^bytes 0-\d+\//i.test(range) && /^audio\//i.test(type) && bytes>0};
  } catch(e) {
    return {ok:false,error:e.name || 'Error',cause:e.cause && e.cause.code || null};
  }
}
async function main(){
  const pid=process.env.PLAYLIST_ID;
  const res=await request('/playlist/detail',{id:pid});
  const p=res.playlist;
  if (!p || !Array.isArray(p.tracks)) throw new Error('Playlist unavailable');
  const tracks=[];
  for(const t of p.tracks.slice(0,10)){
    const item={id:t.id,name:t.name,artist:(t.ar||[]).map(a=>a.name).join(' / '),duration:t.dt||0,url:null,available:false,diagnostic:null};
    try{
      const result=await request('/song/url/v1',{id:t.id,level:'standard'});
      const s=result.data && result.data[0];
      item.diagnostic={code:s?.code??null,fee:s?.fee??null,hasUrl:!!s?.url,protocol:s?.url?s.url.split(':')[0]:null,trial:!!s?.freeTrialInfo,type:s?.type??null,bitrate:s?.br??null};
      item.candidate=!!(s && s.code===200 && s.url && s.fee===0 && !s.freeTrialInfo && /^https?:\/\//i.test(s.url));
      if(item.candidate){item.httpsProbe=await probe(s.url);item.available=item.httpsProbe.ok; if(item.available){const u=new URL(s.url);u.protocol='https:';privateTracks.push({name:item.name,artist:item.artist,url:u.href});}}
    }catch(e){item.diagnostic={error:e.name||'Error'};}
    console.log('Audio diagnostic:',item.name,JSON.stringify(item.diagnostic),JSON.stringify(item.httpsProbe||null));
    tracks.push(item);
    await new Promise(resolve=>setTimeout(resolve,800));
  }
  const output={version:'1.2-alpha-3.1',updated:new Date().toISOString(),playlistId:pid,playlistName:p.name,total:p.trackCount,tested:tracks.length,candidates:tracks.filter(t=>t.candidate).length,playable:tracks.filter(t=>t.available).length,tracks};
  const pass = process.env.IDESK_TEST_PASSWORD;
  if (!pass || pass.length < 16) throw new Error('Missing or short test password');
  if (!privateTracks.length) throw new Error('No eligible audio');
  const salt=crypto.randomBytes(16), iv=crypto.randomBytes(12);
  const key=crypto.pbkdf2Sync(pass,salt,200000,32,'sha256');
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const enc=Buffer.concat([cipher.update(JSON.stringify({updated:output.updated,tracks:privateTracks}),'utf8'),cipher.final(),cipher.getAuthTag()]);
  const b64=x=>x.toString('base64');
  fs.writeFileSync(process.env.GITHUB_WORKSPACE+'/alpha4-encrypted.json',JSON.stringify({salt:b64(salt),iv:b64(iv),data:b64(enc)}));
  console.log('Tested:',output.tested);
  console.log('Free non-trial candidates:',output.candidates);
  console.log('HTTPS Range passed:',output.playable);
}
main().catch(e=>{console.error(e.name||'Error');process.exit(1);});
