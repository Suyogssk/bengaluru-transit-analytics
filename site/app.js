const API = "https://api.reclaim.city";
const $ = selector => document.querySelector(selector);
const fmt = new Intl.NumberFormat("en-IN");
let data, destination = null, locationPoint = null, sourceName = "", chosenStop = null, map, mapMarkers, modeFilter = "all", suggestTimers = {};

fetch("data/summary.json").then(r => { if (!r.ok) throw new Error("Project data is still loading."); return r.json(); }).then(d => { data = d; renderProjectStats(d); renderMetroOutlook(d); loadTrafficOutlook(); }).catch(() => { $("#project-stats").innerHTML = `<div class="stat"><b>Data unavailable</b><span>Refresh after the dashboard build completes.</span></div>`; });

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
$("#plan-trip").addEventListener("click", () => modeFilter === "metro" ? planMetroJourney() : planBusTrip());
$("#confirm-pickup").addEventListener("click", () => { $("#ride-stage").hidden = false; $("#pickup-stage").classList.remove("active"); $("#ride-stage").classList.add("active"); $("#ride-stage").scrollIntoView({behavior:"smooth",block:"nearest"}); });
$("#mode-filters").addEventListener("click", e => { const b = e.target.closest("button[data-mode]"); if (!b) return; modeFilter = b.dataset.mode; $("#mode-filters").querySelectorAll("button").forEach(x => x.classList.toggle("selected", x === b)); renderStationCards(); });
setInterval(loadTrafficOutlook, 120000);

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
  $("#origin-stop-label").textContent = `Closest stops to ${sourceName || "your selected source"}`;
  $("#destination-stop-label").textContent = `Stops closest to ${destination.name}`;
  if (modeFilter === "metro") {
    $("#plan-journey-title").textContent = "Prefer Namma Metro?";
    $("#plan-journey-detail").textContent = "We’ll pair the nearest metro stations and stage the Google Maps directions.";
    $("#plan-trip").innerHTML = "Plan metro journey <span>→</span>";
  } else {
    $("#plan-journey-title").textContent = "Want exact BMTC boarding and drop-off stops?";
    $("#plan-journey-detail").textContent = "The schedule planner checks a bus from your source to your destination.";
    $("#plan-trip").innerHTML = "Plan BMTC journey <span>→</span>";
  }
  renderStopGroup("#origin-stops", originStops, "userDistance", "From you", "near your location");
  renderStopGroup("#destination-stops", destinationStops, "destinationDistance", "From destination", "near your destination");
}
function renderStopGroup(selector, stops, distanceKey, distanceName, context) {
  const root = $(selector);
  root.innerHTML = stops.length ? stops.map((stop, i) => `<article class="station-card" tabindex="0" role="button"><div class="card-head"><span class="mode-icon ${stop.mode === "metro" ? "metro-icon" : "bus-icon"}">${stop.mode === "metro" ? "M" : "B"}</span><div><h3>${escapeHtml(stop.name)}</h3><small>${stop.mode === "metro" ? "NAMMA METRO" : "BMTC BUS STOP"} · ${fmt.format(stop.routes_count || 0)} routes in feed</small></div></div><div class="card-distances single-distance"><div><span class="distance-label">${distanceName}</span><b class="distance-value">${distanceLabel(stop[distanceKey])}</b></div><div><span class="distance-label">Approx. walk</span><b class="distance-value">${Math.max(1,Math.round(stop[distanceKey]/75))} min</b></div></div><div class="card-footer"><span>${context}</span><strong>SHOW ON MAP →</strong></div></article>`).join("") : empty("No stops in this mode found within 2.2 km. Try another mode or destination.");
  const side = selector === "#origin-stops" ? "pickup" : "drop";
  root.querySelectorAll(".station-card").forEach((card, i) => { card.addEventListener("click", () => selectStop(stops[i], side)); card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") selectStop(stops[i], side); }); });
}
function selectStop(stop, side) {
  chosenStop = stop; $("#trip-section").hidden = false;
  const anchor = side === "pickup" ? locationPoint : destination;
  const anchorName = side === "pickup" ? sourceName : destination.name;
  $("#selected-title").textContent = side === "pickup" ? `Pickup option: ${stop.name}` : `Drop-off option: ${stop.name}`;
  $("#selected-subtitle").textContent = `${stop.mode === "metro" ? "Namma Metro station" : "BMTC bus stop"} · ${distanceLabel(stop[side === "pickup" ? "userDistance" : "destinationDistance"])} from ${side === "pickup" ? "your start" : "your destination"}`;
  const link = new URL("https://www.google.com/maps/dir/"); link.searchParams.set("api", "1"); link.searchParams.set("origin", `${anchor.lat},${anchor.lon}`); link.searchParams.set("destination", `${stop.lat},${stop.lon}`); link.searchParams.set("travelmode", "walking"); $("#google-directions").href = link.href; $("#google-directions").textContent = side === "pickup" ? "Walk from your start to this pickup stop ↗" : "Walk from this stop to your destination ↗";
  $("#trip-advice").querySelector("p").textContent = stop.mode === "metro" ? "This is a nearby station option. Choose Metro above to pair it with a destination-side station and open the transit leg." : "This is a nearby BMTC option. Plan BMTC journey above to check the route’s actual boarding and drop-off stops.";
  $("#route-result").innerHTML = ""; $("#navigation-stages").hidden = true; $("#legend-pickup").hidden = true; $("#legend-drop").hidden = true; renderMap(stop,anchor,anchorName); $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"});
}
function renderMap(stop, anchor=locationPoint, anchorName=sourceName) {
  if (!window.L) return;
  if (!map) { map = L.map("transit-map", {scrollWheelZoom:false}).setView([stop.lat,stop.lon],14); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map); mapMarkers = L.layerGroup().addTo(map); }
  mapMarkers.clearLayers(); $("#legend-pickup").hidden = true; $("#legend-drop").hidden = true;
  const start = L.circleMarker([anchor.lat,anchor.lon],{radius:7,color:"#fff",weight:2,fillColor:"#1671d1",fillOpacity:1}).bindPopup(`Start: ${escapeHtml(anchorName || "selected source")}`);
  const selected = L.marker([stop.lat,stop.lon]).bindPopup(`<b>${escapeHtml(stop.name)}</b><br>${stop.mode === "metro" ? "Namma Metro" : stop.mode === "destination" ? "Destination" : "BMTC"}`);
  const line = L.polyline([[anchor.lat,anchor.lon],[stop.lat,stop.lon]],{color:"#9aa69a",weight:3,dashArray:"6 7",opacity:.75});
  mapMarkers.addLayer(start);mapMarkers.addLayer(selected);mapMarkers.addLayer(line);map.fitBounds(L.latLngBounds([[anchor.lat,anchor.lon],[stop.lat,stop.lon]]).pad(.28));$("#map-note").textContent = "Direct line for orientation only. Google Maps provides street and transit navigation.";setTimeout(()=>map.invalidateSize(),150);
}
function renderJourneyMap(pickup, drop, routeSegments = [], transport = "") {
  if (!window.L) return;
  const destinationPin = destination;
  if (!map) { map = L.map("transit-map", {scrollWheelZoom:false}).setView([locationPoint.lat,locationPoint.lon],13); L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map); mapMarkers = L.layerGroup().addTo(map); }
  mapMarkers.clearLayers();
  const pin = (point, color, label) => L.circleMarker([point.lat,point.lon],{radius:8,color:"#fff",weight:2,fillColor:color,fillOpacity:1}).bindPopup(`<b>${escapeHtml(label)}</b><br>${escapeHtml(point.name)}`);
  const start = {lat:locationPoint.lat,lon:locationPoint.lon,name:sourceName || "Starting point"};
  const end = {lat:destinationPin.lat,lon:destinationPin.lon,name:destinationPin.name};
  const valid = point => Number.isFinite(Number(point?.lat)) && Number.isFinite(Number(point?.lon));
  const points = [[start.lat,start.lon],[end.lat,end.lon]];
  mapMarkers.addLayer(pin(start,"#1671d1","Start")); mapMarkers.addLayer(pin(end,"#7351a6","Destination"));
  if (valid(pickup)) { mapMarkers.addLayer(pin(pickup,"#087e55","Pickup stop")); points.push([pickup.lat,pickup.lon]); mapMarkers.addLayer(L.polyline([[start.lat,start.lon],[pickup.lat,pickup.lon]],{color:"#087e55",weight:3,dashArray:"5 7",opacity:.8})); }
  if (valid(drop)) { mapMarkers.addLayer(pin(drop,"#d77a32","Drop-off stop")); points.push([drop.lat,drop.lon]); }
  const segments = Array.isArray(routeSegments[0]) ? routeSegments : routeSegments.length ? [routeSegments] : [];
  for (const segment of segments) { const ridePoints = segment.filter(valid).map(s=>[s.lat,s.lon]); if (ridePoints.length > 1) mapMarkers.addLayer(L.polyline(ridePoints,{color:"#7351a6",weight:4,opacity:.86})); }
  if (!segments.length && valid(pickup)&&valid(drop)) mapMarkers.addLayer(L.polyline([[pickup.lat,pickup.lon],[drop.lat,drop.lon]],{color:"#7351a6",weight:4,opacity:.86}));
  if (valid(drop)) mapMarkers.addLayer(L.polyline([[drop.lat,drop.lon],[end.lat,end.lon]],{color:"#d77a32",weight:3,dashArray:"5 7",opacity:.8}));
  const hasPublishedStops = segments.some(segment=>segment.length>1);
  map.fitBounds(L.latLngBounds(points).pad(.22)); $("#legend-pickup").hidden = !valid(pickup); $("#legend-drop").hidden = !valid(drop); $("#map-note").textContent = hasPublishedStops ? "Solid lines join published BMTC stops; dashed lines are direct access estimates. Use Google Maps for street directions." : transport === "metro" ? "Station pair is proximity-based; the line is not a metro track. Google Maps checks the transit route." : "Stop sequence is suggested; dashed access lines are direct estimates. Use Google Maps for navigation."; setTimeout(()=>map.invalidateSize(),150);
}
async function getRouteSegment(leg) {
  if (!leg?.bus) return null;
  try {
    const response = await fetch(`${API}/transit/v1/route?system=bmtc&route=${encodeURIComponent(leg.bus)}`);
    if (!response.ok) return null;
    const info = await response.json();
    for (const direction of (info.directions || [])) {
      const stops = direction.stops || [];
      let fromIndex = stops.findIndex(s => s.id === leg.board_stop_id), toIndex = stops.findIndex(s => s.id === leg.alight_stop_id);
      if (fromIndex < 0) fromIndex = stops.findIndex(s => normalized(s.name) === normalized(leg.board));
      if (toIndex < 0) toIndex = stops.findIndex(s => normalized(s.name) === normalized(leg.alight));
      if (fromIndex >= 0 && toIndex >= fromIndex) return {pickup:stops[fromIndex],drop:stops[toIndex],stops:stops.slice(fromIndex,toIndex+1)};
    }
    return null;
  } catch { return null; }
}
function normalized(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9]/g,""); }
async function planBusTrip() {
  if (!locationPoint || !destination) return;
  const confirmed = window.confirm("To plan this BMTC trip, your selected source coordinates and destination coordinates will be sent to Reclaim City’s transit API. Continue?");
  if (!confirmed) return;
  $("#trip-section").hidden = false; $("#selected-title").textContent = `To ${destination.name}`;
  $("#selected-subtitle").textContent = "Suggested bus boarding and destination-side drop-off stops";
  $("#trip-advice").querySelector("p").textContent = "The schedule planner is checking which nearby stop to board at, which bus to take and where to get off.";
  const destinationPin = {lat:destination.lat,lon:destination.lon,name:destination.name,mode:"destination"}; renderMap(destinationPin);
  const mapLink = new URL("https://www.google.com/maps/dir/"); mapLink.searchParams.set("api", "1"); mapLink.searchParams.set("origin", `${locationPoint.lat},${locationPoint.lon}`); mapLink.searchParams.set("destination", `${destination.lat},${destination.lon}`); mapLink.searchParams.set("travelmode", "transit"); $("#google-directions").href = mapLink.href; $("#google-directions").textContent = "Open full transit directions in Google Maps ↗";
  $("#navigation-stages").hidden = true; $("#ride-stage").hidden = true;
  $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"});
  const result = $("#route-result"); result.innerHTML = `<div class="advice-card">Checking the scheduled BMTC options…</div>`;
  const from = `${locationPoint.lat},${locationPoint.lon}`, to = `${destination.lat},${destination.lon}`;
  try {
    const response = await fetch(`${API}/transit/v1/plan?system=bmtc&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&time=now`);
    if (!response.ok) throw new Error("Planner request failed"); const plan = await response.json();
    const options = Array.isArray(plan.options) && plan.options.length ? plan.options.slice(0,3) : [plan.best || plan.itinerary || plan];
    result.innerHTML = `<div class="eyebrow">SCHEDULED BMTC OPTIONS</div><div class="route-choice-list">${options.map((option,index)=>`<button class="route-choice ${index===0?"selected":""}" data-option="${index}"><b>${escapeHtml(option.label || (index===0?"Best option":`Option ${index+1}`))}</b><strong>${Number.isFinite(Number(option.total_min))?`${Math.round(option.total_min)} min`:"Route"}</strong><small>${option.leave?`Leaves ${escapeHtml(option.leave)}`:""}${option.arrive?` · arrives ${escapeHtml(option.arrive)}`:""}${Number.isFinite(Number(option.changes))?` · ${option.changes} transfers`:""}</small></button>`).join("")}</div><div id="route-detail"></div>`;
    result.querySelectorAll(".route-choice").forEach(button=>button.addEventListener("click",()=>{result.querySelectorAll(".route-choice").forEach(choice=>choice.classList.toggle("selected",choice===button));showBusItinerary(options[Number(button.dataset.option)],plan);}));
    await showBusItinerary(options[0],plan);
  } catch (error) { result.innerHTML = `<div class="advice-card"><b>Couldn’t get a BMTC itinerary right now.</b><p>Try the Google Maps transit directions below; the scheduled stop finder is still available.</p></div>`; }
}

