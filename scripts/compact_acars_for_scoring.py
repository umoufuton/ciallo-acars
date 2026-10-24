#!/usr/bin/env python3
"""Compress ACARS JSON into a compact LLM scoring input.

The script accepts either a full flight JSON or a logs-only JSON shaped like:
  {"events": [...]}

It keeps only scoring-relevant events, strips long fields such as
landing_telemetry, shortens payload keys, and adds a compact touchdown summary.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any


SCORE_EVENT_KINDS = {
    "TAXI_OVERSPEED",
    "TAKEOFF_OUTSIDE_RUNWAY",
    "TAKEOFF_RECONTACT",
    "OVERSPEED",
    "STALL_WARNING",
    "G_FORCE_EXCEEDED",
    "EXCESSIVE_BANK_ANGLE",
    "EXCESSIVE_PITCH_ANGLE",
    "FLAP_OVERSPEED",
    "GEAR_OVERSPEED",
    "LOW_ALTITUDE_SPEED_EXCEEDED",
    "LIGHTS_BELOW10000",
    "VERTICAL_SPEED_EXCEEDED",
    "UNSTABLE_APPROACH",
    "LOW_ALTITUDE_HIGH_DESCENT_RATE",
    "LOW_ALTITUDE_HIGH_BANK_ANGLE",
    "APPROACH_HIGH_SPEED",
    "HARD_LANDING",
    "TOO_LIGHT_LANDING",
    "TOUCHDOWN_ATTITUDE_ABNORMAL",
    "LANDING_GEAR_NOT_DOWN",
    "LANDING_FLAPS_ABNORMAL",
    "LANDING_OUTSIDE_RUNWAY",
    "RUNWAY_EXCURSION",
    "REVERSE_NOT_STOWED_LOW_SPEED",
    "SLEW_MODE",
    "SIM_RATE_CHANGE",
    "MID_AIR_REFUELING",
    "CRASH",
}


def num(value: Any, digits: int = 1) -> Any:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        rounded = round(float(value), digits)
        if rounded.is_integer():
            return int(rounded)
        return rounded
    return value


def pick(obj: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in obj:
            return obj[key]
    return None


def extract_events(data: Any) -> list[dict[str, Any]]:
    if isinstance(data, dict):
        if isinstance(data.get("events"), list):
            return data["events"]
        inner = data.get("data")
        if isinstance(inner, dict) and isinstance(inner.get("events"), list):
            return inner["events"]
        flight = data.get("flight")
        if isinstance(flight, dict) and isinstance(flight.get("events"), list):
            return flight["events"]
    return []


def extract_flight(data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        return {}
    flight = data.get("flight") if isinstance(data.get("flight"), dict) else data
    if isinstance(data.get("data"), dict):
        flight = data["data"]
    if not isinstance(flight, dict):
        return {}

    return {
        "aircraft": pick(flight, "aircraft_icao", "aircraft", "aircraft_type"),
        "dep": pick(flight, "departure_icao", "dep"),
        "arr": pick(flight, "arrival_icao", "arr"),
        "phase": flight.get("phase"),
        "max_alt": num(flight.get("max_altitude")),
        "cruise_alt": num(flight.get("cruise_altitude")),
        "planned_cruise_alt": num(flight.get("planned_cruise_altitude")),
        "landing_vs": num(flight.get("landing_vs")),
        "landing_g": num(flight.get("landing_g"), 2),
    }


def compact_time(timestamp: Any) -> Any:
    if not isinstance(timestamp, str):
        return timestamp
    if "T" in timestamp and len(timestamp) >= 19:
        return timestamp[11:19]
    return timestamp


def clean_payload(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {}
    cleaned = dict(payload)
    cleaned.pop("type", None)
    cleaned.pop("landing_telemetry", None)
    cleaned.pop("landing_rate_estimate", None)
    return cleaned


def compact_payload(kind: str, payload: dict[str, Any]) -> dict[str, Any]:
    p = clean_payload(payload)

    if kind == "TAXI_OVERSPEED":
        return {"gs": num(p.get("ground_speed_kts")), "phase": p.get("phase")}
    if kind == "TAKEOFF_OUTSIDE_RUNWAY":
        return {
            "gs": num(p.get("ground_speed_kts")),
            "ias": num(p.get("indicated_airspeed_kts")),
            "surface": p.get("surface_type"),
            "valid": p.get("surface_info_valid"),
        }
    if kind == "TAKEOFF_RECONTACT":
        return {
            "sec": p.get("seconds_since_liftoff"),
            "vs": num(p.get("vertical_speed_fpm")),
            "g": num(p.get("g_force"), 2),
            "gs": num(p.get("ground_speed_kts")),
            "ias": num(p.get("indicated_airspeed_kts")),
            "ra": num(p.get("radio_altitude_ft")),
            "runway": p.get("on_any_runway"),
        }
    if kind == "OVERSPEED":
        return {
            "ias": num(p.get("indicated_airspeed_kts")),
            "mach": num(p.get("mach"), 3),
            "vmo": num(p.get("reference_speed_max_ias_kts")),
            "mmo": num(p.get("mach_max_operate"), 3),
            "alt": num(p.get("altitude_ft")),
            "phase": p.get("phase"),
            "warn": p.get("overspeed_warning"),
        }
    if kind == "STALL_WARNING":
        return {
            "ias": num(p.get("indicated_airspeed_kts")),
            "alt": num(p.get("altitude_ft")),
            "ra": num(p.get("radio_altitude_ft")),
            "phase": p.get("phase"),
        }
    if kind == "G_FORCE_EXCEEDED":
        return {
            "g": num(p.get("g_force"), 2),
            "max_g": num(p.get("max_g_force"), 2),
            "min_g": num(p.get("min_g_force"), 2),
            "phase": p.get("phase"),
        }
    if kind == "EXCESSIVE_BANK_ANGLE":
        return {"bank": num(p.get("bank_degrees")), "phase": p.get("phase")}
    if kind == "EXCESSIVE_PITCH_ANGLE":
        return {"pitch": num(p.get("pitch_degrees")), "phase": p.get("phase")}
    if kind == "FLAP_OVERSPEED":
        return {
            "ias": num(p.get("indicated_airspeed_kts")),
            "flaps": p.get("flaps_index"),
            "limit": num(p.get("flaps_speed_limit_kts")),
            "phase": p.get("phase"),
        }
    if kind == "GEAR_OVERSPEED":
        return {
            "ias": num(p.get("indicated_airspeed_kts")),
            "limit": num(p.get("reference_speed_max_ias_gear_down_kts")),
            "gear": p.get("gear_down"),
            "phase": p.get("phase"),
        }
    if kind == "LOW_ALTITUDE_SPEED_EXCEEDED":
        return {
            "ias": num(p.get("indicated_airspeed_kts")),
            "alt": num(p.get("altitude_ft")),
            "ra": num(p.get("radio_altitude_ft")),
            "sec": p.get("duration_secs"),
            "phase": p.get("phase"),
        }
    if kind == "LIGHTS_BELOW10000":
        return {
            "alt": num(p.get("altitude_ft")),
            "ldg": p.get("landing_lights"),
            "strb": p.get("strobe_lights"),
            "phase": p.get("phase"),
        }
    if kind == "VERTICAL_SPEED_EXCEEDED":
        return {
            "vs": num(p.get("vertical_speed_fpm")),
            "alt": num(p.get("altitude_ft")),
            "phase": p.get("phase"),
        }
    if kind == "UNSTABLE_APPROACH":
        return {
            "ra": num(p.get("radio_altitude_ft")),
            "ias": num(p.get("indicated_airspeed_kts")),
            "vs": num(p.get("vertical_speed_fpm")),
            "bank": num(p.get("bank_degrees")),
            "pitch": num(p.get("pitch_degrees")),
            "ias10": num(p.get("ias_change_10s_kts")),
            "hdg10": num(p.get("heading_change_10s_degrees")),
            "gear": p.get("gear_down"),
            "flaps": p.get("flaps_index"),
            "reasons": p.get("reasons"),
        }
    if kind == "LOW_ALTITUDE_HIGH_DESCENT_RATE":
        return {
            "ra": num(p.get("radio_altitude_ft")),
            "vs": num(p.get("vertical_speed_fpm")),
            "phase": p.get("phase"),
        }
    if kind == "LOW_ALTITUDE_HIGH_BANK_ANGLE":
        return {
            "ra": num(p.get("radio_altitude_ft")),
            "bank": num(p.get("bank_degrees")),
            "phase": p.get("phase"),
        }
    if kind == "APPROACH_HIGH_SPEED":
        return {
            "ias": num(p.get("indicated_airspeed_kts")),
            "gs": num(p.get("ground_speed_kts")),
            "ra": num(p.get("radio_altitude_ft")),
            "phase": p.get("phase"),
        }
    if kind == "HARD_LANDING":
        return {
            "vs": num(p.get("vertical_speed_fpm")),
            "g": num(p.get("g_force"), 2),
            "severity": p.get("severity"),
        }
    if kind == "TOO_LIGHT_LANDING":
        return {"vs": num(p.get("vertical_speed_fpm")), "g": num(p.get("g_force"), 2)}
    if kind == "TOUCHDOWN_ATTITUDE_ABNORMAL":
        return {"pitch": num(p.get("pitch_degrees")), "bank": num(p.get("bank_degrees"))}
    if kind == "LANDING_GEAR_NOT_DOWN":
        return {"ra": num(p.get("radio_altitude_ft")), "ias": num(p.get("indicated_airspeed_kts"))}
    if kind == "LANDING_FLAPS_ABNORMAL":
        return {
            "flaps": p.get("flaps_index"),
            "ra": num(p.get("radio_altitude_ft")),
            "ias": num(p.get("indicated_airspeed_kts")),
        }
    if kind == "LANDING_OUTSIDE_RUNWAY":
        return {
            "gs": num(p.get("ground_speed_kts")),
            "ias": num(p.get("indicated_airspeed_kts")),
            "surface": p.get("surface_type"),
            "valid": p.get("surface_info_valid"),
        }
    if kind == "RUNWAY_EXCURSION":
        return {
            "gs": num(p.get("ground_speed_kts")),
            "surface": p.get("surface_type"),
            "valid": p.get("surface_info_valid"),
        }
    if kind == "REVERSE_NOT_STOWED_LOW_SPEED":
        return {
            "rev": num(p.get("max_reverse_percent")),
            "gs": num(p.get("ground_speed_kts")),
            "ra": num(p.get("radio_altitude_ft")),
            "phase": p.get("phase"),
        }
    if kind == "SLEW_MODE":
        return {"active": p.get("active")}
    if kind == "SIM_RATE_CHANGE":
        return {"rate": num(p.get("rate"))}
    if kind == "MID_AIR_REFUELING":
        return {"add": num(p.get("fuel_added_lbs")), "total": num(p.get("fuel_total_lbs"))}
    if kind == "CRASH":
        return {}

    return {key: num(value) for key, value in p.items()}


def compact_event(event: dict[str, Any]) -> dict[str, Any] | None:
    kind = event.get("kind")
    if not isinstance(kind, str) or kind not in SCORE_EVENT_KINDS:
        return None
    return {
        "k": kind,
        "t": compact_time(event.get("timestamp")),
        "p": compact_payload(kind, event.get("payload", {})),
    }


def find_last_event(events: list[dict[str, Any]], kind: str) -> dict[str, Any] | None:
    for event in reversed(events):
        if event.get("kind") == kind:
            return event
    return None


def compact_touchdown(events: list[dict[str, Any]]) -> dict[str, Any] | None:
    event = find_last_event(events, "TOUCHDOWN")
    if not event:
        return None
    p = clean_payload(event.get("payload", {}))
    return {
        "t": compact_time(event.get("timestamp")),
        "vs": num(p.get("vertical_speed_fpm")),
        "obs_vs": num(p.get("observed_vertical_speed_fpm")),
        "g": num(p.get("g_force"), 2),
        "ias": num(p.get("indicated_airspeed_kts")),
        "gs": num(p.get("ground_speed_kts")),
        "pitch": num(p.get("pitch_degrees")),
        "bank": num(p.get("bank_degrees")),
        "flaps": p.get("flaps_index"),
        "gear": p.get("gear_down"),
        "runway": p.get("on_any_runway"),
        "surface_valid": p.get("surface_info_valid"),
        "sim_rate": num(p.get("sim_rate")),
    }


def prune_none(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: prune_none(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [prune_none(v) for v in value if v is not None]
    return value


def compact_acars(data: Any) -> dict[str, Any]:
    events = extract_events(data)
    compact_events = [compact_event(event) for event in events if isinstance(event, dict)]
    compact_events = [event for event in compact_events if event is not None]

    output = {
        "flight": extract_flight(data),
        "violations": compact_events,
        "normal": {
            "touchdown": compact_touchdown(events),
        },
        "meta": {
            "source_events": len(events),
            "kept_events": len(compact_events),
            "dropped_events": len(events) - len(compact_events),
        },
    }
    return prune_none(output)


def read_json_file(path: Path) -> Any:
    raw = path.read_bytes()
    last_error: Exception | None = None
    for encoding in ("utf-8-sig", "utf-16", "utf-16-le", "utf-16-be", "gb18030"):
        try:
            return json.loads(raw.decode(encoding))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            last_error = exc
    raise ValueError(f"Could not decode JSON file {path}: {last_error}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Compress ACARS JSON into an LLM scoring input."
    )
    parser.add_argument("input", help="Path to full ACARS JSON or logs-only JSON.")
    parser.add_argument(
        "-o",
        "--output",
        help="Output path. Defaults to <input>.compact.json",
    )
    parser.add_argument(
        "--pretty",
        action="store_true",
        help="Pretty-print output JSON instead of minimizing it.",
    )
    args = parser.parse_args()

    input_path = Path(args.input)
    output_path = Path(args.output) if args.output else input_path.with_suffix(".compact.json")

    data = read_json_file(input_path)

    compact = compact_acars(data)

    if args.pretty:
        text = json.dumps(compact, ensure_ascii=False, indent=2)
    else:
        text = json.dumps(compact, ensure_ascii=False, separators=(",", ":"))

    output_path.write_text(text + "\n", encoding="utf-8")
    print(
        f"Wrote {output_path} "
        f"({compact['meta']['kept_events']}/{compact['meta']['source_events']} scoring events kept)"
    )


if __name__ == "__main__":
    main()
