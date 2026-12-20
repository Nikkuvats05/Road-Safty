import asyncio
import math
import os
from dotenv import load_dotenv

load_dotenv()
import re
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Literal, Optional

import aiosqlite
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DB_PATH = os.getenv("DB_PATH", "crashes.db")
OSRM_BASE_URL = os.getenv("OSRM_BASE_URL", "https://router.project-osrm.org")
GOOGLE_MAPS_API_KEY = os.getenv("GOOGLE_MAPS_API_KEY", "")
TWILIO_ACCOUNT_SID = os.getenv("TWILIO_ACCOUNT_SID", "")
TWILIO_AUTH_TOKEN = os.getenv("TWILIO_AUTH_TOKEN", "")
TWILIO_FROM_NUMBER = os.getenv("TWILIO_FROM_NUMBER", "")
TEXTBEE_API_KEY = os.getenv("TEXTBEE_API_KEY", "")

db_write_lock = asyncio.Lock()
routing_semaphore = asyncio.Semaphore(10)

AMBULANCE_STATIONS = [
    {
        "dispatch_station_id": "AMB_CTRL_01",
        "name": "Central 108 Control Room",
        "latitude": 28.6139,
        "longitude": 77.2090,
        "phone": "+911080000001",
    },
    {
        "dispatch_station_id": "AMB_CTRL_02",
        "name": "Highway Trauma Unit North (NH-44)",
        "latitude": 28.7041,
        "longitude": 77.1025,
        "phone": "+911080000002",
    },
    {
        "dispatch_station_id": "AMB_CTRL_03",
        "name": "South NCR Trauma Unit (NH-48)",
        "latitude": 28.5355,
        "longitude": 77.2500,
        "phone": "+911080000003",
    },
]

HOSPITALS = [
    {
        "hospital_id": "HOSP_TRAUMA_01",
        "name": "District Trauma Centre (Level 1)",
        "specialty": "Neuro, ICU, Trauma",
        "latitude": 28.6139,
        "longitude": 77.2090,
        "phone": "+911100000001",
    },
    {
        "hospital_id": "HOSP_CIVIL_02",
        "name": "Civil Hospital Emergency Wing",
        "specialty": "24x7 Trauma & Blood Bank",
        "latitude": 28.6450,
        "longitude": 77.2200,
        "phone": "+911100000002",
    },
    {
        "hospital_id": "HOSP_CITY_03",
        "name": "City Multi-Specialty Hospital",
        "specialty": "Ortho & Emergency Surgery",
        "latitude": 28.5670,
        "longitude": 77.2100,
        "phone": "+911100000003",
    },
]

# --- Exact Master_API_Contract Types ---
InjurySeverity = Literal["bleeding", "unconscious", "trapped", "minor"]
VehicleType = Literal["two_wheeler", "car", "truck", "pedestrian"]
HospitalStatus = Literal["pending", "accepted", "referred"]


class CrashAlertPayload(BaseModel):
    crash_id: str = Field(..., examples=["CRASH_001"])
    latitude: float = Field(..., examples=[28.6304])
    longitude: float = Field(..., examples=[77.2177])
    timestamp: str = Field(..., examples=["2026-12-19T11:30:00Z"])
    victim_count: Optional[int] = Field(default=1, ge=1)
    injury_severity: Optional[InjurySeverity] = None
    vehicle_type: Optional[VehicleType] = None
    photo_url: Optional[str] = None
    hospital_status: HospitalStatus = "pending"
    referral_hospital_id: Optional[str] = None
    contact_number: str = Field(..., examples=["+919876543210"])
    # Optional list of up to 3 user-configured alert numbers (backward compatible)
    emergency_contacts: Optional[list[str]] = None


class TriageUpdatePayload(BaseModel):
    crash_id: Optional[str] = None
    victim_count: int = Field(..., ge=1)
    injury_severity: InjurySeverity
    vehicle_type: VehicleType
    photo_url: Optional[str] = None


class HospitalStatusUpdatePayload(BaseModel):
    crash_id: Optional[str] = None
    hospital_status: HospitalStatus
    referral_hospital_id: Optional[str] = None


