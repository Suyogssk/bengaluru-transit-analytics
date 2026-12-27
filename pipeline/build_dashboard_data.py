"""Build a compact analytics payload from one NYC TLC yellow taxi Parquet month."""

from __future__ import annotations

import argparse
import csv
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen

import duckdb

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUTPUT = ROOT / "site" / "data" / "summary.json"
BASE = "https://d37ci6vzurychx.cloudfront.net"


def download(url: str, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.stat().st_size > 0:
        print(f"Using cached {target.name}")
        return
    print(f"Downloading {url}")
    with urlopen(url, timeout=90) as response, target.open("wb") as out:
        while chunk := response.read(1024 * 1024):
            out.write(chunk)


def build(month: str) -> dict:
    datetime.strptime(month, "%Y-%m")
    parquet = RAW / f"yellow_tripdata_{month}.parquet"
    zones_file = RAW / "taxi_zone_lookup.csv"
    download(f"{BASE}/trip-data/yellow_tripdata_{month}.parquet", parquet)
    download(f"{BASE}/misc/taxi_zone_lookup.csv", zones_file)

    con = duckdb.connect()
    con.execute("CREATE TABLE raw AS SELECT * FROM read_parquet(?)", [str(parquet)])
    raw_count = con.execute("SELECT count(*) FROM raw").fetchone()[0]
    con.execute("""
        CREATE TABLE clean AS
        SELECT
          TRY_CAST(tpep_pickup_datetime AS TIMESTAMP) AS pickup_at,
          TRY_CAST(tpep_dropoff_datetime AS TIMESTAMP) AS dropoff_at,
          TRY_CAST(PULocationID AS INTEGER) AS pickup_location_id,
          TRY_CAST(DOLocationID AS INTEGER) AS dropoff_location_id,
          TRY_CAST(trip_distance AS DOUBLE) AS trip_distance,
          TRY_CAST(fare_amount AS DOUBLE) AS fare_amount,
          TRY_CAST(tip_amount AS DOUBLE) AS tip_amount,
          TRY_CAST(total_amount AS DOUBLE) AS total_amount,
          TRY_CAST(payment_type AS INTEGER) AS payment_type
        FROM raw
        WHERE TRY_CAST(tpep_pickup_datetime AS TIMESTAMP) IS NOT NULL
          AND TRY_CAST(tpep_dropoff_datetime AS TIMESTAMP) IS NOT NULL
          AND TRY_CAST(tpep_dropoff_datetime AS TIMESTAMP) > TRY_CAST(tpep_pickup_datetime AS TIMESTAMP)
          AND date_diff('minute', TRY_CAST(tpep_pickup_datetime AS TIMESTAMP), TRY_CAST(tpep_dropoff_datetime AS TIMESTAMP)) BETWEEN 1 AND 180
          AND TRY_CAST(trip_distance AS DOUBLE) BETWEEN 0.1 AND 100
          AND TRY_CAST(total_amount AS DOUBLE) BETWEEN 0 AND 1000
    """)
    clean_count = con.execute("SELECT count(*) FROM clean").fetchone()[0]

    with zones_file.open(newline="", encoding="utf-8-sig") as handle:
        zones = {int(row["LocationID"]): row["Zone"] for row in csv.DictReader(handle)}

    kpi = con.execute("""
      SELECT count(*), sum(total_amount), avg(total_amount), avg(trip_distance),
             avg(date_diff('minute', pickup_at, dropoff_at)),
             sum(CASE WHEN payment_type = 1 THEN 1 ELSE 0 END)
      FROM clean
    """).fetchone()
    daily = con.execute("""
      SELECT CAST(pickup_at AS DATE) AS day, count(*) AS trips,
             round(sum(total_amount), 2) AS revenue
      FROM clean GROUP BY day ORDER BY day
    """).fetchall()
    hourly = con.execute("""
      SELECT hour(pickup_at) AS hour, count(*) AS trips
      FROM clean GROUP BY hour ORDER BY hour
    """).fetchall()
    top_zones = con.execute("""
      SELECT pickup_location_id, count(*) AS trips,
             round(sum(total_amount), 2) AS revenue
      FROM clean WHERE pickup_location_id IS NOT NULL
      GROUP BY pickup_location_id ORDER BY trips DESC LIMIT 10
    """).fetchall()
    quality = con.execute("""
      SELECT count(*) FILTER (WHERE total_amount < 0) AS negative_amount,
             count(*) FILTER (WHERE trip_distance <= 0) AS nonpositive_distance,
             count(*) FILTER (WHERE pickup_location_id IS NULL) AS missing_pickup_zone
      FROM raw
    """).fetchone()

    payload = {
        "month": month,
        "source": f"NYC TLC Yellow Taxi Trip Records, {month}",
        "source_url": "https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "kpis": {
            "trips": int(kpi[0]),
            "revenue": round(float(kpi[1] or 0), 2),
            "avg_fare": round(float(kpi[2] or 0), 2),
            "avg_distance": round(float(kpi[3] or 0), 2),
            "avg_duration": round(float(kpi[4] or 0), 1),
            "credit_card_share": round(float(kpi[5] or 0) / max(int(kpi[0]), 1) * 100, 1),
        },
        "daily": [{"day": str(r[0]), "trips": int(r[1]), "revenue": float(r[2])} for r in daily],
        "hourly": [{"hour": int(r[0]), "trips": int(r[1])} for r in hourly],
        "zones": [{"zone": zones.get(int(r[0]), f"Zone {r[0]}"), "trips": int(r[1]), "revenue": float(r[2])} for r in top_zones],
        "quality": {
            "source_rows": int(raw_count),
            "accepted_rows": int(clean_count),
            "rejected_rows": int(raw_count - clean_count),
            "negative_amount_rows": int(quality[0]),
            "nonpositive_distance_rows": int(quality[1]),
            "missing_pickup_zone_rows": int(quality[2]),
        },
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    con.close()
    return payload


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--month", default=os.getenv("TRIP_MONTH", "2025-01"), help="TLC data month in YYYY-MM format")
    args = parser.parse_args()
    result = build(args.month)
    print(f"Wrote {OUTPUT} — {result['quality']['accepted_rows']:,} accepted / {result['quality']['source_rows']:,} source rows")

