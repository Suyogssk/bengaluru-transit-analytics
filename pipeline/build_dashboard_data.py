"""Build Bengaluru bus and metro schedule analytics from public GTFS feeds."""

from __future__ import annotations

import argparse
import csv
import json
import os
import shutil
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.request import urlopen
from zoneinfo import ZoneInfo

import duckdb

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUTPUT = ROOT / "site" / "data" / "summary.json"
FEEDS = {
    "bus": {
        "label": "BMTC bus",
        "url": "https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/karnataka/bengaluru/bus.zip",
        "license": "ODbL",
        "source": "https://reclaim.city/bengaluru/",
    },
    "metro": {
        "label": "Namma Metro",
        "url": "https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/karnataka/bengaluru/metro.zip",
        "license": "ODbL",
        "source": "https://reclaim.city/bengaluru/",
    },
}


def download(url: str, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.stat().st_size > 0:
        print(f"Using cached {target.name}")
        return
    print(f"Downloading {url}")
    with urlopen(url, timeout=120) as response, target.open("wb") as out:
        while chunk := response.read(1024 * 1024):
            out.write(chunk)


def unpack_feed(archive: Path, folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as zf:
        for name in zf.namelist():
            base = Path(name).name
            if base.endswith(".txt") and "/" not in base and "\\" not in base:
                target = folder / base
                with zf.open(name) as source, target.open("wb") as dest:
                    shutil.copyfileobj(source, dest)


def csv_rows(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def active_service_ids(folder: Path, service_date: date) -> set[str]:
    date_key = service_date.strftime("%Y%m%d")
    weekday = service_date.strftime("%A").lower()
    active: set[str] = set()
    for row in csv_rows(folder / "calendar.txt"):
        if row.get("start_date", "99999999") <= date_key <= row.get("end_date", "00000000") and row.get(weekday) == "1":
            active.add(row["service_id"])
    for row in csv_rows(folder / "calendar_dates.txt"):
        if row.get("date") == date_key:
            if row.get("exception_type") == "1":
                active.add(row["service_id"])
            elif row.get("exception_type") == "2":
                active.discard(row["service_id"])
    # Some feeds provide exception dates only. If the requested date has no service
    # calendar entry, include the trip templates explicitly added for that date.
    return active


def load_table(con: duckdb.DuckDBPyConnection, table: str, path: Path) -> None:
    con.execute(
        f"CREATE TABLE {table} AS SELECT * FROM read_csv_auto(?, header=true, all_varchar=true, sample_size=-1)",
        [str(path)],
    )


def build(service_date: date) -> dict:
    RAW.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    feeds = []
    route_rows = []
    stop_rows = []
    hourly_totals = {h: 0 for h in range(24)}
    totals = {"routes": 0, "stops": 0, "templates": 0, "active_services": 0}
    quality = {"trip_templates_missing_route": 0, "stop_times_missing_stop": 0, "duplicate_route_ids": 0}

    for mode, spec in FEEDS.items():
        archive = RAW / f"bengaluru_{mode}.zip"
        folder = RAW / f"bengaluru_{mode}"
        download(spec["url"], archive)
        unpack_feed(archive, folder)
        prefix = mode
        for filename, table in (("routes.txt", f"{prefix}_routes"), ("trips.txt", f"{prefix}_trips"),
                                ("stop_times.txt", f"{prefix}_stop_times"), ("stops.txt", f"{prefix}_stops")):
            path = folder / filename
            if path.exists():
                load_table(con, table, path)
            else:
                con.execute(f"CREATE TABLE {table} AS SELECT ''::VARCHAR AS route_id WHERE false")

        active = active_service_ids(folder, service_date)
        for row in csv_rows(folder / "calendar_dates.txt"):
            if row.get("date") == service_date.strftime("%Y%m%d") and row.get("exception_type") == "1":
                active.add(row["service_id"])
        con.execute(f"CREATE TABLE {prefix}_active_services(service_id VARCHAR)")
        if active:
            con.executemany(f"INSERT INTO {prefix}_active_services VALUES (?)", [(x,) for x in sorted(active)])
        con.execute(f"""
          CREATE TABLE {prefix}_active_trips AS
          SELECT t.* FROM {prefix}_trips t
          JOIN {prefix}_active_services s ON t.service_id = s.service_id
        """)

        active_routes = con.execute(f"""
          SELECT r.route_id,
                 COALESCE(NULLIF(r.route_short_name, ''), r.route_id) AS route_name,
                 COALESCE(NULLIF(r.route_long_name, ''), 'Route ' || r.route_id) AS route_long_name,
                 count(DISTINCT t.trip_id) AS templates,
                 count(DISTINCT st.stop_id) AS stops
          FROM {prefix}_routes r
          JOIN {prefix}_active_trips t ON r.route_id = t.route_id
          LEFT JOIN {prefix}_stop_times st ON t.trip_id = st.trip_id
          GROUP BY r.route_id, r.route_short_name, r.route_long_name
          ORDER BY templates DESC, route_name
        """).fetchall()
        route_hour_rows = con.execute(f"""
          WITH first_departures AS (
            SELECT t.route_id, t.trip_id,
                   min_by(st.departure_time, try_cast(st.stop_sequence AS INTEGER)) AS departure
            FROM {prefix}_active_trips t
            JOIN {prefix}_stop_times st ON t.trip_id = st.trip_id
            GROUP BY t.route_id, t.trip_id
          )
          SELECT route_id,
                 try_cast(split_part(departure, ':', 1) AS INTEGER) % 24 AS hour,
                 count(*) AS templates
          FROM first_departures
          WHERE try_cast(split_part(departure, ':', 1) AS INTEGER) IS NOT NULL
          GROUP BY route_id, hour
        """).fetchall()
        route_hours: dict[str, list[int]] = {}
        for route_id, hour, count in route_hour_rows:
            route_hours.setdefault(str(route_id), [0] * 24)[int(hour)] = int(count)
            hourly_totals[int(hour)] += int(count)
        route_rows.extend({"mode": mode, "route_id": str(r[0]), "route_name": str(r[1]),
                           "route_long_name": str(r[2]), "templates": int(r[3]), "stops": int(r[4]),
                           "hourly": route_hours.get(str(r[0]), [0] * 24)}
                          for r in active_routes)
        route_count = con.execute(f"SELECT count(DISTINCT route_id) FROM {prefix}_active_trips").fetchone()[0]
        stop_count = con.execute(f"SELECT count(DISTINCT stop_id) FROM {prefix}_stops").fetchone()[0]
        trip_count = con.execute(f"SELECT count(*) FROM {prefix}_active_trips").fetchone()[0]
        totals["routes"] += int(route_count or 0)
        totals["stops"] += int(stop_count or 0)
        totals["templates"] += int(trip_count or 0)
        totals["active_services"] += len(active)

        quality["trip_templates_missing_route"] += int(con.execute(f"""
          SELECT count(*) FROM {prefix}_trips t
          LEFT JOIN {prefix}_routes r ON t.route_id = r.route_id WHERE r.route_id IS NULL
        """).fetchone()[0])
        quality["stop_times_missing_stop"] += int(con.execute(f"""
          SELECT count(*) FROM {prefix}_stop_times st
          LEFT JOIN {prefix}_stops s ON st.stop_id = s.stop_id WHERE s.stop_id IS NULL
        """).fetchone()[0])
        quality["duplicate_route_ids"] += int(con.execute(f"""
          SELECT count(*) FROM (SELECT route_id FROM {prefix}_routes GROUP BY route_id HAVING count(*) > 1)
        """).fetchone()[0])
        stops_with_coords = con.execute(f"""
          SELECT s.stop_id,
                 COALESCE(NULLIF(s.stop_name, ''), s.stop_id) AS stop_name,
                 try_cast(s.stop_lat AS DOUBLE) AS lat,
                 try_cast(s.stop_lon AS DOUBLE) AS lon,
                 count(DISTINCT t.route_id) AS routes_count
          FROM {prefix}_active_trips t
          JOIN {prefix}_stop_times st ON t.trip_id = st.trip_id
          JOIN {prefix}_stops s ON st.stop_id = s.stop_id
          WHERE try_cast(s.stop_lat AS DOUBLE) BETWEEN -90 AND 90
            AND try_cast(s.stop_lon AS DOUBLE) BETWEEN -180 AND 180
          GROUP BY s.stop_id, s.stop_name, s.stop_lat, s.stop_lon
        """).fetchall()
        stop_rows.extend({"mode": mode, "stop_id": str(r[0]), "name": str(r[1]),
                          "lat": float(r[2]), "lon": float(r[3]), "routes_count": int(r[4])} for r in stops_with_coords)
        feeds.append({"mode": mode, "label": spec["label"], "source": spec["source"],
                      "license": spec["license"], "routes": int(route_count or 0),
                      "stops": int(stop_count or 0), "trip_templates": int(trip_count or 0),
                      "service_ids": len(active)})

    con.close()
    payload = {
        "city": "Bengaluru",
        "service_date": service_date.isoformat(),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "reclaim.city GTFS feeds for Bengaluru BMTC and Namma Metro",
        "source_url": "https://reclaim.city/bengaluru/",
        "kpis": {"routes": totals["routes"], "stops": totals["stops"],
                 "trip_templates": totals["templates"], "active_services": totals["active_services"]},
        "feeds": feeds,
        "hourly": [{"hour": h, "departures": hourly_totals[h]} for h in range(24)],
        "routes": route_rows,
        "stops": stop_rows,
        "quality": quality,
        "note": "Counts are scheduled trip templates and stop times from GTFS. Frequency-based service is not expanded into estimated vehicle runs; this is not observed ridership.",
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return payload


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", default=os.getenv("SERVICE_DATE", ""), help="Service date in YYYY-MM-DD; defaults to India local today")
    args = parser.parse_args()
    day = date.fromisoformat(args.date) if args.date else datetime.now(ZoneInfo("Asia/Kolkata")).date()
    result = build(day)
    print(f"Wrote {OUTPUT}: {result['kpis']['routes']:,} active routes, {result['kpis']['stops']:,} stops, {result['kpis']['trip_templates']:,} scheduled trip templates")

