// MONK DTC TRACK — Cloudflare Worker v2 (Ultra Premium overhaul)
// Live data: public GTFS-Realtime JSON feed (third-party, Delhi open transit data)
// Static routes/stops/routeStops in KV binding STATIC (key "static")
// Route geometry = stop-sequence polyline from open GTFS static data (no shapes.txt
// in source dataset) — frontend labels this honestly.
const FEED = 'https://maps.reclaim.city/delhi/rt/vehicle_positions.json';
const STATUS = 'https://maps.reclaim.city/delhi/rt/status.json';
let feedCache = { t: 0, buses: [], generated: 0 };
let staticCache = null;
let idxCache = null;
function getIdx(st){ if(idxCache) return idxCache;
 const stopRoutes=new Map(), routePos=new Map();
 for(const [rid,ids] of Object.entries(st.routeStops)){
  const pos=new Map();
  ids.forEach((id,i)=>{ id=String(id); if(!pos.has(id)) pos.set(id,i);
   if(!stopRoutes.has(id)) stopRoutes.set(id,[]);
   stopRoutes.get(id).push({rid,pos:i}); });
  routePos.set(rid,pos); }
 // Walking-transfer neighbours: stops within ~450 m (grid indexed).
 const nearStops=new Map(), grid=new Map(), CELL=0.005;
 for(const [id,v] of Object.entries(st.stops)){
  const k=Math.floor(v[1]/CELL)+','+Math.floor(v[2]/CELL);
  if(!grid.has(k))grid.set(k,[]); grid.get(k).push(String(id)); }
 for(const [id,v] of Object.entries(st.stops)){
  const cx=Math.floor(v[1]/CELL), cy=Math.floor(v[2]/CELL), out=[];
  for(let x=cx-1;x<=cx+1;x++)for(let y=cy-1;y<=cy+1;y++)
   for(const oid of (grid.get(x+','+y)||[])){
    if(oid===String(id))continue; const o=st.stops[oid];
    const d=distKm(v[1],v[2],o[1],o[2]);
    if(d<=0.45)out.push({id:oid,dist:d}); }
  out.sort((a,b)=>a.dist-b.dist); nearStops.set(String(id),out.slice(0,24)); }
 idxCache={stopRoutes,routePos,nearStops}; return idxCache; }
const chunkCache = {};
async function getChunked(env, key) {
  if (chunkCache[key]) return chunkCache[key];
  const parts = Number(await env.STATIC.get(key + '-parts'));
  if (!parts) return null;
  const chunks = [];
  for (let i = 0; i < parts; i++)
    chunks.push(new Uint8Array(await env.STATIC.get(key + '-' + i, { type: 'arrayBuffer' })));
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  let off = 0; for (const c of chunks) { out.set(c, off); off += c.length; }
  chunkCache[key] = out; return out;
}

