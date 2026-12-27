# Namma Route · Bengaluru Transit Planner

Namma Route is a portfolio data engineering project for Bengaluru public transport. It combines a daily GTFS pipeline with a source-to-destination journey flow: choose where you’re starting and going, compare nearby BMTC stops and Namma Metro stations, then follow pickup and transit guidance in stages.

**Live dashboard:** https://suyogssk.github.io/bengaluru-transit-analytics/  
**Data source:** [Bengaluru bus and metro feeds](https://reclaim.city/bengaluru/)  
**Transit API:** [Reclaim City API documentation](https://api.reclaim.city/docs/)

## What the app does

- Searches Bengaluru landmarks and transit places from the Reclaim City transit API.
- Lets the rider choose a source place or use the browser’s current location, then choose a destination.
- Shows nearby boarding options around the source and drop-off options around the destination. Distances are straight-line estimates; approximate walking minutes are not a pedestrian route.
- Offers an optional BMTC timetable trip plan from source to destination. It compares scheduled options, names the boarding stop, bus route and drop-off stop, and draws the published stop sequence on the map. It also checks near-term departures and whether the live feed reports buses at pickup. Coordinates are sent to the Reclaim City API only after the user confirms.
- Provides staged Google Maps guidance: walk to pickup first, then open the transit leg from pickup to drop-off after confirming arrival.
- Metro mode pairs the nearest Namma Metro stations and opens a separate transit leg in Google Maps; Google Maps checks lines and transfers.
- Displays a map when a stop is selected. Google Maps can provide full transit directions in a new tab.
- Shows current city-level BMTC bus speeds alongside typical speeds by hour, plus published metro timetable coverage.
- Explains data quality, schedule and live-data limitations in the interface.

The BMTC planner is schedule-based, so actual arrivals can differ. Live departure predictions are only available near the current time and can be absent. It does not predict passenger crowding. Metro station pairing is based on proximity and is not a computed Namma Metro itinerary. Bus traffic is a city-wide indicator and does not predict a specific route’s travel time.

## Architecture

```mermaid
flowchart LR
  A[BMTC GTFS ZIP] --> D[Python ingestion]
  B[Namma Metro GTFS ZIP] --> D
  D --> E[DuckDB staging tables]
  E --> F[Service date and quality checks]
  F --> G[Route, stop, and hourly aggregates]
  G --> H[summary.json]
  H --> I[GitHub Pages app]
  I --> J[Reclaim City API: place search, BMTC planner, city bus speeds]
  I --> K[Browser GPS: local distance calculation]
  L[GitHub Actions] --> D
```

## Data pipeline

The pipeline downloads current BMTC and Namma Metro GTFS feeds, reads routes, trips, stop times, stops, and service calendars into DuckDB, applies calendar rules for a selected service date, checks feed relationships, then writes compact JSON for the browser. Raw feed archives remain in the temporary build runner workspace.

GTFS describes scheduled service. Trip template counts are not actual vehicle runs, arrivals, or ridership. The pipeline does not expand `frequencies.txt` into estimated runs. Feed snapshots can change over time; the dashboard records its service date and build time.

## Privacy and attribution

Destination query text is sent to Reclaim City for place search. GPS coordinates are used locally for stop distances. They are sent to Reclaim City only after the user confirms the BMTC planner request; opening Google Maps shares the coordinates in its directions link with Google. Map tile requests reveal the visible map area to OpenStreetMap tile servers.

Observed BMTC bus speed data is credited to BMTC and Reclaim City under CC BY 4.0. Feed files are distributed by [Reclaim City](https://reclaim.city/bengaluru/); consult its catalog for feed licensing and source details. Map tiles © OpenStreetMap contributors.

## Run locally

Requires Python 3.10 or newer.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python pipeline/build_dashboard_data.py --date 2026-12-28
python -m http.server 8000 --directory site
```

Open `http://localhost:8000`. Omit `--date` to use the current date in India.

## GitHub Actions and hosting

The workflow builds and publishes the static site through GitHub Pages on pushes to `main`, weekly, or when manually started from **Actions → Build Bengaluru transit dashboard → Run workflow**. The static hosting and browser APIs used here have free public tiers; external API availability is subject to each provider’s current service terms.

## Stack

Python · DuckDB · GTFS · GitHub Actions · GitHub Pages · HTML · CSS · JavaScript · Leaflet