async function showBusItinerary(option, plan) {
  const detail = $("#route-detail"); if (!detail) return;
  const legs = option.legs || option.itinerary?.legs || [];
  const transitLegs = legs.filter(leg => leg.bus || /bus|transit/i.test(leg.mode || leg.type || ""));
  const transitLeg = transitLegs[0], finalTransitLeg = transitLegs.at(-1);
  const legsHtml = legs.length ? legs.map(leg => { const bus = Boolean(leg.bus) || /bus|transit/i.test(leg.mode || leg.type || ""); if (leg.role) return `<div class="route-leg"><b>${leg.role === "access" ? "Walk to the bus stop" : leg.role === "egress" ? "Walk to destination" : "Walk between stops"}</b><small>About ${fmt.format(leg.walk_m || 0)} m · ${fmt.format(leg.walk_min || 1)} min</small></div>`; return `<div class="route-leg"><b>${escapeHtml(bus ? `BMTC ${leg.bus || leg.route_short_name || "bus"}` : leg.mode || "Walk")}</b><small>${escapeHtml(leg.board || leg.from_stop_name || "Your location")} → ${escapeHtml(leg.alight || leg.to_stop_name || "Selected stop")}${leg.towards ? ` · towards ${escapeHtml(leg.towards)}` : ""}${bus && leg.board_at ? ` · board at ${escapeHtml(leg.board_at)}` : ""}${bus && leg.arrive_at ? ` · arrive ${escapeHtml(leg.arrive_at)}` : ""}${leg.ride_min ? ` · ${leg.ride_min} min` : ""}</small></div>`; }).join("") : `<div class="route-leg"><b>${escapeHtml(option.summary || "Scheduled itinerary found")}</b><small>${fmt.format(option.changes ?? 0)} transfers · planned timetable</small></div>`;
  detail.innerHTML = `<div class="route-summary"><div><small>${option.leave?`Leave ${escapeHtml(option.leave)}`:"Scheduled departure"}${option.arrive?` · arrive ${escapeHtml(option.arrive)}`:""}</small></div><b class="route-time">${Number.isFinite(Number(option.total_min)) ? `${Math.round(option.total_min)} min` : "Route"}</b></div><div class="route-legs">${legsHtml}</div><div id="boarding-availability" class="availability-card">Checking departures at the pickup stop…</div><p class="route-footnote">Board at the named pickup stop, ride the listed bus, then get off at the named drop stop. Timetable suggestion; actual arrivals may vary.</p>`;
  if (transitLeg?.board && finalTransitLeg?.alight) {
    const segments = await Promise.all(transitLegs.map(getRouteSegment));
    const firstSegment = segments[0], finalSegment = segments.at(-1);
    const pickupPoint = firstSegment?.pickup || findFeedStop(transitLeg.board, locationPoint) || {name:transitLeg.board};
    const dropPoint = finalSegment?.drop || findFeedStop(finalTransitLeg.alight, destination) || {name:finalTransitLeg.alight};
    const rideName = transitLegs.map(leg=>leg.bus).filter(Boolean).join(" then ") || "the suggested BMTC buses";
    setupNavigationStages(pickupPoint,dropPoint,`BMTC ${transitLeg.bus || "bus"}`,rideName);
    renderJourneyMap(pickupPoint,dropPoint,segments.map(segment=>segment?.stops || []).filter(stops=>stops.length),"BMTC");
    await loadBoardingAvailability(transitLeg, detail);
  } else { $("#trip-advice").querySelector("p").textContent = "No BMTC bus leg was returned for this time. Open full transit directions in Google Maps to compare public transit options."; $("#navigation-stages").hidden = true; }
}

