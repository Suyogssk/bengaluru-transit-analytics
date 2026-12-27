const fmt = new Intl.NumberFormat("en-IN");
let dashboardData;
let visibleRouteLimit = 50;
let transitMap;
let busStopsLayer;
let metroStopsLayer;
let roadSpeedsLayer;
let currentLocationLayer;
let currentLocation;

fetch("data/summary.json")
  .then(r => { if (!r.ok) throw new Error("Dashboard data is not available yet."); return r.json(); })
  .then(render)
  .catch(err => { document.querySelector("#kpis").innerHTML = `<div class="empty">${err.message} Run the batch pipeline to generate it.</div>`; });

function render(d) {
  dashboardData = d;
  document.querySelector("#service-date").textContent = d.service_date;
  document.querySelector("#generated-label").textContent = new Date(d.generated_at).toLocaleString("en-IN", {dateStyle:"medium",timeStyle:"short",timeZone:"UTC"}) + " UTC";
  const cards = [
    ["ACTIVE ROUTES", fmt.format(d.kpis.routes), "with service on selected date"],
    ["STOPS IN FEEDS", fmt.format(d.kpis.stops), "listed bus + metro stops"],
    ["TRIP TEMPLATES", fmt.format(d.kpis.trip_templates), "scheduled, not actual runs"],
    ["ACTIVE SERVICE IDS", fmt.format(d.kpis.active_services), "calendar services in operation"]
  ];
  document.querySelector("#kpis").innerHTML = cards.map(([a,b,c])=>`<article class="kpi"><div class="kpi-label">${a}</div><div class="kpi-value">${b}</div><div class="kpi-sub">${c}</div></article>`).join("");
  document.querySelector("#feeds").innerHTML = d.feeds.map(f=>`<div class="feed-card"><div class="feed-card-top"><strong>${escapeHtml(f.label)}</strong><span class="mode-pill ${f.mode}">${f.mode.toUpperCase()}</span></div><div class="feed-stats"><span><b>${fmt.format(f.routes)}</b> routes</span><span><b>${fmt.format(f.stops)}</b> stops</span></div><div class="feed-stats"><span><b>${fmt.format(f.trip_templates)}</b> templates</span><span><b>${fmt.format(f.service_ids)}</b> active IDs</span></div></div>`).join("");
  const q=d.quality;
  document.querySelector("#quality").innerHTML = `<span>QUALITY CHECKS</span><span>TRIPS WITHOUT ROUTE <b>${fmt.format(q.trip_templates_missing_route)}</b></span><span>STOP TIMES WITHOUT STOP <b>${fmt.format(q.stop_times_missing_stop)}</b></span><span>DUPLICATE ROUTE IDS <b>${fmt.format(q.duplicate_route_ids)}</b></span>`;
  initializeMap(d.stops);
  loadTrafficOutlook();
  window.setInterval(loadTrafficOutlook, 120000);
  document.querySelector("#mode-filter").addEventListener("change", updateRouteFinder);
  document.querySelector("#time-filter").addEventListener("change", updateRouteFinder);
  document.querySelector("#route-search").addEventListener("input", () => { visibleRouteLimit = 50; updateRouteFinder(); });
  document.querySelector("#clear-filters").addEventListener("click", () => {
    document.querySelector("#mode-filter").value = "all";
    document.querySelector("#time-filter").value = "all";
    document.querySelector("#route-search").value = "";
    visibleRouteLimit = 50;
    updateRouteFinder();
  });
  document.querySelector("#show-more").addEventListener("click", () => { visibleRouteLimit += 50; updateRouteFinder(); });
  document.querySelector("#show-stops").addEventListener("change", updateMapVisibility);
  document.querySelector("#show-road-speeds").addEventListener("change", updateMapVisibility);
  updateRouteFinder();
}

