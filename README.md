# TaxiScope · NYC Yellow Taxi Analytics

TaxiScope is a small, reproducible batch data engineering project built around the public NYC TLC yellow taxi trip records. It downloads one monthly Parquet file, applies documented quality rules in DuckDB, creates analytical aggregates, and publishes a lightweight dashboard through GitHub Pages.

**Live dashboard:** https://suyogssk.github.io/nyc-taxi-analytics/  
**Data source:** [NYC TLC Trip Record Data](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page)

## Architecture

```mermaid
flowchart LR
  A[NYC TLC monthly Parquet] --> B[Python ingestion]
  Z[Taxi zone lookup CSV] --> B
  B --> C[DuckDB raw and clean tables]
  C --> D[Quality filters and aggregates]
  D --> E[summary.json]
  E --> F[Static dashboard]
  G[GitHub Actions] --> B
  G --> F
```

## What the pipeline does

1. Downloads a selected month of TLC yellow taxi trips and the zone lookup. Existing local files are reused.
2. Reads the Parquet data with DuckDB and creates a cleaned table.
3. Excludes rows with invalid timestamps, rides outside 1–180 minutes, distances outside 0.1–100 miles, or total amounts outside $0–$1,000.
4. Produces daily and hourly trip counts, top pickup zones, revenue and trip KPIs, and a compact quality summary.
5. Writes only the aggregate JSON to the Pages artifact. Raw trip records are not published in the repository.

## Run locally

Requires Python 3.10 or newer.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python pipeline/build_dashboard_data.py --month 2025-01
```

Open `site/index.html` through a local static web server so the browser can load `site/data/summary.json`:

```powershell
python -m http.server 8000 --directory site
```

Then visit `http://localhost:8000`.

To use Docker:

```bash
docker build -t taxiscope .
docker run --rm -e TRIP_MONTH=2025-01 -v "$PWD/site:/project/site" taxiscope
```

## GitHub Actions

The workflow runs when pipeline or site files change and can be started manually from **Actions → Build taxi analytics and deploy dashboard → Run workflow**. Choose a month in `YYYY-MM` format. The workflow builds the JSON payload and deploys the dashboard to GitHub Pages.

## Data quality and limitations

The filters target common timestamp and numeric anomalies; they are intentionally visible in code and the dashboard's accepted/rejected row counts. The dashboard reports TLC-recorded yellow taxi trips, not all New York journeys. Provider submissions can be revised; monthly files and schemas may change. Revenue is the sum of the file's `total_amount` and is not a measure of taxi operator profit. The project is a single-month batch example rather than a continuously updated production warehouse.

## Stack

Python · DuckDB · Parquet · GitHub Actions · GitHub Pages · HTML/CSS/JavaScript

