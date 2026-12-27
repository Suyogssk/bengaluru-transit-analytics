const API = "https://api.reclaim.city";
const $ = selector => document.querySelector(selector);
const fmt = new Intl.NumberFormat("en-IN");
let data, destination = null, locationPoint = null, chosenStop = null, map, mapMarkers, modeFilter = "all", suggestTimer;

fetch("data/summary.json").then(r => { if (!r.ok) throw new Error("Project data is still loading."); return r.json(); }).then(d => { data = d; renderProjectStats(d); renderMetroOutlook(d); }).catch(() => { $("#project-stats").innerHTML = `<div class="stat"><b>Data unavailable</b><span>Refresh after the dashboard build completes.</span></div>`; });

const input = $("#destination-input");
input.addEventListener("input", () => {
  $("#clear-destination").hidden = !input.value;
  clearTimeout(suggestTimer);
  if (input.value.trim().length < 2) { hideSuggestions(); return; }
  suggestTimer = setTimeout(() => searchDestinations(input.value.trim()), 280);
});
input.addEventListener("keydown", e => { if (e.key === "Escape") hideSuggestions(); if (e.key === "Enter") { e.preventDefault(); const first = $("#destination-results .suggestion"); if (first) first.click(); } });
$("#clear-destination").addEventListener("click", () => { input.value = ""; destination = null; $("#clear-destination").hidden = true; hideSuggestions(); input.focus(); });
document.addEventListener("click", e => { if (!e.target.closest(".search-wrap")) hideSuggestions(); });
$("#find-nearby").addEventListener("click", findNearby);
$("#change-stop").addEventListener("click", () => { $("#trip-section").hidden = true; chosenStop = null; });
$("#plan-trip").addEventListener("click", planBusTrip);
$("#mode-filters").addEventListener("click", e => { const b = e.target.closest("button[data-mode]"); if (!b) return; modeFilter = b.dataset.mode; $("#mode-filters").querySelectorAll("button").forEach(x => x.classList.toggle("selected", x === b)); renderStationCards(); });
loadTrafficOutlook(); setInterval(loadTrafficOutlook, 120000);