async function loadBoardingAvailability(leg, detailNode) {
  if (!leg.board_stop_id || !leg.bus) { const box = $("#boarding-availability"); if (box) box.textContent = "Live departure lookup is unavailable for this stop. Use the scheduled leave time above."; return; }
  try {
    const query = new URLSearchParams({system:"bmtc",stop:leg.board_stop_id,time:"now",window_min:"60",route:leg.bus});
    const response = await fetch(`${API}/transit/v1/departures?${query}`); if (!response.ok) throw new Error(); const departure = await response.json();
    if (!detailNode.isConnected) return;
    const box = $("#boarding-availability"); if (!box) return;
    const next = departure.timetable?.departures?.[0];
    const live = departure.live?.buses || [];
    const liveText = live.length ? `${fmt.format(live.length)} live bus${live.length === 1 ? "" : "es"} reported near this stop` : "No live bus prediction reported at this stop right now";
    box.innerHTML = `<b>Pickup stop availability</b><span>${escapeHtml(liveText)}${Number.isFinite(Number(departure.live?.feed_age_s)) ? ` · feed ${Math.max(0,Math.round(departure.live.feed_age_s/60))} min old` : ""}.</span>${next ? `<span>Next scheduled ${escapeHtml(leg.bus)}: <strong>${escapeHtml(next.at)}</strong>${next.towards ? ` towards ${escapeHtml(next.towards)}` : ""}.</span>` : `<span>No ${escapeHtml(leg.bus)} departures are listed in the next hour.</span>`}`;
  } catch { if (detailNode.isConnected) { const box = $("#boarding-availability"); if (box) box.textContent = "Departure availability is temporarily unavailable; follow the scheduled leave time above."; } }
}

