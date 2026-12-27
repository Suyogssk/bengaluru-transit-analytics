const fmt = new Intl.NumberFormat("en-IN");

fetch("data/summary.json")
  .then(r => { if (!r.ok) throw new Error("Dashboard data is not available yet."); return r.json(); })
  .then(render)
  .catch(err => { document.querySelector("#kpis").innerHTML = `<div class="empty">${err.message} Run the batch pipeline to generate it.</div>`; });

function render(d) {
  document.querySelector("#service-date").textContent = d.service_date;
  document.querySelector("#generated-label").textContent = new Date(d.generated_at).toLocaleString("en-IN", {dateStyle:"medium",timeStyle:"short",timeZone:"UTC"}) + " UTC";
  const cards = [
    ["ACTIVE ROUTES", fmt.format(d.kpis.routes), "with service on selected date"],
    ["STOPS IN FEEDS", fmt.format(d.kpis.stops), "listed bus + metro stops"],
    ["TRIP TEMPLATES", fmt.format(d.kpis.trip_templates), "scheduled, not actual runs"],
    ["ACTIVE SERVICE IDS", fmt.format(d.kpis.active_services), "calendar services in operation"]
  ];
  document.querySelector("#kpis").innerHTML = cards.map(([a,b,c])=>`<article class="kpi"><div class="kpi-label">${a}</div><div class="kpi-value">${b}</div><div class="kpi-sub">${c}</div></article>`).join("");
  drawBars(document.querySelector("#hourly-chart"), d.hourly.map(x=>x.departures));
  document.querySelector("#feeds").innerHTML = d.feeds.map(f=>`<div class="feed-card"><div class="feed-card-top"><strong>${escapeHtml(f.label)}</strong><span class="mode-pill ${f.mode}">${f.mode.toUpperCase()}</span></div><div class="feed-stats"><span><b>${fmt.format(f.routes)}</b> routes</span><span><b>${fmt.format(f.stops)}</b> stops</span></div><div class="feed-stats"><span><b>${fmt.format(f.trip_templates)}</b> templates</span><span><b>${fmt.format(f.service_ids)}</b> active IDs</span></div></div>`).join("");
  const max = Math.max(...d.routes_top.map(x=>x.templates),1);
  document.querySelector("#routes").innerHTML = d.routes_top.map((r,i)=>`<div class="zone-row"><span class="zone-rank">${String(i+1).padStart(2,"0")}</span><span class="zone-name"><b>${escapeHtml(r.route_name)}</b><small>${escapeHtml(r.route_long_name)}</small></span><div class="bar-track"><div class="bar-fill" style="width:${r.templates/max*100}%"></div></div><span class="zone-count">${fmt.format(r.templates)} trips</span><span class="mode-pill ${r.mode}">${r.mode.toUpperCase()}</span></div>`).join("");
  const q=d.quality;
  document.querySelector("#quality").innerHTML = `<span>QUALITY CHECKS</span><span>TRIPS WITHOUT ROUTE <b>${fmt.format(q.trip_templates_missing_route)}</b></span><span>STOP TIMES WITHOUT STOP <b>${fmt.format(q.stop_times_missing_stop)}</b></span><span>DUPLICATE ROUTE IDS <b>${fmt.format(q.duplicate_route_ids)}</b></span>`;
}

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
