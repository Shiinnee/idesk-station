const fs = require('fs');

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
const path = require('path');
const root = process.env.GITHUB_WORKSPACE || __dirname;
const config = JSON.parse(fs.readFileSync(path.join(root,'music-alpha42-config.json'),'utf8'));
const approved = new Set(config.approvedNeteaseIds.map(String));
const controls = [{"name": "本地 MP3 对照（现有 ambient.mp3）", "artist": "iDesk 原有测试音源", "url": "ambient.mp3", "kind": "control"}, {"name": "肖邦 E 小调圆舞曲 B.56", "artist": "Musopen / CC0", "url": "https://upload.wikimedia.org/wikipedia/commons/b/b5/WaltzB.56InEMinor.mp3", "kind": "control"}];
async function main(){
 const output={version:'1.2-alpha-4.2',updated:new Date().toISOString(),tracks:controls.slice(),candidates:[],warning:null};
 try {
  const p=(await request('/playlist/detail',{id:process.env.PLAYLIST_ID})).playlist;
  if(!p || !Array.isArray(p.tracks)) throw Error('Playlist unavailable');
  output.playlistName=p.name;
  for(const t of p.tracks.slice(0,10)){
   try {
    const s=(await request('/song/url/v1',{id:t.id,level:'standard'})).data?.[0];
    if(s && s.code===200 && s.url && s.fee===0 && !s.freeTrialInfo && /^https?:\/\//i.test(s.url)){
     const test=await probe(s.url);
     const meta={id:t.id,name:t.name,artist:(t.ar||[]).map(a=>a.name).join(' / '),httpsPassed:test.ok,officialUrl:'https://music.163.com/song?id='+t.id};
     output.candidates.push(meta);
     if(test.ok && approved.has(String(t.id))){const u=new URL(s.url);u.protocol='https:';output.tracks.push({name:meta.name,artist:meta.artist,url:u.href,kind:'netease'});}
     console.log('Candidate',t.id,test.ok,'approved',approved.has(String(t.id)));
    }
   }catch(e){console.log('Track lookup failed',t.id,e.name);}
   await new Promise(r=>setTimeout(r,800));
  }
 }catch(e){output.warning='网易云采集失败；保留对照音源';console.log(e.name);}
 // Existing Pages workflow copies *.html. This is JSON text, not an executable page.
 fs.writeFileSync(path.join(root,'music-alpha42-data.html'),JSON.stringify(output).replace(/</g,'\\u003c'));
 console.log('Candidates:',output.candidates.length,'Authorized NetEase:',output.tracks.filter(t=>t.kind==='netease').length);
}
main().catch(e=>{console.error(e.name);process.exit(1)});
