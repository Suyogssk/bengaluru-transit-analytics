const API = "https://api.reclaim.city";
const $ = selector => document.querySelector(selector);
const fmt = new Intl.NumberFormat("en-IN");
let data, destination = null, locationPoint = null, sourceName = "", chosenStop = null, map, mapMarkers, modeFilter = "all", suggestTimers = {};

fetch("data/summary.json").then(r => { if (!r.ok) throw new Error("Project data is still loading."); return r.json(); }).then(d => { data = d; renderProjectStats(d); renderMetroOutlook(d); }).catch(() => { $("#project-stats").innerHTML = `<div class="stat"><b>Data unavailable</b><span>Refresh after the dashboard build completes.</span></div>`; });

for (const kind of ["source", "destination"]) {
  const input = $(`#${kind}-input`), resultId = `#${kind}-results`;
  input.addEventListener("input", () => {
    $(`#clear-${kind}`).hidden = !input.value;
    if (kind === "source") { locationPoint = null; sourceName = ""; }
    else destination = null;
    clearTimeout(suggestTimers[kind]);
    if (input.value.trim().length < 2) { $(resultId).hidden = true; return; }
    suggestTimers[kind] = setTimeout(() => searchPlaces(input.value.trim(), kind), 280);
  });
  input.addEventListener("keydown", e => { if (e.key === "Escape") $(resultId).hidden = true; if (e.key === "Enter") { e.preventDefault(); const first = $(`${resultId} .suggestion`); if (first) first.click(); } });
  $(`#clear-${kind}`).addEventListener("click", () => { input.value = ""; if (kind === "source") { locationPoint = null; sourceName = ""; } else destination = null; $(`#clear-${kind}`).hidden = true; $(resultId).hidden = true; input.focus(); });
}
document.addEventListener("click", e => { if (!e.target.closest(".search-wrap")) hideSuggestions(); });
$("#use-location").addEventListener("click", useCurrentLocation);
$("#find-nearby").addEventListener("click", findNearby);
$("#plan-trip").addEventListener("click", planBusTrip);
$("#confirm-pickup").addEventListener("click", () => { $("#ride-stage").hidden = false; $("#pickup-stage").classList.remove("active"); $("#ride-stage").classList.add("active"); $("#ride-stage").scrollIntoView({behavior:"smooth",block:"nearest"}); });
$("#mode-filters").addEventListener("click", e => { const b = e.target.closest("button[data-mode]"); if (!b) return; modeFilter = b.dataset.mode; $("#mode-filters").querySelectorAll("button").forEach(x => x.classList.toggle("selected", x === b)); renderStationCards(); });
loadTrafficOutlook(); setInterval(loadTrafficOutlook, 120000);

async function searchPlaces(query, kind) {
  const box = $(`#${kind}-results`), input = $(`#${kind}-input`); box.hidden = false; box.innerHTML = `<div class="suggestion">Searching Bengaluru places…</div>`;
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
      const selected = {lat, lon, name: p.name || p.stop_name || p.label || p.place_name || query};
      input.value = selected.name; $(`#clear-${kind}`).hidden = false; box.hidden = true;
      if (kind === "source") { locationPoint = selected; sourceName = selected.name; $("#location-status").textContent = `Starting from ${sourceName}. Search text was sent to Reclaim City; coordinates stay in this browser unless you confirm a trip plan.`; }
      else { destination = selected; $("#results-caption").textContent = `Next, we’ll find boarding stops near ${sourceName || "you"} and drop-off stops around ${destination.name}.`; }
    }));
  } catch (error) { box.innerHTML = `<div class="suggestion">Destination search is temporarily unavailable. Try again in a moment.</div>`; }
}
function hideSuggestions() { $("#destination-results").hidden = true; $("#source-results").hidden = true; }