function findFeedStop(name, near) {
  if (!data?.stops) return null;
  const key = normalized(name);
  const matches = data.stops.filter(stop => stop.mode === "bus" && (normalized(stop.name) === key || normalized(stop.name).includes(key) || key.includes(normalized(stop.name))));
  matches.sort((a,b)=>distance(near.lat,near.lon,a.lat,a.lon)-distance(near.lat,near.lon,b.lat,b.lon));
  return matches[0] || null;
}
function setupNavigationStages(pickup, drop, mode, rideName) {
  const pointValue = point => Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lon)) ? `${point.lat},${point.lon}` : point.name;
  const pickupUrl = new URL("https://www.google.com/maps/dir/"); pickupUrl.searchParams.set("api","1"); pickupUrl.searchParams.set("origin",`${locationPoint.lat},${locationPoint.lon}`); pickupUrl.searchParams.set("destination",pointValue(pickup)); pickupUrl.searchParams.set("travelmode","walking"); $("#pickup-link").href = pickupUrl.href;
  const rideUrl = new URL("https://www.google.com/maps/dir/"); rideUrl.searchParams.set("api","1"); rideUrl.searchParams.set("origin",pointValue(pickup)); rideUrl.searchParams.set("destination",pointValue(drop)); rideUrl.searchParams.set("travelmode","transit"); $("#transit-link").href = rideUrl.href;
  $("#pickup-stop-name").textContent = `${pickup.name} · board ${mode}`;
  $("#ride-stage-detail").textContent = `Take ${rideName} from ${pickup.name} and get off at ${drop.name}. Google Maps will show transit guidance for this leg.`;
  $("#trip-advice").querySelector("p").textContent = `Start with the pickup stop below. After you board, tap the next step to open the ride from ${pickup.name} to ${drop.name}.`;
  $("#navigation-stages").hidden = false; $("#pickup-stage").hidden = false; $("#ride-stage").hidden = true; $("#pickup-stage").classList.add("active"); $("#ride-stage").classList.remove("active");
}
function planMetroJourney() {
  const metroStops = (data?.stops || []).filter(stop => stop.mode === "metro");
  if (!locationPoint || !destination || !metroStops.length) return;
  const pickup = [...metroStops].sort((a,b)=>distance(locationPoint.lat,locationPoint.lon,a.lat,a.lon)-distance(locationPoint.lat,locationPoint.lon,b.lat,b.lon))[0];
  const drop = [...metroStops].sort((a,b)=>distance(destination.lat,destination.lon,a.lat,a.lon)-distance(destination.lat,destination.lon,b.lat,b.lon))[0];
  const full = new URL("https://www.google.com/maps/dir/"); full.searchParams.set("api","1"); full.searchParams.set("origin",`${locationPoint.lat},${locationPoint.lon}`); full.searchParams.set("destination",`${destination.lat},${destination.lon}`); full.searchParams.set("travelmode","transit"); $("#google-directions").href = full.href; $("#google-directions").textContent = "Open full Namma Metro directions in Google Maps ↗";
  if (pickup.stop_id === drop.stop_id) { $("#trip-section").hidden = false; $("#navigation-stages").hidden = true; $("#selected-title").textContent = "Choose a longer metro journey"; $("#selected-subtitle").textContent = "The same station is closest to both selected points."; $("#route-result").innerHTML = `<p class="route-footnote">This destination is very close to your nearest station. Choose a different station card or open full Google Maps transit directions.</p>`; $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"}); return; }
  $("#trip-section").hidden = false; $("#selected-title").textContent = "Namma Metro journey";
  $("#selected-subtitle").textContent = `${sourceName} → ${destination.name} · station pair selected by proximity`;
  $("#trip-advice").querySelector("p").textContent = "First walk to your nearest station. When you reach it, open the transit leg to your destination-side station.";
  $("#route-result").innerHTML = `<div class="route-summary"><div><div class="eyebrow">SUGGESTED STATION PAIR</div><small>Nearest stations by straight-line distance</small></div><span class="live-badge">NAMMA METRO</span></div><div class="route-legs"><div class="route-leg"><b>Board at ${escapeHtml(pickup.name)}</b><small>${distanceLabel(distance(locationPoint.lat,locationPoint.lon,pickup.lat,pickup.lon))} from your source</small></div><div class="route-leg"><b>Get off at ${escapeHtml(drop.name)}</b><small>${distanceLabel(distance(destination.lat,destination.lon,drop.lat,drop.lon))} from your destination</small></div></div><p style="font-size:10px;color:#687168;margin:13px 0 0">Station pair is proximity-based. Google Maps checks the actual line, transfers and service before you travel.</p>`;
  setupNavigationStages(pickup,drop,"Namma Metro","Namma Metro"); renderJourneyMap(pickup,drop,[],"metro"); $("#trip-section").scrollIntoView({behavior:"smooth",block:"start"});
}

async function loadTrafficOutlook() {
  try {
    const response = await fetch(`${API}/traffic/v1/bengaluru/speeds/city`); if (!response.ok) throw new Error(); const t = await response.json();
    const now = Number(t.median_kmph_now), typical = t.median_kmph_by_hour || [], hour = new Date().getHours(), currentTypical = Number(typical[hour]);
    $("#bus-speed").textContent = Number.isFinite(now) ? `${now.toFixed(1)} km/h median` : "Speed unavailable";
    $("#bus-detail").textContent = Number.isFinite(currentTypical) ? `Typical at this hour: ${currentTypical.toFixed(1)} km/h. A city-level BMTC road signal, not a specific route prediction.` : "Observed BMTC bus speeds provide a city-level signal, not a specific route prediction.";
    const busRoutes = data?.routes?.filter(route=>route.mode==="bus") || [];
    const best = typical.map((v,h)=>({h,s:Number(v),service:busRoutes.reduce((sum,route)=>sum+(route.hourly?.[h]||0),0)})).filter(x=>Number.isFinite(x.s)&&x.s>0&&x.service>0).sort((a,b)=>b.s-a.s)[0];
    $("#bus-window").textContent = best ? `Smoother typical hour with scheduled buses: around ${String(best.h).padStart(2,"0")}:00` : "No traffic and schedule overlap is available to suggest an hour.";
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