async function getStatic(env) {
  if (staticCache) return staticCache;
  const parts = Number(await env.STATIC.get('static-parts'));
  const chunks = [];
  for (let i = 0; i < parts; i++) chunks.push(new Uint8Array(await env.STATIC.get('static-' + i, { type: 'arrayBuffer' })));
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const gz = new Uint8Array(total); let off = 0;
  for (const c of chunks) { gz.set(c, off); off += c.length; }
  const ds = new DecompressionStream('gzip');
  const text = await new Response(new Blob([gz]).stream().pipeThrough(ds)).text();
  staticCache = JSON.parse(text);
  return staticCache;
}
let feedRefreshing=false;
async function getFeed(env, ctx) {
  const now = Date.now();
  if (now - feedCache.t < 15000 && feedCache.buses.length) return feedCache;
  if (feedCache.buses.length && now - feedCache.t < 90000 && ctx) {
    // stale-while-revalidate: answer instantly, refresh behind the scenes
    if (!feedRefreshing) { feedRefreshing=true;
      ctx.waitUntil(refreshFeed(env).catch(()=>{}).finally(()=>feedRefreshing=false)); }
    return feedCache;
  }
  return refreshFeed(env);
}
async function refreshFeed(env) {
  const now = Date.now();
  const [fr, st] = await Promise.all([
    fetch(FEED, { headers: { 'User-Agent': 'MonkDTCTrack/2.0' }, cf: { cacheTtl: 15 } }),
    getStatic(env),
  ]);
  if (!fr.ok) throw new Error('feed ' + fr.status);
  const data = await fr.json();
  const buses = [];
  for (const e of data.entity || []) {
    const v = e.vehicle; if (!v || !v.position) continue;
    const routeId = v.trip && v.trip.routeId;
    const r = routeId ? st.routes[routeId] : null;
    const stop = v.stopId ? st.stops[v.stopId] : null;
    buses.push({
      plate: (v.vehicle && v.vehicle.id) || e.id,
      routeId: routeId || null,
      route: r ? r[0] : null,
      desc: r ? r[1] : null,
      lat: v.position.latitude, lng: v.position.longitude,
      bearing: v.position.bearing != null ? v.position.bearing : null,
      speed: v.position.speed != null ? v.position.speed : null,
      nextStop: stop ? stop[0] : null,
      nextStopId: v.stopId || null,
      stopSeq: v.currentStopSequence != null ? v.currentStopSequence : null,
      status: v.currentStatus || null,
      ts: Number(v.timestamp || data.header.timestamp || 0),
    });
  }
  const byPlate = new Map();
  for (const b of buses) { const old = byPlate.get(b.plate); if (!old || b.ts > old.ts) byPlate.set(b.plate, b); }
  feedCache = { t: now, buses: [...byPlate.values()], generated: Number(data.header.timestamp || 0) };
  return feedCache;
}
function distKm(a, b, c, d) {
  const R = 6371, x = (c - a) * Math.PI / 180, y = (d - b) * Math.PI / 180;
  const h = Math.sin(x / 2) ** 2 + Math.cos(a * Math.PI / 180) * Math.cos(c * Math.PI / 180) * Math.sin(y / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const etaCacheW=new Map();
function istClock(ts){const d=new Date(ts+5.5*3600e3);let hh=d.getUTCHours();
 const mm=String(d.getUTCMinutes()).padStart(2,'0');const ap=hh>=12?'PM':'AM';
 hh=hh%12||12;return hh+':'+mm+' '+ap;}
async function etaFor(env,lat,lng,slat,slng){
 if(!env.ETA_KEY) return null;
 const key=[lat,lng,slat,slng].map(x=>Number(x).toFixed(3)).join(',');
 const c=etaCacheW.get(key);
 if(c&&Date.now()-c.t<60000) return c.v;
 let v=null;
 try{
  const ist=new Date(Date.now()+5.5*3600e3);
  const time=ist.toISOString().slice(11,19);
  const u='https://dts-backend.transportstack.in/api/serviceset/journey-planner/multi_modal'
   +'?src='+encodeURIComponent('['+lat+','+lng+']')
   +'&src_type=place&dst='+encodeURIComponent('['+slat+','+slng+']')
   +'&dst_type=place&mode=bus&time='+time;
  const r=await Promise.race([
   fetch(u,{headers:{'x-api-key':env.ETA_KEY}}),
   new Promise((_,rej)=>setTimeout(()=>rej(new Error('eta-timeout')),3500))]);
  if(r.ok){
   const d=await r.json().catch(()=>null);
   try{
    const legs=d.data[0].directions.routes;
    const raw=legs.reduce((a,l)=>a+(Number(l.trip_time)||0),0);
    if(legs.length&&raw>=0){
     const mins=Math.max(1,Math.round(raw));
     const clock=istClock(Date.now()+mins*60000);
     v={etaMinutes:mins,arrivalClock:clock,etaText:'~'+mins+' min \u00b7 '+clock};
    }
   }catch(e){}
  }
 }catch(e){}
 if(etaCacheW.size>600) etaCacheW.clear();
 etaCacheW.set(key,{t:Date.now(),v});
 return v;
}
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=10' } });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname;
    try {
      if (p === '/' || p === '/index.html') {
        const html = await getChunked(env, 'index') || await env.STATIC.get('index');
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache, must-revalidate',
          'Permissions-Policy': 'geolocation=(self)' } });
      }
      const bg = { '/bg-uhd.webp': 'bg-uhd', '/bg-1440.webp': 'bg-1440',
        '/bg-1080.webp': 'bg-1080', '/bg-720.webp': 'bg-720',
        '/chain-bg.webp': 'chain-bg', '/support-qr.webp': 'support-qr' }[p];
      if (bg) {
        const img = await getChunked(env, bg);
        if (!img) return new Response('Not found', { status: 404 });
        return new Response(img, { headers: { 'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=31536000, immutable' } });
      }
      if (p === '/monk.webp') {
        const img = await env.STATIC.get('monk', { type: 'arrayBuffer' });
        return new Response(img, { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400' } });
      }
      if (p === '/api/ip-location') {
        // Approximate network location (Cloudflare edge geo), last-resort
        // fallback only; client labels it approximate. No key, no storage.
        const cf = req.cf || {};
        const lat = parseFloat(cf.latitude), lng = parseFloat(cf.longitude);
        return new Response(JSON.stringify(
          isFinite(lat) && isFinite(lng) ? { lat, lng, city: cf.city || null, approx: true } : { approx: true }),
          { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }
      if (p === '/api/status') {
        const r = await fetch(STATUS, { headers: { 'User-Agent': 'MonkDTCTrack/2.0' }, cf: { cacheTtl: 15 } });
        const s = await r.json();
        return json({ vehicles: s.vehicles, generated: s.generated, ok: s.ok });
      }
      if (p === '/api/static') {
        const st = await getStatic(env);
        return new Response(JSON.stringify({ routes: st.routes, stops: st.stops }),
          { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
      }
      if (p === '/api/all-buses') {
        const { buses, generated } = await getFeed(env, ctx);
        // Compact rows for the Explore map: [plate, route, routeId, lat, lng, bearing, ts]
        return json({ generated, buses: buses
          .filter(b => isFinite(b.lat) && isFinite(b.lng))
          .map(b => [b.plate, b.route, b.routeId, b.lat, b.lng, b.bearing, b.ts]) });
      }
      if (p === '/api/search') {
        const q = (url.searchParams.get('q') || '').trim().toUpperCase().replace(/[\s-]/g, '');
        const { buses, generated } = await getFeed(env, ctx);
        if (!q) return json({ buses: [], groups: [], generated });
        const plateSearch = q.startsWith('DL') || (q.length >= 7 && /[A-Z]/.test(q) && /\d/.test(q));
        let hits;
        if (plateSearch) {
          hits = buses.filter(b => b.plate.toUpperCase().replace(/[\s-]/g, '').includes(q));
        } else {
          // Exact route + direction only. A base query (413) returns its two
          // direction services (413UP / 413DOWN) as separate groups, never
          // prefix-matched unrelated routes (4130, 41, 764B for 764, ...).
          const wanted = new Set([q, q + 'UP', q + 'DOWN']);
          hits = buses.filter(b => b.route && wanted.has(b.route.toUpperCase()));
        }
        // Dedupe by plate (newest fix wins), verified-fresh GPS first.
        const byPlate = new Map();
        for (const b of hits) { const o = byPlate.get(b.plate); if (!o || b.ts > o.ts) byPlate.set(b.plate, b); }
        hits = [...byPlate.values()];
        const fresh = b => (generated - b.ts) <= 45 ? 0 : 1;
        hits.sort((a, b) => fresh(a) - fresh(b) || b.ts - a.ts ||
          String(a.route).localeCompare(String(b.route)));
        const groups = [];
        for (const b of hits) {
          let g = groups.find(x => x.route === b.route);
          if (!g) { g = { route: b.route, desc: b.desc, count: 0 }; groups.push(g); }
          g.count++;
        }
        groups.sort((a, b) => String(a.route).localeCompare(String(b.route)));
        // Keep direction groups contiguous (never interleaved UP/DOWN).
        hits.sort((a, b) => String(a.route).localeCompare(String(b.route)) ||
          fresh(a) - fresh(b) || b.ts - a.ts);
        return json({ buses: hits.slice(0, 80), groups, generated });
      }
      if (p === '/api/bus') {
        const plate = (url.searchParams.get('plate') || '').trim().toUpperCase();
        const { buses, generated } = await getFeed(env, ctx);
        const bus = buses.find(b => b.plate.toUpperCase() === plate) || null;
        return json({ bus, generated });
      }

      if (p === '/api/eta') {
        // Official Transport Stack ETA, key server-side only (env secret).
        const plate = (url.searchParams.get('plate') || '').trim().toUpperCase();
        const wantStop = String(url.searchParams.get('stopId') || '');
        if (!env.ETA_KEY) return json({ etaText: 'Not available' });
        const { buses } = await getFeed(env, ctx);
        const bus = buses.find(b => b.plate.toUpperCase() === plate);
        if (!bus) return json({ etaText: 'Not available' });
        const targetId = wantStop || bus.nextStopId;
        if (!targetId) return json({ etaText: 'Not available' });
        const st = await getStatic(env);
        const stop = st.stops[targetId];
        if (!stop) return json({ etaText: 'Not available' });
        const eta = await etaFor(env, bus.lat, bus.lng, stop[1], stop[2]);
        if (!eta) return json({ etaText: 'Not available', nextStop: stop[0] });
        return json({ ...eta, nextStop: stop[0], source: 'Transport Stack' });
      }
      if (p === '/api/nearby') {
        const lat = parseFloat(url.searchParams.get('lat')), lng = parseFloat(url.searchParams.get('lng'));
        const r = Math.min(parseFloat(url.searchParams.get('r') || '3'), 10);
        const t0=Date.now();
        const { buses, generated } = await getFeed(env, ctx);
        const dLat=r/111, dLng=r/(111*Math.cos(lat*Math.PI/180)||1);
        const hits=[];
        for(const b of buses){
          if(Math.abs(b.lat-lat)>dLat||Math.abs(b.lng-lng)>dLng) continue;
          const dist=distKm(lat,lng,b.lat,b.lng);
          if(dist<=r) hits.push({...b,dist});
        }
        hits.sort((a,b)=>a.dist-b.dist);
        return json({ buses: hits.slice(0,60), generated, ms:Date.now()-t0 });
      }
      if (p === '/api/nearby-stops') {
        const lat=parseFloat(url.searchParams.get('lat')), lng=parseFloat(url.searchParams.get('lng'));
        const st=await getStatic(env); const idx=getIdx(st);
        const dLat=0.09, dLng=0.09/(Math.cos(lat*Math.PI/180)||1);
        let hits=[];
        for(const [id,v] of Object.entries(st.stops)){
          if(Math.abs(v[1]-lat)>dLat||Math.abs(v[2]-lng)>dLng) continue;
          hits.push({id,name:v[0],lat:v[1],lng:v[2],dist:distKm(lat,lng,v[1],v[2]),
            routes:(idx.stopRoutes.get(String(id))||[]).length});
        }
        hits.sort((a,b)=>a.dist-b.dist);
        // dedupe same-name stops (opposite sides) keep nearest
        const seen=new Set(), out=[];
        for(const h of hits){ const k=h.name.toLowerCase(); if(seen.has(k)) continue;
          seen.add(k); out.push(h); if(out.length>=5) break; }
        return json({ stops:out });
      }
      if (p === '/api/stop-buses') {
        const id=String(url.searchParams.get('id')||'');
        const st=await getStatic(env); const idx=getIdx(st);
        const stop=st.stops[id];
        if(!stop) return json({ buses:[], routes:[] });
        const serving=idx.stopRoutes.get(id)||[];
        const posByRoute=new Map(serving.map(x=>[x.rid,x.pos]));
        const { buses, generated }=await getFeed(env, ctx);
        const hits=[];
        for(const b of buses){
          if(!b.routeId||!posByRoute.has(b.routeId)) continue;
          const target=posByRoute.get(b.routeId);
          // approaching: bus next-stop sequence at or before this stop
          const seq=b.stopSeq!=null?b.stopSeq-1:null;
          if(seq!=null && seq>target) continue;
          hits.push({...b,dist:distKm(stop[1],stop[2],b.lat,b.lng),
            stopsAway:seq!=null?Math.max(0,target-seq):null});
        }
        hits.sort((a,b)=>(a.stopsAway??99)-(b.stopsAway??99)||a.dist-b.dist);
        // Official arrival clock for the soonest upcoming buses (parallel,
        // cached, server-side key). Others keep stops-away only.
        const soon=url.searchParams.get('eta')==='0'?[]:hits.slice(0,10);
        await Promise.all(soon.map(async b=>{
          const eta=await etaFor(env,b.lat,b.lng,stop[1],stop[2]);
          if(eta){b.etaMinutes=eta.etaMinutes;b.arrivalClock=eta.arrivalClock;b.etaText=eta.etaText;}
        }));
        soon.sort((a,b)=>(a.etaMinutes??9999)-(b.etaMinutes??9999)||
          (a.stopsAway??99)-(b.stopsAway??99)||a.dist-b.dist);
        hits.splice(0,soon.length,...soon);
        const routes=serving.map(x=>{const r=st.routes[x.rid];
          return {routeId:x.rid,route:r?r[0]:x.rid,desc:r?r[1]:''};})
          .sort((a,b)=>String(a.route).localeCompare(String(b.route),undefined,{numeric:true}));
        return json({ stop:{id,name:stop[0],lat:stop[1],lng:stop[2]},
          buses:hits.slice(0,40), routes:routes.slice(0,40), generated });
      }
      if (p === '/api/route') {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        const st = await getStatic(env);
        const { buses } = await getFeed(env, ctx);
        const liveByRoute = {};
        buses.forEach(b => { if (b.routeId) liveByRoute[b.routeId] = (liveByRoute[b.routeId] || 0) + 1; });
        const out = [];
        for (const [rid, stopIds] of Object.entries(st.routeStops)) {
          const ids = stopIds.map(String);
          const fi = ids.indexOf(String(from)), ti = ids.indexOf(String(to));
          if (fi >= 0 && ti > fi) {
            const r = st.routes[rid];
            out.push({ routeId: rid, route: r ? r[0] : rid, desc: r ? r[1] : '', live: liveByRoute[rid] || 0, stopsBetween: ti - fi });
          }
        }
        // Distance + honest approximate time for every option.
        const segKm=(rid,fi,ti)=>{const ids=st.routeStops[rid].map(String);let km=0;
          for(let i=fi;i<ti;i++){const a=st.stops[ids[i]],b=st.stops[ids[i+1]];
            if(a&&b)km+=distKm(a[1],a[2],b[1],b[2]);} return km;};
        const legMinutes=(km,stops)=>Math.max(2,Math.round(km/16*60+stops*0.35));
        for(const o of out){o.distanceKm=+segKm(o.routeId,
            st.routeStops[o.routeId].map(String).indexOf(String(from)),
            st.routeStops[o.routeId].map(String).indexOf(String(to))).toFixed(1);
          o.minutes=legMinutes(o.distanceKm,o.stopsBetween);
          o.arrivalClock=istClock(Date.now()+o.minutes*60000);}
        out.sort((a, b) => a.minutes-b.minutes || b.live - a.live);
        let journeys=[];
        if(!out.length){
          // Dijkstra over (stop, route) with walking transfers between
          // nearby stands (<=450 m). Up to 3 bus changes. Cost = ride
          // minutes + 7 min wait per change + walk minutes, so long
          // cross-city journeys (Mehrauli -> Noida) are found reliably
          // instead of dying on exact stop-id matching / pruning.
          const idx=getIdx(st);
          const nm=id=>st.stops[id]?st.stops[id][0]:id;
          const destIds=new Set([String(to),
            ...(idx.nearStops.get(String(to))||[]).map(x=>x.id)]);
          const startIds=[String(from),
            ...(idx.nearStops.get(String(from))||[]).slice(0,8).map(x=>x.id)];
          // state: {stop, rid|null, pos, cost, legs:[{rid,fi,ti}], walkKm}
          const best=new Map(); const pq=[];
          const destStop=st.stops[String(to)];
          const heur=id=>{const a=st.stops[id];
            return (a&&destStop)?distKm(a[1],a[2],destStop[1],destStop[2])/22*60:0;};
          const push=stt=>{const k=stt.stop+'|'+(stt.rid||'');
            if(best.has(k)&&best.get(k)<=stt.cost)return;
            best.set(k,stt.cost); stt.f=stt.cost+heur(stt.stop);
            pq.push(stt); let i=pq.length-1;
            while(i>0){const par=(i-1)>>1;
              if(pq[par].f<=pq[i].f)break;
              [pq[par],pq[i]]=[pq[i],pq[par]]; i=par;}};
          for(const sid of startIds)push({stop:sid,rid:null,pos:-1,cost:0,legs:[],walkKm:0});
          const found=[]; let expansions=0;
          while(pq.length&&expansions<250000&&found.length<40){
            const cur=pq[0]; const last=pq.pop();
            if(pq.length){pq[0]=last; let i=0;
              for(;;){let l=2*i+1,r=l+1,m=i;
                if(l<pq.length&&pq[l].f<pq[m].f)m=l;
                if(r<pq.length&&pq[r].f<pq[m].f)m=r;
                if(m===i)break; [pq[m],pq[i]]=[pq[i],pq[m]]; i=m;}}
            expansions++;
            if(found.length&&cur.cost>found[0].cost+25)break;
            if(cur.rid&&destIds.has(cur.stop)&&cur.legs.length){
              found.push(cur); continue; }
            if(cur.cost>420)continue;
            // ride one stop forward on current route
            if(cur.rid){
              const ids=st.routeStops[cur.rid].map(String);
              if(cur.pos+1<ids.length){
                const a=st.stops[cur.stop],b=st.stops[ids[cur.pos+1]];
                const km=(a&&b)?distKm(a[1],a[2],b[1],b[2]):0.5;
                const legs=cur.legs.map((l,i)=>i===cur.legs.length-1?{...l,ti:cur.pos+1}:l);
                push({stop:ids[cur.pos+1],rid:cur.rid,pos:cur.pos+1,
                  cost:cur.cost+km/16*60+0.35,legs,walkKm:cur.walkKm}); }
              // get off here (walk / change)
              push({stop:cur.stop,rid:null,pos:-1,cost:cur.cost,
                legs:cur.legs,walkKm:cur.walkKm});
            }else{
              // board any route serving this stop (max 3 changes = 4 legs)
              if(cur.legs.length<4){
                const used=new Set(cur.legs.map(l=>l.rid));
                for(const sr of (idx.stopRoutes.get(cur.stop)||[])){
                  if(used.has(sr.rid))continue;
                  const ids=st.routeStops[sr.rid].map(String);
                  if(sr.pos>=ids.length-1)continue;
                  push({stop:cur.stop,rid:sr.rid,pos:sr.pos,
                    cost:cur.cost+(cur.legs.length?7:0),
                    legs:[...cur.legs,{rid:sr.rid,fi:sr.pos,ti:sr.pos}],
                    walkKm:cur.walkKm}); } }
              // walk to a nearby stand
              for(const nb of (idx.nearStops.get(cur.stop)||[]).slice(0,10)){
                push({stop:nb.id,rid:null,pos:-1,
                  cost:cur.cost+nb.dist/4.5*60+0.5,
                  legs:cur.legs,walkKm:cur.walkKm+nb.dist}); }
            }
          }
          const seenJ=new Set();
          for(const f of found.sort((a,b)=>a.cost-b.cost)){
            const legs=f.legs.filter(l=>l.ti>l.fi).map(l=>{
              const r=st.routes[l.rid]; const ids=st.routeStops[l.rid].map(String);
              const km=segKm(l.rid,l.fi,l.ti);
              return {routeId:l.rid,route:r?r[0]:l.rid,desc:r?r[1]:'',
                fromId:ids[l.fi],fromName:nm(ids[l.fi]),
                toId:ids[l.ti],toName:nm(ids[l.ti]),
                stopsBetween:l.ti-l.fi,live:liveByRoute[l.rid]||0,
                distanceKm:+km.toFixed(1),minutes:legMinutes(km,l.ti-l.fi)};});
            if(!legs.length)continue;
            const key=legs.map(l=>l.route).join('>');
            if(seenJ.has(key))continue; seenJ.add(key);
            const wait=(legs.length-1)*7;
            const walkMin=Math.round((f.walkKm||0)/4.5*60);
            const totalMinutes=legs.reduce((a,l)=>a+l.minutes,0)+wait+walkMin;
            let clock=Date.now();
            for(const l of legs){clock+=l.minutes*60000;
              l.arrivalClock=istClock(clock); clock+=7*60000;}
            journeys.push({transfers:legs.length-1,
              totalStops:legs.reduce((a,l)=>a+l.stopsBetween,0),
              totalKm:+legs.reduce((a,l)=>a+l.distanceKm,0).toFixed(1),
              totalMinutes,waitMinutes:wait,walkMinutes:walkMin,
              arrivalClock:istClock(Date.now()+totalMinutes*60000),legs});
            if(journeys.length>=6)break;
          }
        }
        return json({ routes: out.slice(0, 30), journeys });
      }
      if (p === '/api/route-detail') {
        const rid = url.searchParams.get('routeId');
        const st = await getStatic(env);
        const ids = (st.routeStops[rid] || []).map(String);
        const stops = ids.map((id, i) => {
          const s = st.stops[id];
          return s ? { id, seq: i + 1, name: s[0], lat: s[1], lng: s[2] } : null;
        }).filter(Boolean);
        const r = st.routes[rid];
        return json({
          routeId: rid, route: r ? r[0] : rid, desc: r ? r[1] : '',
          geometry: 'stop-sequence', stops,
        });
      }

      if (p === '/api/road-route') {
        // Real-road route geometry via free OSRM (OpenStreetMap), through the
        // verified stops, chunked + KV-cached. Fallback: client stop line.
        const rid = url.searchParams.get('routeId');
        if (!rid) return json({ coords: [], source: 'none' });
        const cacheKey = 'road-' + rid;
        try {
          const cached = await env.STATIC.get(cacheKey);
          if (cached) return new Response(cached, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
        } catch (e) {}
        const st = await getStatic(env);
        const ids = (st.routeStops[rid] || []).map(String);
        let pts = ids.map(id => st.stops[id]).filter(Boolean).map(x => [x[2], x[1]]);
        pts = pts.filter((pt, i) => i === 0 || distKm(pts[i-1][1], pts[i-1][0], pt[1], pt[0]) > 0.01);
        if (pts.length < 2) return json({ coords: [], source: 'none' });
        const CH = 24, chunks = [];
        for (let i = 0; i < pts.length - 1; i += CH - 1) chunks.push(pts.slice(i, i + CH));
        const parts = await Promise.all(chunks.map(async (c) => {
          const coords = c.map(pt => pt[0].toFixed(6) + ',' + pt[1].toFixed(6)).join(';');
          const u = 'https://router.project-osrm.org/route/v1/driving/' + coords +
            '?overview=full&geometries=geojson&steps=false&continue_straight=false';
          const r = await fetch(u, { headers: { 'User-Agent': 'MonkDTCTrack/2.0' } });
          if (!r.ok) throw new Error('osrm ' + r.status);
          const d = await r.json();
          if (d.code !== 'Ok' || !d.routes || !d.routes[0]) throw new Error('osrm code');
          return d.routes[0].geometry.coordinates;
        }));
        let coords = [];
        for (const part of parts) coords = coords.concat(coords.length ? part.slice(1) : part);
        // Downsample very dense geometry (keep shape, cap payload).
        if (coords.length > 2500) {
          const step = Math.ceil(coords.length / 2500), out = [];
          for (let i = 0; i < coords.length; i += step) out.push(coords[i]);
          out.push(coords[coords.length - 1]); coords = out;
        }
        const body = JSON.stringify({ coords, source: 'osrm', stops: pts.length });
        try { await env.STATIC.put(cacheKey, body); } catch (e) {}
        return new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
      }
      if (p === '/api/route-line') {
        const rid = url.searchParams.get('routeId');
        const st = await getStatic(env);
        const ids = (st.routeStops[rid] || []).map(String);
        const line = ids.map(id => st.stops[id]).filter(Boolean).map(s => [s[2], s[1]]);
        return json({ line });
      }
      return new Response('Not found', { status: 404 });
    } catch (e) {
      return json({ error: 'Live feed currently unavailable' }, 502);
    }
  }
};