function findNearby() {
  if (!destination) { $("#destination-input").focus(); $("#location-status").textContent = "Choose a destination from the suggestions first."; return; }
  if (locationPoint) { showNearbyStops(); return; }
  $("#location-status").textContent = "Choose a source place or tap Use my current location.";
  $("#source-input").focus();
}
function useCurrentLocation() {
  if (!navigator.geolocation) { $("#location-status").textContent = "Location isn’t available in this browser. Enable browser location and try again."; return; }
  $("#location-status").textContent = "Getting your location… it stays on this device for the nearby-stop comparison.";
  navigator.geolocation.getCurrentPosition(position => {
    locationPoint = {lat:position.coords.latitude, lon:position.coords.longitude}; sourceName = "Current location"; $("#source-input").value = sourceName; $("#clear-source").hidden = false;
    $("#location-status").textContent = "Current location selected. Coordinates stay on this device for station distances.";
    if (destination) showNearbyStops();
  }, error => { $("#location-status").textContent = error.code === 1 ? "Location permission was declined. Enable it in browser settings or search for a source place." : "Couldn’t get your location. Check GPS or search for a source place."; }, {enableHighAccuracy:true, timeout:12000, maximumAge:60000});
}
function showNearbyStops() {
    if (!data?.stops?.length) { $("#origin-stops").innerHTML = empty("Transit stop data is loading. Please try again shortly."); $("#destination-stops").innerHTML = empty("Transit stop data is loading. Please try again shortly."); return; }
    $("#mode-filters").hidden = false;
    $("#plan-journey-wrap").hidden = false;
    renderStationCards();
}
function renderStationCards() {
  if (!destination || !locationPoint || !data) return;
  const stops = data.stops.map(stop => ({...stop, destinationDistance:distance(destination.lat,destination.lon,stop.lat,stop.lon), userDistance:distance(locationPoint.lat,locationPoint.lon,stop.lat,stop.lon)})).filter(s => modeFilter === "all" || s.mode === modeFilter);
  const originStops = stops.filter(s => s.userDistance <= 2200).sort((a,b) => a.userDistance-b.userDistance).slice(0,9);
  const destinationStops = stops.filter(s => s.destinationDistance <= 2200).sort((a,b) => a.destinationDistance-b.destinationDistance).slice(0,9);
  $("#results-caption").textContent = `Boarding options are ordered from your location; drop-off options are ordered from ${destination.name}. Distances are straight-line estimates.`;
  $("#destination-stop-label").textContent = `Stops closest to ${destination.name}`;
  renderStopGroup("#origin-stops", originStops, "userDistance", "From you", "near your location");
  renderStopGroup("#destination-stops", destinationStops, "destinationDistance", "From destination", "near your destination");
}
function renderStopGroup(selector, stops, distanceKey, distanceName, context) {
  const root = $(selector);
  root.innerHTML = stops.length ? stops.map((stop, i) => `<article class="station-card" tabindex="0" role="button"><div class="card-head"><span class="mode-icon ${stop.mode === "metro" ? "metro-icon" : "bus-icon"}">${stop.mode === "metro" ? "M" : "B"}</span><div><h3>${escapeHtml(stop.name)}</h3><small>${stop.mode === "metro" ? "NAMMA METRO" : "BMTC BUS STOP"} · ${fmt.format(stop.routes_count || 0)} routes in feed</small></div></div><div class="card-distances single-distance"><div><span class="distance-label">${distanceName}</span><b class="distance-value">${distanceLabel(stop[distanceKey])}</b></div><div><span class="distance-label">Approx. walk</span><b class="distance-value">${Math.max(1,Math.round(stop[distanceKey]/75))} min</b></div></div><div class="card-footer"><span>${context}</span><strong>SHOW ON MAP →</strong></div></article>`).join("") : empty("No stops in this mode found within 2.2 km. Try another mode or destination.");
  root.querySelectorAll(".station-card").forEach((card, i) => { card.addEventListener("click", () => selectStop(stops[i])); card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") selectStop(stops[i]); }); });
}
function selectStop(stop) {
  chosenStop = stop; $("#trip-section").hidden = false; $("#selected-title").textContent = stop.name;
  $("#selected-subtitle").textContent = `${stop.mode === "metro" ? "Namma Metro station" : "BMTC bus stop"} · ${distanceLabel(stop.userDistance)} from you · ${distanceLabel(stop.destinationDistance)} from destination`;
  const link = new URL("https://www.google.com/maps/dir/"); link.searchParams.set("api", "1"); link.searchParams.set("origin", `${locationPoint.lat},${locationPoint.lon}`); link.searchParams.set("destination", `${stop.lat},${stop.lon}`); link.searchParams.set("travelmode", "transit"); $("#google-directions").href = link.href;
  $("#trip-advice").querySelector("p").textContent = stop.mode === "metro" ? "This is a nearby station option. Open Google Maps for a transit route; this project’s timetable API does not provide complete metro trip planning." : "This is a nearby BMTC stop. Use Plan BMTC trip above to get a suggested boarding stop, bus route and destination-side drop-off stop.";
  $("#route-result").innerHTML = ""; renderMap(stop); $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"});
}
function renderMap(stop) {
  if (!window.L) return;
  if (!map) { map = L.map("transit-map", {scrollWheelZoom:false}).setView([stop.lat,stop.lon],14); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map); mapMarkers = L.layerGroup().addTo(map); }
  mapMarkers.clearLayers(); const user = L.circleMarker([locationPoint.lat,locationPoint.lon],{radius:7,color:"#fff",weight:2,fillColor:"#1671d1",fillOpacity:1}).bindPopup("Your current location"); const station = L.marker([stop.lat,stop.lon]).bindPopup(`<b>${escapeHtml(stop.name)}</b><br>${stop.mode === "metro" ? "Namma Metro" : stop.mode === "destination" ? "Destination" : "BMTC"}`); const line = L.polyline([[locationPoint.lat,locationPoint.lon],[stop.lat,stop.lon]],{color:"#087e55",weight:3,dashArray:"7 7",opacity:.75}); mapMarkers.addLayer(user);mapMarkers.addLayer(station);mapMarkers.addLayer(line);map.fitBounds(L.latLngBounds([[locationPoint.lat,locationPoint.lon],[stop.lat,stop.lon]]).pad(.28));setTimeout(()=>map.invalidateSize(),150);
}
async function planBusTrip() {
  if (!locationPoint || !destination) return;
  const confirmed = window.confirm("To plan this BMTC trip, your selected source coordinates and destination coordinates will be sent to Reclaim City’s transit API. Continue?");
  if (!confirmed) return;
  $("#trip-section").hidden = false; $("#selected-title").textContent = `To ${destination.name}`;
  $("#selected-subtitle").textContent = "Suggested bus boarding and destination-side drop-off stops";
  $("#trip-advice").querySelector("p").textContent = "The schedule planner is checking which nearby stop to board at, which bus to take and where to get off.";
  const destinationPin = {lat:destination.lat,lon:destination.lon,name:destination.name,mode:"destination"}; renderMap(destinationPin);
  const mapLink = new URL("https://www.google.com/maps/dir/"); mapLink.searchParams.set("api", "1"); mapLink.searchParams.set("origin", `${locationPoint.lat},${locationPoint.lon}`); mapLink.searchParams.set("destination", `${destination.lat},${destination.lon}`); mapLink.searchParams.set("travelmode", "transit"); $("#google-directions").href = mapLink.href;
  $("#navigation-stages").hidden = true; $("#ride-stage").hidden = true;
  $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"});
  const result = $("#route-result"); result.innerHTML = `<div class="advice-card">Checking the scheduled BMTC options…</div>`;
  const from = `${locationPoint.lat},${locationPoint.lon}`, to = `${destination.lat},${destination.lon}`;
  try {
    const response = await fetch(`${API}/transit/v1/plan?system=bmtc&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&time=now`);
    if (!response.ok) throw new Error("Planner request failed"); const plan = await response.json();
    const option = plan.best || plan.options?.[0] || plan.itinerary || plan;
    const total = option.total_min ?? option.total_minutes ?? option.duration_min;
    const legs = option.legs || option.itinerary?.legs || [];
    const transitLeg = legs.find(leg => leg.bus || /bus|transit/i.test(leg.mode || leg.type || ""));
    const legsHtml = legs.length ? legs.map(leg => { const bus = Boolean(leg.bus) || /bus|transit/i.test(leg.mode || leg.type || ""); if (leg.role) return `<div class="route-leg"><b>${leg.role === "access" ? "Walk to the bus stop" : leg.role === "egress" ? "Walk to destination" : "Walk between stops"}</b><small>About ${fmt.format(leg.walk_m || 0)} m · ${fmt.format(leg.walk_min || 1)} min</small></div>`; return `<div class="route-leg"><b>${escapeHtml(bus ? `BMTC ${leg.bus || leg.route_short_name || "bus"}` : leg.mode || "Walk")}</b><small>${escapeHtml(leg.board || leg.from_stop_name || "Your location")} → ${escapeHtml(leg.alight || leg.to_stop_name || "Selected stop")}${bus && leg.board_at ? ` · board at ${escapeHtml(leg.board_at)}` : ""}${bus && leg.arrive_at ? ` · arrive ${escapeHtml(leg.arrive_at)}` : ""}${leg.ride_min ? ` · ${leg.ride_min} min` : ""}</small></div>`; }).join("") : `<div class="route-leg"><b>${escapeHtml(option.summary || "Scheduled itinerary found")}</b><small>${fmt.format(option.changes ?? 0)} transfers · planned timetable</small></div>`;
    result.innerHTML = `<div class="route-summary"><div><div class="eyebrow">SCHEDULED BMTC ITINERARY</div><small>${escapeHtml(option.label || plan.label || "Best available option")}</small></div><b class="route-time">${Number.isFinite(Number(total)) ? `${Math.round(total)} min` : "Route ready"}</b></div><div class="route-legs">${legsHtml}</div><p style="font-size:10px;color:#687168;margin:13px 0 0">Check the bus route, boarding stop and drop-off stop above. This is a timetable suggestion; actual arrivals can vary.</p>`;
    if (transitLeg?.board && transitLeg?.alight) {
      const pickup = transitLeg.board, drop = transitLeg.alight;
      $("#pickup-stop-name").textContent = `${pickup} · board ${transitLeg.bus || "your scheduled BMTC bus"}`;
      const pickupLink = new URL("https://www.google.com/maps/dir/"); pickupLink.searchParams.set("api", "1"); pickupLink.searchParams.set("origin", `${locationPoint.lat},${locationPoint.lon}`); pickupLink.searchParams.set("destination", pickup); pickupLink.searchParams.set("travelmode", "walking"); $("#pickup-link").href = pickupLink.href;
      const transitLink = new URL("https://www.google.com/maps/dir/"); transitLink.searchParams.set("api", "1"); transitLink.searchParams.set("origin", pickup); transitLink.searchParams.set("destination", drop); transitLink.searchParams.set("travelmode", "transit"); $("#transit-link").href = transitLink.href;
      $("#ride-stage-detail").textContent = `Take ${transitLeg.bus || "the suggested BMTC bus"} from ${pickup} and get off at ${drop}${transitLeg.arrive_at ? ` (scheduled around ${transitLeg.arrive_at})` : ""}.`;
      $("#navigation-stages").hidden = false; $("#pickup-stage").hidden = false; $("#pickup-stage").classList.add("active"); $("#ride-stage").classList.remove("active");
    } else {
      $("#trip-advice").querySelector("p").textContent = "No BMTC bus leg was returned for this time. Open full transit directions in Google Maps to compare bus and metro options.";
      $("#navigation-stages").hidden = true;
    }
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