async function searchDestinations(query) {
  const box = $("#destination-results"); box.hidden = false; box.innerHTML = `<div class="suggestion">Searching Bengaluru places…</div>`;
  try {
    const response = await fetch(`${API}/transit/v1/stops?system=bmtc&q=${encodeURIComponent(query)}`);
    if (!response.ok) throw new Error("Search unavailable");
    const json = await response.json();
    const results = Array.isArray(json) ? json : json.results || json.stops || json.places || [];
    if (!results.length) { box.innerHTML = `<div class="suggestion">No matches found. Try a landmark or neighbourhood.</div>`; return; }
    box.innerHTML = results.slice(0, 7).map((p, i) => {
      const lat = Number(p.lat ?? p.latitude), lon = Number(p.lon ?? p.lng ?? p.longitude);
      const name = p.name || p.stop_name || p.label || p.place_name || "Bengaluru location";
      const area = p.area || p.suburb || p.description || "Bengaluru";
      return `<button class="suggestion" role="option" data-i="${i}">${escapeHtml(name)}<small>${escapeHtml(area)}</small></button>`;
    }).join("");
    box.querySelectorAll("button").forEach((button, i) => button.addEventListener("click", () => {
      const p = results[i], lat = Number(p.lat ?? p.latitude), lon = Number(p.lon ?? p.lng ?? p.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      destination = {lat, lon, name: p.name || p.stop_name || p.label || p.place_name || query};
      input.value = destination.name; $("#clear-destination").hidden = false; hideSuggestions();
      $("#results-caption").textContent = `Pick your starting location so we can compare stations around ${destination.name}.`;
    }));
  } catch (error) { box.innerHTML = `<div class="suggestion">Destination search is temporarily unavailable. Try again in a moment.</div>`; }
}
function hideSuggestions() { $("#destination-results").hidden = true; }

function findNearby() {
  if (!destination) { input.focus(); $("#location-status").textContent = "Choose a destination from the suggestions first."; return; }
  if (!navigator.geolocation) { $("#location-status").textContent = "Location isn’t available in this browser. Enable browser location and try again."; return; }
  $("#location-status").textContent = "Getting your location… it stays on this device for the nearby-stop comparison.";
  navigator.geolocation.getCurrentPosition(position => {
    locationPoint = {lat:position.coords.latitude, lon:position.coords.longitude};
    $("#location-status").textContent = "Location found. Your coordinates stay on this device for station distances.";
    const modes = new Set((data?.stops || []).map(s => s.mode));
    if (!data?.stops?.length) { $("#station-cards").innerHTML = empty("Transit stop data is loading. Please try again shortly."); return; }
    $("#mode-filters").hidden = false;
    renderStationCards();
  }, error => { $("#location-status").textContent = error.code === 1 ? "Location permission was declined. Enable it in browser settings to compare distances." : "Couldn’t get your location. Check GPS or browser location access and try again."; }, {enableHighAccuracy:true, timeout:12000, maximumAge:60000});
}
function renderStationCards() {
  if (!destination || !locationPoint || !data) return;
  const nearby = data.stops.map(stop => ({...stop, destinationDistance:distance(destination.lat,destination.lon,stop.lat,stop.lon), userDistance:distance(locationPoint.lat,locationPoint.lon,stop.lat,stop.lon)}))
    .filter(s => s.destinationDistance <= 2200 && (modeFilter === "all" || s.mode === modeFilter))
    .sort((a,b) => a.destinationDistance - b.destinationDistance).slice(0, 15);
  $("#results-caption").textContent = `Within 2.2 km of ${destination.name} · distances are straight-line estimates; the list is ordered by destination proximity.`;
  $("#station-cards").innerHTML = nearby.length ? nearby.map((stop, i) => `<article class="station-card" tabindex="0" role="button" data-i="${i}"><div class="card-head"><span class="mode-icon ${stop.mode === "metro" ? "metro-icon" : "bus-icon"}">${stop.mode === "metro" ? "M" : "B"}</span><div><h3>${escapeHtml(stop.name)}</h3><small>${stop.mode === "metro" ? "NAMMA METRO" : "BMTC BUS STOP"} · ${fmt.format(stop.routes_count || 0)} routes in feed</small></div></div><div class="card-distances"><div><span class="distance-label">From destination</span><b class="distance-value">${distanceLabel(stop.destinationDistance)}</b></div><div><span class="distance-label">From you</span><b class="distance-value">${distanceLabel(stop.userDistance)}</b></div></div><div class="card-footer"><span>Approx. ${Math.max(1,Math.round(stop.userDistance/75))} min walk from you</span><strong>VIEW GUIDANCE →</strong></div></article>`).join("") : empty("No stops in this mode found within 2.2 km. Try another mode or destination.");
  $("#station-cards").querySelectorAll(".station-card").forEach((card, i) => { card.addEventListener("click", () => selectStop(nearby[i])); card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") selectStop(nearby[i]); }); });
}
function selectStop(stop) {
  chosenStop = stop; $("#trip-section").hidden = false; $("#selected-title").textContent = stop.name;
  $("#selected-subtitle").textContent = `${stop.mode === "metro" ? "Namma Metro station" : "BMTC bus stop"} · ${distanceLabel(stop.userDistance)} from your location · around ${escapeHtml(destination.name)}`;
  const link = new URL("https://www.google.com/maps/dir/"); link.searchParams.set("api", "1"); link.searchParams.set("origin", `${locationPoint.lat},${locationPoint.lon}`); link.searchParams.set("destination", `${stop.lat},${stop.lon}`); link.searchParams.set("travelmode", "transit"); $("#google-directions").href = link.href;
  $("#plan-trip").hidden = stop.mode !== "bus";
  $("#trip-advice").querySelector("p").textContent = stop.mode === "metro" ? "Use the map or open Google Maps for a transit route. This dataset does not provide live metro trains or a complete metro trip planner." : "Check a scheduled BMTC itinerary from your current location to this stop. Your coordinates will be sent to Reclaim City only after you choose to plan.";
  $("#route-result").innerHTML = ""; renderMap(stop); $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"});
}
function renderMap(stop) {
  if (!window.L) return;
  if (!map) { map = L.map("transit-map", {scrollWheelZoom:false}).setView([stop.lat,stop.lon],14); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map); mapMarkers = L.layerGroup().addTo(map); }
  mapMarkers.clearLayers(); const user = L.circleMarker([locationPoint.lat,locationPoint.lon],{radius:7,color:"#fff",weight:2,fillColor:"#1671d1",fillOpacity:1}).bindPopup("Your current location"); const station = L.marker([stop.lat,stop.lon]).bindPopup(`<b>${escapeHtml(stop.name)}</b><br>${stop.mode === "metro" ? "Namma Metro" : "BMTC"}`); const line = L.polyline([[locationPoint.lat,locationPoint.lon],[stop.lat,stop.lon]],{color:"#087e55",weight:3,dashArray:"7 7",opacity:.75}); mapMarkers.addLayer(user);mapMarkers.addLayer(station);mapMarkers.addLayer(line);map.fitBounds(L.latLngBounds([[locationPoint.lat,locationPoint.lon],[stop.lat,stop.lon]]).pad(.28));setTimeout(()=>map.invalidateSize(),150);
}
async function planBusTrip() {
  if (!chosenStop || chosenStop.mode !== "bus") return;
  const confirmed = window.confirm("To plan this BMTC trip, your current coordinates and selected stop coordinates will be sent to Reclaim City’s transit API. Continue?");
  if (!confirmed) return;
  const result = $("#route-result"); result.innerHTML = `<div class="advice-card">Checking the scheduled BMTC options…</div>`;
  const from = `${locationPoint.lat},${locationPoint.lon}`, to = `${chosenStop.lat},${chosenStop.lon}`;
  try {
    const response = await fetch(`${API}/transit/v1/plan?system=bmtc&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&time=now`);
    if (!response.ok) throw new Error("Planner request failed"); const plan = await response.json();
    const option = plan.best || plan.options?.[0] || plan.itinerary || plan;
    const total = option.total_min ?? option.total_minutes ?? option.duration_min;
    const legs = option.legs || option.itinerary?.legs || [];
    const legsHtml = legs.length ? legs.map(leg => { const bus = Boolean(leg.bus) || /bus|transit/i.test(leg.mode || leg.type || ""); if (leg.role) return `<div class="route-leg"><b>${leg.role === "access" ? "Walk to the bus stop" : leg.role === "egress" ? "Walk to destination" : "Walk between stops"}</b><small>About ${fmt.format(leg.walk_m || 0)} m · ${fmt.format(leg.walk_min || 1)} min</small></div>`; return `<div class="route-leg"><b>${escapeHtml(bus ? `BMTC ${leg.bus || leg.route_short_name || "bus"}` : leg.mode || "Walk")}</b><small>${escapeHtml(leg.board || leg.from_stop_name || "Your location")} → ${escapeHtml(leg.alight || leg.to_stop_name || "Selected stop")}${leg.ride_min ? ` · ${leg.ride_min} min · departs ${escapeHtml(leg.board_at || "as scheduled")}` : ""}</small></div>`; }).join("") : `<div class="route-leg"><b>${escapeHtml(option.summary || "Scheduled itinerary found")}</b><small>${fmt.format(option.changes ?? 0)} transfers · planned timetable</small></div>`;
    result.innerHTML = `<div class="route-summary"><div><div class="eyebrow">SCHEDULED BMTC ITINERARY</div><small>${escapeHtml(plan.label || "Best available option")}</small></div><b class="route-time">${Number.isFinite(Number(total)) ? `${Math.round(total)} min` : "Route ready"}</b></div><div class="route-legs">${legsHtml}</div><p style="font-size:10px;color:#687168;margin:13px 0 0">Schedule based · actual bus arrival may vary. Check live departures at your boarding stop before leaving.</p>`;
  } catch (error) { result.innerHTML = `<div class="advice-card"><b>Couldn’t get a BMTC itinerary right now.</b><p>Try the Google Maps transit directions below; the scheduled stop finder is still available.</p></div>`; }
}

async function loadTrafficOutlook() {
  try {
    const response = await fetch(`${API}/traffic/v1/bengaluru/speeds/city`); if (!response.ok) throw new Error(); const t = await response.json();
    const now = Number(t.median_kmph_now), typical = t.median_kmph_by_hour || [], hour = new Date().getHours(), currentTypical = Number(typical[hour]);
    $("#bus-speed").textContent = Number.isFinite(now) ? `${now.toFixed(1)} km/h median` : "Speed unavailable";
    $("#bus-detail").textContent = Number.isFinite(currentTypical) ? `Typical at this hour: ${currentTypical.toFixed(1)} km/h. A city-level BMTC road signal, not a specific route prediction.` : "Observed BMTC bus speeds provide a city-level signal, not a specific route prediction.";
    const best = typical.map((v,h)=>({h,s:Number(v)})).filter(x=>Number.isFinite(x.s)&&x.s>0).sort((a,b)=>b.s-a.s)[0];
    $("#bus-window").textContent = best ? `Usually smoother: around ${String(best.h).padStart(2,"0")}:00 (${best.s.toFixed(1)} km/h typical bus speed)` : "Typical speed history is unavailable.";
    const fetched = t.freshness?.fetched ? new Date(t.freshness.fetched*1000) : new Date(); $("#traffic-updated").textContent = `Traffic data refreshed ${fetched.toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",timeZone:"Asia/Kolkata"})} IST · city-level median, historical pattern based on recent observations.`;
  } catch { $("#bus-speed").textContent = "Traffic feed unavailable"; $("#bus-detail").textContent = "Try again later; scheduled stop information remains available."; $("#bus-window").textContent = "No traffic-based time suggestion right now."; $("#traffic-updated").textContent = "City traffic data is temporarily unavailable."; }
}
function renderMetroOutlook(d) {
  const metro = d.routes.filter(r => r.mode === "metro"), byHour = Array.from({length:24},(_,h)=>metro.reduce((sum,r)=>sum+(r.hourly[h]||0),0));
  const active = metro.reduce((sum,r)=>sum+r.stops,0), best = byHour.map((v,h)=>({v,h})).filter(x=>x.v>0).sort((a,b)=>b.v-a.v)[0];
  $("#metro-summary").textContent = `${fmt.format(metro.length)} scheduled routes`;
  $("#metro-detail").textContent = "Timetable templates show planned service, not passenger volume, crowding, delays or live train locations.";
  if (best) $("#metro-detail").textContent += ` Highest template count in this feed is around ${String(best.h).padStart(2,"0")}:00 (${fmt.format(best.v)} starts).`;
  $("#project-stats").innerHTML = [[d.kpis.routes,"Routes in active feed"],[d.kpis.stops,"Stops and stations"],[d.kpis.trip_templates,"Scheduled trip templates"],[d.service_date,"Service date"]].map(([v,l])=>`<div class="stat"><b>${fmt.format(v)}</b><span>${l}</span></div>`).join("");
}
function distance(a,b,c,d){const rad=n=>n*Math.PI/180,dl=rad(c-a),dn=rad(d-b),x=Math.sin(dl/2)**2+Math.cos(rad(a))*Math.cos(rad(c))*Math.sin(dn/2)**2;return 6371000*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));}
function distanceLabel(m){return m<1000?`${Math.round(m)} m`:`${(m/1000).toFixed(1)} km`;}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));}
function empty(message){return `<div class="empty-state"><span>⌖</span><b>No station matches</b><span>${escapeHtml(message)}</span></div>`;}