async def init_db():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA journal_mode=WAL;")
        await db.execute("PRAGMA busy_timeout=15000;")
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS crashes (
                crash_id TEXT PRIMARY KEY,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                timestamp TEXT NOT NULL,
                victim_count INTEGER,
                injury_severity TEXT,
                vehicle_type TEXT,
                photo_url TEXT,
                hospital_status TEXT NOT NULL,
                referral_hospital_id TEXT,
                contact_number TEXT NOT NULL
            )
            """
        )
        await db.execute(
            """
            CREATE TABLE IF NOT EXISTS dispatches (
                crash_id TEXT PRIMARY KEY,
                dispatch_station_id TEXT NOT NULL,
                station_name TEXT NOT NULL,
                station_phone TEXT NOT NULL,
                route_provider TEXT NOT NULL,
                route_distance_meters REAL NOT NULL,
                route_duration_seconds REAL NOT NULL,
                eta_minutes REAL NOT NULL,
                google_maps_route_url TEXT NOT NULL,
                sms_mode TEXT NOT NULL,
                sms_body TEXT NOT NULL,
                dispatched_at TEXT NOT NULL
            )
            """
        )
        await db.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield


app = FastAPI(title="Crash2Care - Road Safety Hackathon 2027 API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lon / 2) ** 2
    )
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def find_nearest_station(latitude: float, longitude: float) -> dict:
    return min(
        AMBULANCE_STATIONS,
        key=lambda s: haversine_km(latitude, longitude, s["latitude"], s["longitude"]),
    )


def normalize_phone(raw: str) -> str:
    cleaned = re.sub(r"[\s\-()]", "", (raw or "").strip())
    if not cleaned:
        return ""
    if cleaned.isdigit() and len(cleaned) == 10:
        return f"+91{cleaned}"
    if cleaned.isdigit() and len(cleaned) == 12 and cleaned.startswith("91"):
        return f"+{cleaned}"
    return cleaned


def build_sms_body(payload: CrashAlertPayload, eta_mins: float, route_url: str) -> str:
    return (
        f"EMERGENCY CRASH ALERT [{payload.crash_id}] | "
        f"Victims: {payload.victim_count} | "
        f"Severity: {payload.injury_severity or 'pending_triage'} | "
        f"Contact: {payload.contact_number} | "
        f"ETA: {eta_mins} min | Route: {route_url}"
    )


async def dispatch_sms_to_recipients(
    recipients: list[str], sms_body: str, is_load_test: bool
) -> tuple[str, list[dict]]:
    # Deduplicate while preserving order
    unique_numbers: list[str] = []
    for num in recipients:
        norm = normalize_phone(num)
        if norm and norm not in unique_numbers:
            unique_numbers.append(norm)

    if is_load_test:
        return "mock_sms", [
            {"to": num, "status": "mock_logged", "detail": "Load test skipped"}
            for num in unique_numbers
        ]

    # --- PRIORITY 1: TEXTBEE (Universal Real SMS via Linked Android SIM) ---
    if TEXTBEE_API_KEY:
        valid_numbers = []
        results = []

        for num in unique_numbers:
            digits_only = re.sub(r"\D", "", num)
            if len(digits_only) < 10:
                results.append(
                    {
                        "to": num,
                        "status": "skipped_shortcode",
                        "detail": "Short helpline logged only",
                    }
                )
            else:
                valid_numbers.append(num)

        if valid_numbers:
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.post(
                        "https://api.textbee.dev/api/v1/gateway/send-sms",
                        headers={
                            "x-api-key": TEXTBEE_API_KEY,
                            "Content-Type": "application/json",
                        },
                        json={
                            "recipients": valid_numbers,
                            "message": sms_body,
                        },
                    )
                    if resp.status_code in (200, 201):
                        for num in valid_numbers:
                            results.append(
                                {
                                    "to": num,
                                    "status": "sent",
                                    "detail": "TextBee SIM SMS Queued",
                                }
                            )
                    else:
                        err_text = resp.text[:120]
                        for num in valid_numbers:
                            results.append(
                                {
                                    "to": num,
                                    "status": "failed",
                                    "detail": f"HTTP {resp.status_code}: {err_text}",
                                }
                            )
            except Exception as exc:
                for num in valid_numbers:
                    results.append(
                        {"to": num, "status": "failed", "detail": str(exc)}
                    )

        return "textbee_live", results

    # --- PRIORITY 2: TWILIO FALLBACK ---
    twilio_ready = bool(
        TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER
    )
    if not twilio_ready:
        results = []
        for num in unique_numbers:
            print(f"[MOCK SMS -> {num}]\n{sms_body}")
            results.append(
                {
                    "to": num,
                    "status": "mock_logged",
                    "detail": "Set TEXTBEE_API_KEY on Render for universal live SMS",
                }
            )
        return "mock_sms", results

    url = f"https://api.twilio.com/2010-04-01/Accounts/{TWILIO_ACCOUNT_SID}/Messages.json"
    results = []
    async with httpx.AsyncClient(timeout=8.0) as client:
        for num in unique_numbers:
            digits_only = re.sub(r"\D", "", num)
            if len(digits_only) < 10:
                results.append(
                    {
                        "to": num,
                        "status": "skipped_shortcode",
                        "detail": "Short helpline logged only",
                    }
                )
                continue
            try:
                resp = await client.post(
                    url,
                    auth=(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN),
                    data={"From": TWILIO_FROM_NUMBER, "To": num, "Body": sms_body},
                )
                if resp.status_code in (200, 201):
                    results.append({"to": num, "status": "sent", "detail": "Twilio OK"})
                else:
                    err_msg = resp.json().get("message", f"HTTP {resp.status_code}")
                    results.append({"to": num, "status": "failed", "detail": err_msg})
            except Exception as exc:
                results.append({"to": num, "status": "failed", "detail": str(exc)})

    return "twilio_live", results


async def calculate_fastest_route(
    origin_lat: float, origin_lon: float, dest_lat: float, dest_lon: float
) -> dict:
    try:
        async with routing_semaphore:
            async with httpx.AsyncClient(timeout=5.0) as client:
                if GOOGLE_MAPS_API_KEY:
                    resp = await client.get(
                        "https://maps.googleapis.com/maps/api/directions/json",
                        params={
                            "origin": f"{origin_lat},{origin_lon}",
                            "destination": f"{dest_lat},{dest_lon}",
                            "departure_time": "now",
                            "key": GOOGLE_MAPS_API_KEY,
                        },
                    )
                    data = resp.json()
                    if data.get("routes"):
                        route = data["routes"][0]
                        leg = route["legs"][0]
                        duration = leg.get("duration_in_traffic", leg["duration"])["value"]
                        return {
                            "provider": "google_maps",
                            "route_distance_meters": float(leg["distance"]["value"]),
                            "route_duration_seconds": float(duration),
                            "route_polyline": route["overview_polyline"]["points"],
                        }

                osrm_url = (
                    f"{OSRM_BASE_URL}/route/v1/driving/"
                    f"{origin_lon},{origin_lat};{dest_lon},{dest_lat}"
                )
                resp = await client.get(osrm_url, params={"overview": "simplified"})
                data = resp.json()
                if data.get("code") == "Ok" and data.get("routes"):
                    route = data["routes"][0]
                    return {
                        "provider": "osrm",
                        "route_distance_meters": float(route["distance"]),
                        "route_duration_seconds": float(route["duration"]),
                        "route_polyline": route["geometry"],
                    }
    except Exception as exc:
        print(f"[ROUTING FALLBACK] {exc}")

    straight_km = haversine_km(origin_lat, origin_lon, dest_lat, dest_lon)
    return {
        "provider": "fallback_estimate",
        "route_distance_meters": round(straight_km * 1000, 1),
        "route_duration_seconds": round((straight_km / 40.0) * 3600, 1),
        "route_polyline": "",
    }


def row_to_contract_dict(row: aiosqlite.Row) -> dict:
    return {
        "crash_id": row["crash_id"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "timestamp": row["timestamp"],
        "victim_count": row["victim_count"],
        "injury_severity": row["injury_severity"],
        "vehicle_type": row["vehicle_type"],
        "photo_url": row["photo_url"],
        "hospital_status": row["hospital_status"],
        "referral_hospital_id": row["referral_hospital_id"],
        "contact_number": row["contact_number"],
    }


@app.api_route("/", methods=["GET", "HEAD"])
async def health_check():
    return {
        "status": "online",
        "message": "Crash2Care Backend API is running!",
        "docs_url": "/docs",
    }


@app.get("/hospitals")
async def list_hospitals(
    latitude: Optional[float] = None, longitude: Optional[float] = None
):
    results = []
    for h in HOSPITALS:
        item = dict(h)
        if latitude is not None and longitude is not None:
            item["distance_km"] = round(
                haversine_km(latitude, longitude, h["latitude"], h["longitude"]), 2
            )
        results.append(item)
    if latitude is not None and longitude is not None:
        results.sort(key=lambda x: x["distance_km"])
    return results


@app.post("/crash/alert", status_code=201)
async def receive_crash_alert(payload: CrashAlertPayload):
    nearest_station = find_nearest_station(payload.latitude, payload.longitude)
    route_info = await calculate_fastest_route(
        nearest_station["latitude"],
        nearest_station["longitude"],
        payload.latitude,
        payload.longitude,
    )

    eta_mins = round((route_info.get("route_duration_seconds") or 0) / 60, 1)
    google_maps_route_url = (
        f"https://www.google.com/maps/dir/?api=1"
        f"&origin={nearest_station['latitude']},{nearest_station['longitude']}"
        f"&destination={payload.latitude},{payload.longitude}"
        f"&travelmode=driving"
    )
    sms_body = build_sms_body(payload, eta_mins, google_maps_route_url)
    dispatched_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    # Send to user's 3 configured emergency numbers (or fallback to contact_number)
    target_numbers = (
        payload.emergency_contacts
        if payload.emergency_contacts
        else [payload.contact_number]
    )
    is_load_test = payload.crash_id.startswith("LOAD_CRASH_")
    sms_mode, sms_deliveries = await dispatch_sms_to_recipients(
        target_numbers, sms_body, is_load_test=is_load_test
    )

    # Return strictly the 11 official Master_API_Contract fields in `crash`
    contract_crash = payload.model_dump(exclude={"emergency_contacts"})

    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            await db.execute("PRAGMA busy_timeout=15000;")
            await db.execute(
                """
                INSERT OR REPLACE INTO crashes (
                    crash_id, latitude, longitude, timestamp, victim_count,
                    injury_severity, vehicle_type, photo_url, hospital_status,
                    referral_hospital_id, contact_number
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.crash_id,
                    payload.latitude,
                    payload.longitude,
                    payload.timestamp,
                    payload.victim_count,
                    payload.injury_severity,
                    payload.vehicle_type,
                    payload.photo_url,
                    payload.hospital_status,
                    payload.referral_hospital_id,
                    payload.contact_number,
                ),
            )
            await db.execute(
                """
                INSERT OR REPLACE INTO dispatches (
                    crash_id, dispatch_station_id, station_name, station_phone,
                    route_provider, route_distance_meters, route_duration_seconds,
                    eta_minutes, google_maps_route_url, sms_mode, sms_body, dispatched_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.crash_id,
                    nearest_station["dispatch_station_id"],
                    nearest_station["name"],
                    ", ".join(d["to"] for d in sms_deliveries) or nearest_station["phone"],
                    route_info["provider"],
                    route_info["route_distance_meters"],
                    route_info["route_duration_seconds"],
                    eta_mins,
                    google_maps_route_url,
                    sms_mode,
                    sms_body,
                    dispatched_at,
                ),
            )
            await db.commit()

    return {
        "crash": contract_crash,
        "dispatch": {
            "dispatch_station_id": nearest_station["dispatch_station_id"],
            "station_name": nearest_station["name"],
            "alert_dispatched": True,
            "eta_minutes": eta_mins,
            "google_maps_route_url": google_maps_route_url,
            "sms_mode": sms_mode,
            "sms_deliveries": sms_deliveries,
            **route_info,
        },
    }


@app.get("/crashes")
async def list_crashes():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute("SELECT * FROM crashes ORDER BY timestamp DESC")
        rows = await cursor.fetchall()
        return [row_to_contract_dict(r) for r in rows]


@app.get("/crash/{crash_id}")
async def get_crash(crash_id: str):
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute("SELECT * FROM crashes WHERE crash_id = ?", (crash_id,))
        row = await cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="crash_id not found")
        return row_to_contract_dict(row)


@app.patch("/crash/{crash_id}/triage")
async def update_triage(crash_id: str, update: TriageUpdatePayload):
    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """
                UPDATE crashes
                SET victim_count = ?, injury_severity = ?, vehicle_type = ?,
                    photo_url = COALESCE(?, photo_url)
                WHERE crash_id = ?
                """,
                (
                    update.victim_count,
                    update.injury_severity,
                    update.vehicle_type,
                    update.photo_url,
                    crash_id,
                ),
            )
            await db.commit()
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="crash_id not found")
            row = await (
                await db.execute("SELECT * FROM crashes WHERE crash_id = ?", (crash_id,))
            ).fetchone()
            return row_to_contract_dict(row)


@app.patch("/crash/{crash_id}/status")
async def update_hospital_status(crash_id: str, update: HospitalStatusUpdatePayload):
    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """
                UPDATE crashes
                SET hospital_status = ?, referral_hospital_id = ?
                WHERE crash_id = ?
                """,
                (update.hospital_status, update.referral_hospital_id, crash_id),
            )
            await db.commit()
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="crash_id not found")
            row = await (
                await db.execute("SELECT * FROM crashes WHERE crash_id = ?", (crash_id,))
            ).fetchone()
            return row_to_contract_dict(row)


@app.get("/dispatches")
async def list_dispatches():
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute("SELECT * FROM dispatches ORDER BY dispatched_at DESC")
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@app.delete("/crashes/clear-load-test")
async def clear_load_test_crashes():
    async with db_write_lock:
        async with aiosqlite.connect(DB_PATH) as db:
            c1 = await db.execute("DELETE FROM crashes WHERE crash_id LIKE 'LOAD_CRASH_%'")
            c2 = await db.execute("DELETE FROM dispatches WHERE crash_id LIKE 'LOAD_CRASH_%'")
            await db.commit()
            return {
                "deleted_crashes": c1.rowcount,
                "deleted_dispatches": c2.rowcount,
            }
