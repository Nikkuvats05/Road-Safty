# Golden Hour Emergency Response System
> **Theme 03: Emergency Care that Saves Crash Victims** — *Road Safety Hackathon 2027*

An automated crash-to-hospital response platform that detects severe impacts, dispatches the nearest 108/trauma control room (even without mobile data), enables one-tap bystander triage in any browser, and prepares Emergency Rooms in real time.

---

## 1. The Problem & Root Causes

In 2024, road crash severity in India reached **36.3 deaths per 100 accidents**, up from **21.6 in 2005**. Crashes are not just happening—they are becoming deadlier because of four specific breakdowns during the **golden hour**:

1. **Detection & Reporting Delay:** Unconscious or trapped victims cannot dial **108**, and bystanders often panic or cannot communicate exact GPS coordinates on highways and rural roads.
2. **Data Blackouts:** In low-connectivity zones, app-based alerts fail silently when mobile data drops—even when basic cellular voice/SMS signal is still available.
3. **Blind Ambulance Dispatch:** Control rooms receive incomplete information (unknown victim count, injury severity, or vehicle type) and ambulances lack automated, fastest-route dispatch links.
4. **Unprepared ERs & Referral Friction:** Hospitals rarely receive advance warning or injury context before an ambulance arrives, delaying trauma readiness and inter-hospital referrals.

### How Our System Fixes Each Cause

| Root Cause | Our Engineering Solution |
| :--- | :--- |
| Unconscious victim / delayed reporting | On-device **accelerometer + gyroscope + GPS speed-drop detection** with a 20-second loud alarm and **"I am Safe"** cancel button. |
| Mobile data dead zones | Automatic **native offline SMS fallback** that formats crash data into plain text and sends it over cellular to 108 and emergency contacts. |
| Blind, slow dispatch | **FastAPI backend** picks the nearest ambulance control room via Haversine distance, computes the fastest driving route (**OSRM / Google Maps**), logs dispatch details, and sends automated alerts. |
| Missing scene context & ER delays | Zero-install **mobile web triage form** for bystanders (`PATCH /crash/{crash_id}/triage`), **ER doctor accept/refer UI** (`PATCH /crash/{crash_id}/status`), and a **real-time hospital dashboard** polling every 3 seconds. |

**Target Road Users:** Two-wheeler riders, car occupants, commercial truck drivers, and pedestrians—especially on rural roads and highways.

---

## 2. System Architecture & End-to-End Flow

All four components communicate through one strict **Master API Contract** (11 exact fields) so the mobile app, backend, triage web app, and hospital dashboard stay synchronized.

```text
[1. IMPACT DETECTION — Android App]
    Accelerometer (~3.5G) + Gyroscope (4.0 rad/s) + GPS Speed Drop (15 km/h)
            │
            ▼
[2. 20-SECOND CANCELATION TIMER]
    Loud alarm + "I am Safe" button
    • Tapped      ──► Alert canceled, sensor flag resets
    • Not tapped  ──► Dispatch alert
            │
            ├── Online (Wi-Fi / Mobile Data) ──► POST /crash/alert (60s OkHttp timeout)
            └── Offline (No Data, SIM active) ─► Native plain-text SMS to 108 & ICE contacts
            │
            ▼
[3. DISPATCH, ROUTING & STORAGE — FastAPI Backend (Render)]
    • asyncio.Lock() writes crash record to SQLite (WAL mode)
    • Selects nearest ambulance station via Haversine distance
    • Computes fastest route via OSRM (or Google Maps Directions API with live traffic)
    • Logs station ID, ETA, Google Maps URL & SMS body in `dispatches` table
    • Triggers background SMS task (Twilio live or safe Mock SMS mode)
    • Returns HTTP 201: {"crash": ..., "dispatch": ...}
            │
            ├───────────────────────────────────────────┐
            ▼                                           ▼
[4. BYSTANDER TRIAGE — Web App]             [6. HOSPITAL ALERT DASHBOARD]
    No app download; mobile-first UI            Desktop UI polls GET /crashes every 3s
    • Victim count: 1 / 2 / 3+                  • Live severity icons & victim count
    • Severity: bleeding / unconscious /        • Vehicle type & hospital status
      trapped / minor                           • Verified with 50+ concurrent crash
    • Vehicle: two_wheeler / car / truck /        synthetic load test
      pedestrian + optional photo_url
    • Calls PATCH /crash/{crash_id}/triage
            │
            ▼
[5. ER DOCTOR REFERRAL — Web App]
    • Reviews case & optional photo_url
    • Taps "Accept" or "Refer to Major Hospital" (+ referral_hospital_id)
    • Calls PATCH /crash/{crash_id}/status
    .
    .
    .
    
