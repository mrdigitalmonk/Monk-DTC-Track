<p align="center"><img src="assets/banner.svg" alt="MONK DTC TRACK — live Delhi bus tracking" width="100%"/></p>

<h1 align="center">🚌 MONK DTC TRACK</h1>
<p align="center"><b>Your City. Your Bus. Your Journey.</b><br/>
Real-time DTC + cluster bus tracking for Delhi — satellite journey, official ETA, smart change-bus routes and a cinematic rainy-Delhi experience.</p>

<p align="center">
<a href="https://monk-dtc-track.jmrritik.workers.dev"><img src="https://img.shields.io/badge/▶_OPEN_LIVE_APP-monk--dtc--track.jmrritik.workers.dev-22c55e?style=for-the-badge" alt="Open live app"/></a>
<img src="https://img.shields.io/badge/Delhi-DTC_%2B_Cluster-22d3ee?style=for-the-badge" alt="Delhi DTC and cluster"/>
<img src="https://img.shields.io/badge/Cloudflare-Worker_%2B_KV-f38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Worker and KV"/>
<img src="https://img.shields.io/badge/By-RiTik_Jha_·_Digital_Monk-a78bfa?style=for-the-badge" alt="By RiTik Jha, Digital Monk"/>
</p>

<p align="center"><img src="assets/features.svg" alt="Satellite 3D, official ETA and smart journey features" width="100%"/></p>

## ✨ Why MONK DTC TRACK?

Delhi moves fast. Your bus tracker should too.

MONK DTC TRACK turns live Delhi bus data into a premium, phone-first journey: search a bus, fly over the satellite city, watch a green DTC-style 3D bus follow real roads, see the next stop and official ETA, or switch to a light timeline when the network is slow. No app install. No fake movement. No invented arrival times.

> **Live now:** https://monk-dtc-track.jmrritik.workers.dev

## 🚀 Features

### 🔎 Four ways to find your bus
- **Bus Number** — exact route + direction search (`413UP` and `413DOWN` stay separate), registration plate, fresh GPS first, duplicates removed.
- **Bus Stop** — nearest stands from your location with distance in km; tap a stand to see approaching live buses, stops away, and routes serving it.
- **Nearby Buses** — fast location-based live buses around you, sorted by distance, with radius choices and manual area fallback.
- **Route Search** — origin → destination with direct buses, and when no direct bus exists, **change-bus journeys**: leg 1 route, change stop, leg 2 route (two changes when needed).

### 🛰 Satellite tracking
- Fullscreen satellite map is the hero; information lives in a compact chip and expandable bottom sheet.
- Complete route on **real roads** (Google-navigation style turns through verified stops), completed vs remaining route, origin/destination pins and every stop marker.
- Custom **green DTC-style 3D bus** — white roof, yellow stripe, windows, wheels, headlights, shadow and heading rotation.
- Tap the bus for a 5-second popup: route number, origin → destination and registration plate.
- Camera modes: **FOLLOW BUS · FREE EXPLORE · ROUTE OVERVIEW**, plus **SATELLITE / STANDARD** map switch without losing your bus.
- Next-stop marker, route progress %, distance completed/remaining, current/previous/next stop.

### ⏱ Official ETA
- Next-stop ETA from the official Transport Stack ETA service, integrated **server-side only**.
- Credentials never reach the browser, this repository, or the client code.
- If ETA is unavailable, the app says so — it never invents a time.

### 📍 Honest live GPS
- Status is only **LIVE**, **LAST KNOWN POSITION**, or **OFFLINE**.
- Stale GPS freezes at the last verified position. The bus never extrapolates or fakes movement; interpolation happens only between verified fixes.

### ⚡ Lite timeline mode
- Where-is-my-train style vertical timeline: origin → completed stops → current bus location → next stop → destination.
- Auto-scrolls to the bus, refreshes live, and carries the same bus into Satellite mode.
- Built for slow connections and weaker phones.

### 🌧 Cinematic rainy-Delhi experience
- Full-UHD responsive rainy Delhi street + DTC bus background with **live canvas rain** and road splashes.
- Transparent clear panels (no blur), bright readable text, subtle code-matrix edges and premium glitch accents.
- Original Digital Monk logo, About section with tap-to-turn profile card, animated skill visuals and live GitHub profile widget.
- Old Hindi classics through official YouTube label embeds in a compact floating player — user-tap start only, no scraping or downloading.

<p align="center"><img src="assets/architecture.svg" alt="MONK DTC TRACK architecture" width="100%"/></p>

## 🧠 How it works

```text
Phone UI (Satellite / Lite)
        │
        ▼
Cloudflare Worker  ──►  KV cache (static GTFS, road routes, ETA cache)
        │
        ├──► Live GTFS-Realtime vehicle positions (Delhi open-data based feed)
        ├──► Official Transport Stack ETA (server-side secret binding)
        ├──► OSRM / OpenStreetMap road routing through verified stops
        └──► Esri satellite imagery + OpenFreeMap / OpenStreetMap labels
```

- The phone never downloads the full multi-megabyte live feed; the Worker filters, caches and serves only what the screen needs.
- Static GTFS routes/stops live in Cloudflare KV. Road geometry is routed through verified stops and cached per route.
- Progress is measured by projecting real GPS onto the road route; segment and next stop come from the verified stop sequence.

## 🛠 Tech stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla HTML/CSS/JS, MapLibre GL, Three.js custom 3D bus layer |
| Backend | Cloudflare Worker + KV |
| Live data | GTFS-Realtime vehicle positions |
| ETA | Official Transport Stack ETA service (server-side) |
| Maps | Esri World Imagery, OpenFreeMap, OpenStreetMap |
| Routing | OSRM road routing with KV cache |
| Music | Official YouTube embeds from label channels |

## 📂 Repository structure

```text
Monk-DTC-Track/
├── index.html          # Complete phone-first web app UI
├── worker.js           # Cloudflare Worker: APIs, cache, ETA proxy, routing
├── assets/
│   ├── banner.svg      # Animated rainy-route banner
│   ├── features.svg    # Animated feature preview
│   └── architecture.svg# Animated architecture preview
└── README.md
```

> Binary artwork (UHD rainy background, monk logo) is served by the live deployment and is not included in this text snapshot.

## ▶️ Run / deploy your own

1. Create a Cloudflare Worker and KV namespace.
2. Add static GTFS data to KV and configure the Worker bindings used in `worker.js`.
3. Store any ETA credential as a **Worker secret binding** — never commit it.
4. Deploy `worker.js`, serve `index.html`, and verify `/api/status` returns live buses.

## 🔐 Privacy & safety

- Location is used only to find nearby buses/stops when you ask.
- No account, no tracking profile, no personal-data collection.
- API credentials stay server-side; secret scanning is part of the release check.
- Live positions come from a third-party public GTFS-Realtime feed built on Delhi open data; this is **not an official DTC service**. ETA is provided through the official Transport Stack service where available.

## 🗺 Credits

- Satellite: Esri World Imagery · Labels/standard map: OpenStreetMap / OpenFreeMap
- Road routing: OSRM / OpenStreetMap contributors
- Music: official YouTube embeds (Saregama, Shemaroo, Tips, Venus, T-Series)
- Built by **RiTik Jha · Digital Monk**

## ⭐ Support

If MONK DTC TRACK helps your Delhi journey, star the repo and share the live app with a fellow commuter.

<p align="center"><b>MONK DTC TRACK · By RiTik Jha · Digital Monk</b><br/>End is the beginning.</p>