function updateRouteFinder() {
  if (!dashboardData) return;
  const mode = document.querySelector("#mode-filter").value;
  const query = document.querySelector("#route-search").value.trim().toLowerCase();
  const time = document.querySelector("#time-filter").value;
  const [start,end] = time === "all" ? [0,24] : time.split("-").map(Number);
  const modeAndSearch = dashboardData.routes.filter(r =>
    (mode === "all" || r.mode === mode) &&
    (!query || `${r.route_id} ${r.route_name} ${r.route_long_name}`.toLowerCase().includes(query))
  );
  drawBars(document.querySelector("#hourly-chart"), Array.from({length:24},(_,hour)=>
    modeAndSearch.reduce((sum,r)=>sum+(r.hourly[hour]||0),0)
  ));
  updateMapVisibility();
  const filtered = modeAndSearch.map(r => ({...r, starts: r.hourly.slice(start,end).reduce((a,b)=>a+b,0)}))
    .filter(r => r.starts > 0)
    .sort((a,b)=>b.starts-a.starts || a.route_name.localeCompare(b.route_name));
  const matchingTemplates = filtered.reduce((sum,r)=>sum+r.starts,0);
  document.querySelector("#route-summary").textContent = `${fmt.format(filtered.length)} routes with service · ${fmt.format(matchingTemplates)} scheduled trip template starts in this window`;
  const max = Math.max(...filtered.map(x=>x.starts),1);
  document.querySelector("#routes").innerHTML = filtered.slice(0,visibleRouteLimit).map((r,i)=>
    `<div class="zone-row"><span class="zone-rank">${String(i+1).padStart(2,"0")}</span><span class="zone-name"><b>${escapeHtml(r.route_name)}</b><small>${escapeHtml(r.route_long_name)} · ${fmt.format(r.stops)} stops</small></span><div class="bar-track"><div class="bar-fill" style="width:${r.starts/max*100}%"></div></div><span class="zone-count">${fmt.format(r.starts)} starts</span><span class="mode-pill ${r.mode}">${r.mode.toUpperCase()}</span></div>`
  ).join("") || `<div class="empty">No scheduled route starts match these filters for ${escapeHtml(dashboardData.service_date)}.</div>`;
  const more = document.querySelector("#show-more");
  more.hidden = filtered.length <= visibleRouteLimit;
  more.textContent = `SHOW MORE (${fmt.format(filtered.length-visibleRouteLimit)} LEFT)`;
}

