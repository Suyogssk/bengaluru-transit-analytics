# RoutePulse · Bengaluru Transit Analytics

RoutePulse is a batch data engineering project for Bengaluru's scheduled public transport. It ingests bus and metro GTFS feeds, resolves service calendars for a selected day, validates relationships between trips, routes, stops, and stop times, then publishes a compact analytics payload to a static dashboard.

**Live dashboard:** https://suyogssk.github.io/bengaluru-transit-analytics/  
**Data source:** [Bengaluru bus and metro feeds](https://reclaim.city/bengaluru/)  
**Official city context:** [DULT Karnataka transport data portal](https://tdh.dult-karnataka.com)

## Architecture

```mermaid
flowchart LR
  A[BMTC GTFS ZIP] --> D[Python ingestion]
  B[Namma Metro GTFS ZIP] --> D
  D --> E[DuckDB staging tables]
  E --> F[Service-date and quality checks]
  F --> G[Route, stop, and departure aggregates]
  G --> H[summary.json]
  H --> I[Static dashboard]
  J[GitHub Actions] --> D
  J --> I
```

## Pipeline

1. Downloads the current Bengaluru BMTC and Namma Metro GTFS feeds.
2. Reads `routes`, `trips`, `stop_times`, `stops`, and service calendars into DuckDB.
3. Applies `calendar.txt` weekday/date ranges and `calendar_dates.txt` exceptions for the selected service date.
4. Builds feed-level counts, routes with the most scheduled trip templates, and first departure template counts by hour.
5. Exports active stop coordinates for the browser map and checks trip-to-route and stop-time-to-stop references.
6. Publishes aggregate JSON and the static dashboard through GitHub Pages. Raw GTFS files remain in the temporary runner workspace.

### Important interpretation

GTFS describes scheduled service. These counts are **not live bus positions, actual arrivals, or passenger ridership**. The pipeline does not expand `frequencies.txt` into estimated vehicle runs, so the chart counts scheduled trip templates. Feed snapshots can change; the dashboard records the selected service date and generation time.

## Dashboard filters

- Choose BMTC bus, Namma Metro, or both.
- Search by route code, route name, or destination text.
- Limit results to an hour window, such as morning or evening peak.
- Review routes with scheduled trip-template starts in that window; reset filters or load more matches as needed.

The hourly chart follows the selected network and route search. The time-window result counts templates whose first scheduled departure falls within that window.

## Map and traffic features

- The map plots scheduled bus and metro stops and overlays observed BMTC bus-road speeds.
- **Use my location** asks the browser for GPS permission, then calculates the three nearest stops and an approximate walk time locally. Distance is straight-line; walk time uses a simple 4.5 km/h estimate, not a pedestrian route.
- The traffic outlook compares the latest city median BMTC speed with the typical speed by hour over the past seven days. It highlights the fastest typical hour that also has scheduled bus service.
- Metro gets a separate timetable-template summary because road speed does not measure train conditions. It does not claim crowding or live train locations.

GPS coordinates are not sent to the traffic API. Traffic calls are city-wide. OpenStreetMap tile requests do expose the visible map area to the tile service. Observed BMTC speed data is served by [reclaim.city](https://api.reclaim.city/docs/) under CC BY 4.0, with attribution shown in the dashboard.

## Run locally

Requires Python 3.10 or newer.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python pipeline/build_dashboard_data.py --date 2026-12-28
python -m http.server 8000 --directory site
```

Open `http://localhost:8000`. Omit `--date` to use the current date in India. The selected date should fall within each feed's service calendar for that feed to contribute active trips.

To run with Docker:

```bash
docker build -t routepulse .
docker run --rm -e SERVICE_DATE=2026-12-28 -v "$PWD/site:/project/site" routepulse
```

## GitHub Actions

The pipeline runs when code changes, weekly, or manually from **Actions → Build Bengaluru transit dashboard → Run workflow**. A service date can be entered as `YYYY-MM-DD`; leave it blank to use today's date in India. The workflow refreshes the feeds, builds the aggregate, and deploys the Pages artifact.

## Sources and attribution

Feed files are distributed by [reclaim.city](https://reclaim.city/bengaluru/) and the catalog identifies the Bengaluru bus and metro feeds as ODbL. The catalog describes BMTC data built from a public scheduler and metro data based on operator timetables with OpenStreetMap station and track data. Cite reclaim.city and the underlying sources when reusing the feed; see the feed page for current details and terms. The public agencies have also discussed open GTFS data through Bengaluru's [Enroute mobility initiative](https://www.mbrdi.co.in/assets/docs/Open%20Data%20Fuels%20Bengaluru%E2%80%99s%20First-Ever%20End-to-End%20Public%20Transport%20App%20Solutions.pdf).

## Stack

Python · DuckDB · GTFS · GitHub Actions · GitHub Pages · HTML/CSS/JavaScript

