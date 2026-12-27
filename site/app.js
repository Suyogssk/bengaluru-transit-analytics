const fmt = new Intl.NumberFormat("en-US");
const money = n => "$" + new Intl.NumberFormat("en-US", {maximumFractionDigits:0}).format(n);

fetch("data/summary.json")
  .then(r => { if (!r.ok) throw new Error("Dashboard data is not available yet."); return r.json(); })
  .then(render)
  .catch(err => {
    document.querySelector("#kpis").innerHTML = `<div class="empty">${err.message} Run the batch pipeline to generate it.</div>`;
  });

function render(d) {
  document.querySelector("#data-month").textContent = d.month;
  document.querySelector("#period-label").textContent = d.month;
  document.querySelector("#generated-label").textContent = new Date(d.generated_at).toLocaleDateString("en-US", {year:"numeric",month:"short",day:"numeric",timeZone:"UTC"});
  const cards = [
    ["COMPLETED TRIPS", fmt.format(d.kpis.trips), "after quality filters"],
    ["RECORDED REVENUE", money(d.kpis.revenue), "metered trip total"],
    ["AVERAGE DISTANCE", `${d.kpis.avg_distance.toFixed(1)} mi`, `${d.kpis.avg_duration.toFixed(0)} min average ride`],
    ["CARD PAYMENTS", `${d.kpis.credit_card_share.toFixed(1)}%`, "share of cleaned trips"]
  ];
  document.querySelector("#kpis").innerHTML = cards.map(([a,b,c])=>`<article class="kpi"><div class="kpi-label">${a}</div><div class="kpi-value">${b}</div><div class="kpi-sub">${c}</div></article>`).join("");
  document.querySelector("#first-day").textContent = d.daily[0]?.day.slice(5) ?? "—";
  document.querySelector("#last-day").textContent = d.daily.at(-1)?.day.slice(5) ?? "—";
  drawBars(document.querySelector("#daily-chart"), d.daily.map(x=>x.trips), true);
  const hourMap = new Map(d.hourly.map(x=>[x.hour,x.trips]));
  drawBars(document.querySelector("#hourly-chart"), Array.from({length:24},(_,i)=>hourMap.get(i)||0), false);
  const max = Math.max(...d.zones.map(x=>x.trips),1);
  document.querySelector("#zones").innerHTML = d.zones.map((z,i)=>`<div class="zone-row"><span class="zone-rank">${String(i+1).padStart(2,"0")}</span><span class="zone-name">${escapeHtml(z.zone)}</span><div class="bar-track"><div class="bar-fill" style="width:${z.trips/max*100}%"></div></div><span class="zone-count">${fmt.format(z.trips)}</span></div>`).join("");
  const q=d.quality;
  document.querySelector("#quality").innerHTML = `<span>DATA QUALITY</span><span>SOURCE ROWS <b>${fmt.format(q.source_rows)}</b></span><span>ACCEPTED <b>${fmt.format(q.accepted_rows)}</b></span><span>FILTERED <b>${fmt.format(q.rejected_rows)}</b></span><span>INVALID FARE ROWS <b>${fmt.format(q.negative_amount_rows)}</b></span><span>MISSING PICKUP ZONE <b>${fmt.format(q.missing_pickup_zone_rows)}</b></span>`;
}

function drawBars(canvas, values, sparse) {
  const box=canvas.getBoundingClientRect(), dpr=window.devicePixelRatio||1;
  canvas.width=box.width*dpr; canvas.height=box.height*dpr;
  const ctx=canvas.getContext("2d");ctx.scale(dpr,dpr);
  const w=box.width,h=box.height,p={t:8,r:2,b:4,l:2}, innerW=w-p.l-p.r,innerH=h-p.t-p.b;
  const max=Math.max(...values,1), n=values.length, gap=sparse?4:3, bw=Math.max(1,(innerW-gap*(n-1))/n);
  const color=getComputedStyle(document.documentElement).getPropertyValue("--lime").trim();
  const muted="#333a32";
  values.forEach((v,i)=>{const bh=Math.max(2,v/max*innerH), x=p.l+i*(bw+gap), y=p.t+innerH-bh;ctx.fillStyle=i===values.indexOf(max)?color:muted;ctx.fillRect(x,y,bw,bh);});
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));}