function initializeMap(stops) {
  const status = document.querySelector("#map-status");
  if (!window.L) { status.textContent = "Map library unavailable; the stop finder still works after location access."; return; }
  transitMap = L.map("transit-map", {scrollWheelZoom:false, preferCanvas:true}).setView([12.9716,77.5946],11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(transitMap);
  const renderer = L.canvas({padding:0.5});
  busStopsLayer = L.layerGroup();
  metroStopsLayer = L.layerGroup();
  roadSpeedsLayer = L.geoJSON(null, {
    style: feature => {
      const congestion = Number(feature.properties?.congestion ?? 0);
      return {color: congestion >= 0.65 ? "#f07869" : congestion >= 0.4 ? "#f0ae63" : "#8ecf64", weight:4, opacity:.82};
    },
    onEachFeature: (feature, layer) => {
      const p = feature.properties || {};
      layer.bindPopup(`<strong>${escapeHtml(p.from_stop || "Bus road")} → ${escapeHtml(p.to_stop || "")}</strong><br>Observed speed: ${numberOrDash(p.speed_kmph_now)} km/h<br>Usual at this hour: ${numberOrDash(p.speed_kmph_typical)} km/h<br>Congestion vs usual free-flow: ${Math.round((Number(p.congestion)||0)*100)}%<br>${fmt.format(p.buses_last_hour||0)} buses observed in last hour`);
    }
  });
  currentLocationLayer = L.layerGroup().addTo(transitMap);
  for (const stop of stops) {
    const marker = L.circleMarker([stop.lat,stop.lon], {
      renderer, radius:stop.mode === "metro" ? 5 : 3, weight:1,
      color:stop.mode === "metro" ? "#f09a62" : "#c7f36b",
      fillColor:stop.mode === "metro" ? "#f09a62" : "#c7f36b", fillOpacity:.85
    });
    marker.bindPopup(() => stopPopup(stop));
    (stop.mode === "metro" ? metroStopsLayer : busStopsLayer).addLayer(marker);
  }
  status.textContent = `${fmt.format(stops.length)} scheduled stops loaded`;
  updateMapVisibility();
  document.querySelector("#locate-me").addEventListener("click", locateUser);
  transitMap.whenReady(()=>setTimeout(()=>transitMap.invalidateSize(),100));
}

function updateMapVisibility() {
  if (!transitMap || !busStopsLayer) return;
  const mode = document.querySelector("#mode-filter").value;
  const showStops = document.querySelector("#show-stops").checked;
  const showSpeeds = document.querySelector("#show-road-speeds").checked;
  for (const [layer,visible] of [[busStopsLayer,showStops&&(mode==="all"||mode==="bus")],[metroStopsLayer,showStops&&(mode==="all"||mode==="metro")],[roadSpeedsLayer,showSpeeds]]) {
    if (visible && !transitMap.hasLayer(layer)) layer.addTo(transitMap);
    if (!visible && transitMap.hasLayer(layer)) transitMap.removeLayer(layer);
  }
}

function locateUser() {
  const summary = document.querySelector("#location-summary");
  if (!navigator.geolocation) { summary.textContent = "This browser does not provide location access."; return; }
  summary.textContent = "Waiting for browser location permission…";
  navigator.geolocation.getCurrentPosition(position => {
    currentLocation = {lat:position.coords.latitude,lon:position.coords.longitude};
    currentLocationLayer.clearLayers();
    L.circleMarker([currentLocation.lat,currentLocation.lon], {radius:8,color:"#fff",weight:3,fillColor:"#6ec8ff",fillOpacity:1})
      .bindPopup("Your location (kept in this browser)").addTo(currentLocationLayer).openPopup();
    transitMap.setView([currentLocation.lat,currentLocation.lon],14);
    const nearby = dashboardData.stops.map(stop=>({...stop,distance:distanceMetres(currentLocation.lat,currentLocation.lon,stop.lat,stop.lon)}))
      .sort((a,b)=>a.distance-b.distance).slice(0,3);
    summary.innerHTML = `<b>Nearest scheduled stops</b> · straight-line distance; approximate walk time at 4.5 km/h.` +
      nearby.map(s=>`<div class="near-stop"><span><b>${escapeHtml(s.name)}</b> <i class="mode-pill ${s.mode}">${s.mode.toUpperCase()}</i></span><strong>${distanceLabel(s.distance)} · ~${Math.max(1,Math.round(s.distance/75))} min walk</strong></div>`).join("");
    document.querySelector("#map-status").textContent = "Location is used locally to calculate stop distances.";
  }, error => {
    const reason = error.code===1 ? "Location permission was not granted." : error.code===2 ? "Your position could not be determined." : "Location request timed out.";
    summary.textContent = `${reason} You can still explore the city map.`;
  }, {enableHighAccuracy:true,timeout:12000,maximumAge:60000});
}

function stopPopup(stop) {
  let distance = "";
  if (currentLocation) {
    const metres = distanceMetres(currentLocation.lat,currentLocation.lon,stop.lat,stop.lon);
    distance = `<br>From your location: ${distanceLabel(metres)} · ~${Math.max(1,Math.round(metres/75))} min walk (straight-line estimate)`;
  }
  return `<strong>${escapeHtml(stop.name)}</strong><br>${stop.mode === "metro" ? "Namma Metro" : "BMTC bus"} stop${distance}`;
}

async function loadTrafficOutlook() {
  const summaryUrl = "https://api.reclaim.city/traffic/v1/bengaluru/speeds/city";
  const roadsUrl = "https://api.reclaim.city/traffic/v1/bengaluru/speeds?when=now&sort=congested&min_buses=3&limit=300";
  try {
    const [summaryResponse, roadsResponse] = await Promise.all([fetch(summaryUrl),fetch(roadsUrl)]);
    if (!summaryResponse.ok || !roadsResponse.ok) throw new Error("Traffic feed unavailable");
    const [traffic, roads] = await Promise.all([summaryResponse.json(),roadsResponse.json()]);
    roadSpeedsLayer?.clearLayers();
    roadSpeedsLayer?.addData(roads);
    const nowHour = new Date().getHours();
    const currentTypical = traffic.median_kmph_by_hour?.[nowHour];
    const busHours = Array.from({length:24},(_,h)=>({h,speed:traffic.median_kmph_by_hour?.[h],starts:dashboardData.routes.filter(r=>r.mode==="bus").reduce((sum,r)=>sum+(r.hourly[h]||0),0)}))
      .filter(x=>x.h>=5&&x.h<=22&&x.starts>0&&Number.isFinite(x.speed)).sort((a,b)=>b.speed-a.speed);
    const best=busHours[0];
    const deltaPct = currentTypical ? Math.round((traffic.median_kmph_now-currentTypical)/currentTypical*100) : 0;
    const nowHint = deltaPct < -15 ? `Bus speed is ${Math.abs(deltaPct)}% below its usual level at this hour. If your trip has a direct metro option, it may avoid road delay.` : `Bus speed is ${deltaPct>=0?"above":"near"} its usual level for this hour; compare direct routes and schedules.`;
    document.querySelector("#bus-advice").innerHTML = `<div class="eyebrow">BUS TRAFFIC OUTLOOK</div><div class="traffic-big">${numberOrDash(traffic.median_kmph_now)} <small>km/h</small></div><p>Citywide median BMTC speed over the last hour. Typical at ${String(nowHour).padStart(2,"0")}:00: <b>${numberOrDash(currentTypical)} km/h</b>. ${nowHint}</p>${best?`<div class="best-window">Fastest typical bus hour with scheduled service: <b>${String(best.h).padStart(2,"0")}:00</b> <span>${numberOrDash(best.speed)} km/h · last 7 days</span></div>`:""}`;
    const metroPeak = Array.from({length:24},(_,h)=>({h,starts:dashboardData.routes.filter(r=>r.mode==="metro").reduce((sum,r)=>sum+(r.hourly[h]||0),0)})).sort((a,b)=>b.starts-a.starts)[0];
    const metroWindow = metroPeak.starts ? `Most scheduled metro template starts: <b>${String(metroPeak.h).padStart(2,"0")}:00</b><span>${fmt.format(metroPeak.starts)} templates · a schedule count, not crowding or live frequency</span>` : `No metro trip templates are listed for this service date.`;
    document.querySelector("#metro-advice").innerHTML = `<div class="eyebrow">METRO OUTLOOK</div><div class="traffic-big">${fmt.format(dashboardData.feeds.find(f=>f.mode==="metro")?.routes||0)} <small>routes</small></div><p>Metro is not measured by this road-speed feed. Use the selected service-date schedule; the published feed has no live train positions or trip updates.</p><div class="best-window">${metroWindow}</div>`;
    const fetched=traffic.freshness?.fetched ? new Date(traffic.freshness.fetched*1000) : new Date();
    document.querySelector("#traffic-updated").textContent = `Bus road speeds updated ${fetched.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit"})} IST · ${fmt.format(roads.features?.length||0)} road segments`;
  } catch (error) {
    document.querySelector("#traffic-updated").textContent = "Live traffic feed is temporarily unavailable; the scheduled stop map still works.";
    document.querySelector("#bus-advice").innerHTML = `<div class="eyebrow">BUS TRAFFIC OUTLOOK</div><p>Traffic data is temporarily unavailable. Scheduled service filters are still available.</p>`;
    document.querySelector("#metro-advice").innerHTML = `<div class="eyebrow">METRO OUTLOOK</div><p>Road traffic does not predict metro crowding or delays. Use the scheduled service view above.</p>`;
  }
}

function distanceMetres(lat1,lon1,lat2,lon2) {
  const rad=n=>n*Math.PI/180, dLat=rad(lat2-lat1),dLon=rad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(dLon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
function distanceLabel(metres) { return metres<1000?`${Math.round(metres)} m`:`${(metres/1000).toFixed(1)} km`; }
function numberOrDash(n) { return Number.isFinite(Number(n))?Number(n).toFixed(1):"—"; }

function drawBars(canvas, values) {
  const box=canvas.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
  canvas.width=box.width*dpr; canvas.height=box.height*dpr;
  const ctx=canvas.getContext("2d");ctx.scale(dpr,dpr);
  const w=box.width,h=box.height,p={t:8,r:2,b:4,l:2},innerW=w-p.l-p.r,innerH=h-p.t-p.b;
  const max=Math.max(...values,1),gap=3,bw=Math.max(1,(innerW-gap*(values.length-1))/values.length);
  const color=getComputedStyle(document.documentElement).getPropertyValue("--lime").trim(),muted="#333a32";
  values.forEach((v,i)=>{const bh=Math.max(v?2:0,v/max*innerH),x=p.l+i*(bw+gap),y=p.t+innerH-bh;ctx.fillStyle=i===values.indexOf(max)?color:muted;ctx.fillRect(x,y,bw,bh);});
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));}
