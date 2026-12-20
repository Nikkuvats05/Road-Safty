import asyncio
import random
import time
from datetime import datetime, timezone

import httpx

BASE_URL = "https://road-safty-hack.onrender.com"  # Replace with deployed backend URL
TOTAL_CRASHES = 60                  # Simulates 50+ simultaneous crashes here

INJURY_SEVERITIES = ["bleeding", "unconscious", "trapped", "minor"] 
VEHICLE_TYPES = ["two_wheeler", "car", "truck", "pedestrian"]
HOSPITAL_STATUSES = ["pending", "accepted", "referred"]


def build_crash_payload(index: int) -> dict:
    hospital_status = random.choice(HOSPITAL_STATUSES)
    return {
        "crash_id": f"LOAD_CRASH_{index:03d}",
        "latitude": round(28.50 + random.uniform(0.0, 0.30), 6),
        "longitude": round(77.05 + random.uniform(0.0, 0.30), 6),
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "victim_count": random.choice([1, 2, 3, 4]),
        "injury_severity": random.choice(INJURY_SEVERITIES),
        "vehicle_type": random.choice(VEHICLE_TYPES),
        "photo_url": None,
        "hospital_status": hospital_status,
        "referral_hospital_id": (
            f"HOSP_REF_{random.randint(1, 5):02d}"
            if hospital_status == "referred"
            else None
        ),
        "contact_number": f"+9198{random.randint(10000000, 99999999)}",
    }


async def send_single_crash(client: httpx.AsyncClient, payload: dict) -> dict:
    start = time.perf_counter()
    try:
        resp = await client.post(f"{BASE_URL}/crash/alert", json=payload)
        elapsed_ms = (time.perf_counter() - start) * 1000
        return {
            "crash_id": payload["crash_id"],
            "status_code": resp.status_code,
            "ok": resp.status_code in (200, 201),
            "elapsed_ms": elapsed_ms,
            "error": None if resp.status_code in (200, 201) else resp.text[:120],
        }
    except Exception as exc:
        elapsed_ms = (time.perf_counter() - start) * 1000
        return {
            "crash_id": payload["crash_id"],
            "status_code": 0,
            "ok": False,
            "elapsed_ms": elapsed_ms,
            "error": str(exc),
        }


async def run_load_test():
    payloads = [build_crash_payload(i) for i in range(1, TOTAL_CRASHES + 1)]
    expected_ids = {p["crash_id"] for p in payloads}

    print(f"Sending {TOTAL_CRASHES} simultaneous POST /crash/alert requests to {BASE_URL}...")
    limits = httpx.Limits(max_connections=100, max_keepalive_connections=100)
    async with httpx.AsyncClient(timeout=20.0, limits=limits) as client:
        t0 = time.perf_counter()
        results = await asyncio.gather(
            *(send_single_crash(client, p) for p in payloads)
        )
        total_time = time.perf_counter() - t0

        succeeded = [r for r in results if r["ok"]]
        failed = [r for r in results if not r["ok"]]
        latencies = sorted(r["elapsed_ms"] for r in results)
        avg_ms = sum(latencies) / len(latencies)
        p95_ms = latencies[int(len(latencies) * 0.95) - 1]

        print("\n--- Load Test Results ---")
        print(f"Total requests : {TOTAL_CRASHES}")
        print(f"Succeeded      : {len(succeeded)}")
        print(f"Failed         : {len(failed)}")
        print(f"Total duration : {total_time:.2f}s")
        print(f"Avg latency    : {avg_ms:.1f} ms")
        print(f"P95 latency    : {p95_ms:.1f} ms")

        if failed:
            print("\nSample failures:")
            for f in failed[:5]:
                print(f"  - {f['crash_id']} (HTTP {f['status_code']}): {f['error']}")

        # Verify zero data loss via GET /crashes
        print("\nVerifying database persistence via GET /crashes...")
        verify_resp = await client.get(f"{BASE_URL}/crashes")
        if verify_resp.status_code == 200:
            stored_records = verify_resp.json()
            stored_ids = {r["crash_id"] for r in stored_records}
            missing_ids = expected_ids - stored_ids
            print(f"Stored matching crash_ids : {len(expected_ids - missing_ids)} / {TOTAL_CRASHES}")
            if missing_ids:
                print(f"DATA LOSS DETECTED ({len(missing_ids)} missing): {sorted(missing_ids)[:10]}")
            else:
                print("PASS: Zero data loss confirmed across all simulated crashes.")
        else:
            print(f"Could not verify via GET /crashes (HTTP {verify_resp.status_code})")


if __name__ == "__main__":
    asyncio.run(run_load_test())
