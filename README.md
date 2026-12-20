# Crash2Care — Golden Hour Emergency Response System
**Road Safety Hackathon 2027 | Theme 03: Emergency Care that Saves Crash Victims**

An end-to-end automated crash detection, ambulance dispatch, bystander triage, and hospital readiness platform connecting a **native Android APK**, a **FastAPI backend on Render**, and a **React web portal on Vercel** around a single **11-field Master API Contract**.

- **GitHub Repository:** https://github.com/Nikkuvats05/Road-Safty
- **Live Web App (Portal):** https://crash2care.vercel.app/
- **Live Backend API:** https://road-safty-hack.onrender.com
- **Interactive API Docs (Swagger):** https://road-safty-hack.onrender.com/docs
- **Demo Video Link (≤ 2 min):** `[ADD_DEMO_VIDEO_LINK_HERE]`
- **PPT / Pitch Deck Link (≤ 10 slides):** https://docs.google.com/presentation/d/1WimLzB-WyYJpI6lbtrioqBqQJJn1as6A/edit?usp=sharing&ouid=116966725240831028394&rtpof=true&sd=true

---

## Table of Contents
1. [Theme, Problem & Root Causes](#1-theme-problem--root-causes)
2. [Solution Overview & End-to-End Architecture](#2-solution-overview--end-to-end-architecture)
3. [Master API Contract & Endpoints](#3-master-api-contract--endpoints)
4. [How to Use & Test the Application](#4-how-to-use--test-the-application)
5. [How to Install the Android APK](#5-how-to-install-the-android-apk)
6. [Local Setup, Environment Variables & Deployment](#6-local-setup-environment-variables--deployment)
7. [Routing, SMS, Live GPS & Security Notes](#7-routing-sms-live-gps--security-notes)
8. [Repository Structure](#8-repository-structure)
9. [Components & Cost Breakdown](#9-components--cost-breakdown)
10. [Results, Testing & Honest Limitations](#10-results-testing--honest-limitations)
11. [Demo Video & Pitch Deck Guide](#11-demo-video--pitch-deck-guide)
12. [Team Members & Contributions](#12-team-members--contributions)

---

## 1. Theme, Problem & Root Causes

- **Theme:** Theme 03 — Emergency Care that Saves Crash Victims.
- **Target Road Users:** Two-wheeler riders, car occupants, commercial truck drivers, and pedestrians—especially on rural roads and highways.
- **Problem Statement:** Road crash severity in India has risen sharply (36.3 deaths per 100 accidents in 2024). During the golden hour, victims are frequently unconscious or trapped and cannot call `108`, mobile data drops in dead zones, ambulances are dispatched without live routing context, and Emergency Rooms receive zero advance warning.
- **Root Causes & How Crash2Care Fixes Them:**
  - *Reporting delay:* Background impact detection + lock-screen wake-up + 20-second cancelable alarm (**I AM SAFE**).
  - *Data blackouts:* Online `POST /crash/alert` dispatch with automatic fallback to **native offline cellular SMS**.
  - *Blind dispatch:* Haversine nearest-station lookup + OSRM / Google Maps routing + clickable Google Maps navigation links.
  - *Unprepared ERs:* Zero-install bystander triage, ER doctor Accept/Refer actions, and a 3-second polling hospital dashboard.

---

## 2. Solution Overview & End-to-End Architecture

```text
[Android APK: Sensors + GPS + 20s Alarm]
       │
       ├── Online (Data / Wi-Fi) ──► POST /crash/alert ──► [FastAPI Backend (Render)]
       │                                                       ├── Haversine Nearest Control Room
       └── Offline (SIM Only) ───► Native SMS (108 / ICE)    ├── OSRM / Google Maps Route & ETA
                                                               ├── SMS Dispatch (Twilio / TextBee / Mock)
                                                               └── SQLite WAL + dispatches log
                                                                       │
                        ┌──────────────────────────────────────────────┴──────────────────────────────────────────────┐
                        ▼                                                                                             ▼
       [Bystander Triage & ER Doctor UI]                                                             [Hospital Alert Dashboard]
       • PATCH /crash/{crash_id}/triage                                                              • Polls GET /crashes every 3s
       • PATCH /crash/{crash_id}/status                                                              • KPIs, filters & map links


### How Our System Fixes Each Cause
....................................

| Root Cause | Our Engineering Solution |
| :--- | :--- |
| Unconscious victim / delayed reporting | On-device **accelerometer + gyroscope + GPS speed-drop detection** with a 20-second loud alarm and **"I am Safe"** cancel button. |
| Mobile data dead zones | Automatic **native offline SMS fallback** that formats crash data into plain text and sends it over cellular to 108 and emergency contacts. |
| Blind, slow dispatch | **FastAPI backend** picks the nearest ambulance control room via Haversine distance, computes the fastest driving route (**OSRM / Google Maps**), logs dispatch details, and sends automated alerts. |
| Missing scene context & ER delays | Zero-install **mobile web triage form** for bystanders (`PATCH /crash/{crash_id}/triage`), **ER doctor accept/refer UI** (`PATCH /crash/{crash_id}/status`), and a **real-time hospital dashboard** polling every 3 seconds. |

**Target Road Users:** Two-wheeler riders, car occupants, commercial truck drivers, and pedestrians—especially on rural roads and highways.
