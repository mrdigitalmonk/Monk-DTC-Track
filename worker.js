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
 idxCache={stopRoutes,routePos}; return idxCache; }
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
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=10' } });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname;
    try {
      if (p === '/' || p === '/index.html') {
        const html = await getChunked(env, 'index') || await env.STATIC.get('index');
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=120' } });
      }
      const bg = { '/bg-uhd.webp': 'bg-uhd', '/bg-1440.webp': 'bg-1440',
        '/bg-1080.webp': 'bg-1080', '/bg-720.webp': 'bg-720' }[p];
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
        // Official Transport Stack ETA (journey planner), key server-side only.
        const plate = (url.searchParams.get('plate') || '').trim().toUpperCase();
        if (!env.ETA_KEY) return json({ etaText: 'Not available' });
        const { buses } = await getFeed(env, ctx);
        const bus = buses.find(b => b.plate.toUpperCase() === plate);
        if (!bus || !bus.nextStopId) return json({ etaText: 'Not available' });
        const st = await getStatic(env);
        const stop = st.stops[bus.nextStopId];
        if (!stop) return json({ etaText: 'Not available' });
        const ist = new Date(Date.now() + 5.5 * 3600e3);
        const time = ist.toISOString().slice(11, 19);
        const u = 'https://dts-backend.transportstack.in/api/serviceset/journey-planner/multi_modal'
          + '?src=' + encodeURIComponent('[' + bus.lat + ',' + bus.lng + ']')
          + '&src_type=place&dst=' + encodeURIComponent('[' + stop[1] + ',' + stop[2] + ']')
          + '&dst_type=place&mode=bus&time=' + time;
        const r = await fetch(u, { headers: { 'x-api-key': env.ETA_KEY } });
        if (!r.ok) return json({ etaText: 'Not available' });
        const d = await r.json().catch(() => null);
        // Planner legs carry trip_time in minutes; sum first option.
        let secs = null;
        try {
          const legs = d.data[0].directions.routes;
          const mins = legs.reduce((a, l) => a + (Number(l.trip_time) || 0), 0);
          if (mins > 0) secs = mins * 60;
        } catch (e) {}
        if (secs == null) return json({ etaText: 'Not available', nextStop: bus.nextStop });
        const mins = Math.max(1, Math.round(secs / 60));
        return json({ etaText: '~' + mins + ' min', etaMinutes: mins, nextStop: bus.nextStop, source: 'Transport Stack' });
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
        out.sort((a, b) => b.live - a.live);
        let journeys=[];
        if(!out.length){
          const idx=getIdx(st);
          const fromRoutes=idx.stopRoutes.get(String(from))||[];
          const toRoutes=idx.stopRoutes.get(String(to))||[];
          const toByRoute=new Map(toRoutes.map(x=>[x.rid,x.pos]));
          const leg=(rid,fi,ti)=>{const r=st.routes[rid];
            const ids=st.routeStops[rid].map(String);
            const nm=id=>st.stops[id]?st.stops[id][0]:id;
            return {routeId:rid,route:r?r[0]:rid,desc:r?r[1]:'',
              fromId:ids[fi],fromName:nm(ids[fi]),toId:ids[ti],toName:nm(ids[ti]),
              stopsBetween:ti-fi,live:liveByRoute[rid]||0};};
          const best=new Map();
          // 1 transfer: origin route -> common stop -> destination route
          for(const fr of fromRoutes){
            const ids=st.routeStops[fr.rid].map(String);
            for(let i=fr.pos+1;i<ids.length;i++){
              const mid=ids[i];
              const mids=idx.stopRoutes.get(mid)||[];
              for(const mr of mids){
                if(mr.rid===fr.rid||!toByRoute.has(mr.rid)) continue;
                const ti=toByRoute.get(mr.rid);
                if(ti<=mr.pos) continue;
                const total=(i-fr.pos)+(ti-mr.pos);
                const key=fr.rid+'>'+mr.rid;
                if(!best.has(key)||best.get(key).totalStops>total)
                  best.set(key,{transfers:1,totalStops:total,
                    legs:[leg(fr.rid,fr.pos,i),leg(mr.rid,mr.pos,ti)]});
              }
            }
          }
          journeys=[...best.values()]
            .sort((a,b)=>a.totalStops-b.totalStops||
              (b.legs[0].live+b.legs[1].live)-(a.legs[0].live+a.legs[1].live))
            .slice(0,6);
          if(!journeys.length){
            // 2 transfers, pruned: origin routes -> mid1 -> route -> mid2 -> dest route
            const cand=[];
            outer:
            for(const fr of fromRoutes){
              const ids=st.routeStops[fr.rid].map(String);
              for(let i=fr.pos+1;i<ids.length;i++){
                for(const mr of (idx.stopRoutes.get(ids[i])||[])){
                  if(mr.rid===fr.rid) continue;
                  const mids=st.routeStops[mr.rid].map(String);
                  for(let j=mr.pos+1;j<mids.length;j++){
                    for(const lr of (idx.stopRoutes.get(mids[j])||[])){
                      if(!toByRoute.has(lr.rid)||lr.rid===mr.rid) continue;
                      const ti=toByRoute.get(lr.rid);
                      if(ti<=lr.pos) continue;
                      cand.push({transfers:2,
                        totalStops:(i-fr.pos)+(j-mr.pos)+(ti-lr.pos),
                        legs:[leg(fr.rid,fr.pos,i),leg(mr.rid,mr.pos,j),leg(lr.rid,lr.pos,ti)]});
                      if(cand.length>=400) break outer;
                    }
                  }
                }
              }
            }
            const seen2=new Set();
            journeys=cand.sort((a,b)=>a.totalStops-b.totalStops)
              .filter(j=>{const k=j.legs.map(l=>l.route).join('>');
                if(seen2.has(k))return false;seen2.add(k);return true;}).slice(0,6);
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
