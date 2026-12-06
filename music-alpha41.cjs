const fs = require('fs');
const testTracks = [];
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
      if(item.candidate){item.httpsProbe=await probe(s.url);item.available=item.httpsProbe.ok; if(item.available){const u=new URL(s.url);u.protocol='https:';testTracks.push({name:item.name,artist:item.artist,url:u.href});}}
    }catch(e){item.diagnostic={error:e.name||'Error'};}
    console.log('Audio diagnostic:',item.name,JSON.stringify(item.diagnostic),JSON.stringify(item.httpsProbe||null));
    tracks.push(item);
    await new Promise(resolve=>setTimeout(resolve,800));
  }
  const output={version:'1.2-alpha-4.1',updated:new Date().toISOString(),playlistId:pid,playlistName:p.name,total:p.trackCount,tested:tracks.length,candidates:tracks.filter(t=>t.candidate).length,playable:tracks.filter(t=>t.available).length,tracks};
  if (!testTracks.length) throw new Error('No eligible audio');
  fs.writeFileSync(process.env.GITHUB_WORKSPACE+'/alpha41-test.json',JSON.stringify({version:'1.2-alpha-4.1',updated:output.updated,tracks:testTracks},null,2));
  console.log('Tested:',output.tested);
  console.log('Free non-trial candidates:',output.candidates);
  console.log('HTTPS Range passed:',output.playable);
}
main().catch(e=>{console.error(e.name||'Error');process.exit(1);});
