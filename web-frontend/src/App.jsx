import React, { useEffect, useRef, useState } from "react";

const BASE_URL =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? "http://localhost:8000"
    : "https://road-safty-hack.onrender.com";

const POLL_INTERVAL_MS = 3000;
const GPS_REFRESH_INTERVAL_MS = 5000;
const STORAGE_KEY = "crash2care_user_contacts_v1";

const DEFAULT_CONTACTS = {
  contact_number: "",
  official_ambulance: "108",
  family_contact: "",
  official_police: "112",
};

const MAJOR_HOSPITALS = [
  { id: "HOSP_TRAUMA_01", name: "District Trauma Centre (Level 1 — ICU & Neuro)" },
  { id: "HOSP_CIVIL_02", name: "Civil Hospital Emergency Wing (24x7 Trauma)" },
  { id: "HOSP_CITY_03", name: "City Multi-Specialty Hospital (Ortho & Surgery)" },
  { id: "HOSP_HIGHWAY_04", name: "Highway Trauma Care Unit (Blood Bank)" },
];

const INJURY_META = {
  bleeding: { icon: "🩸", label: "Bleeding", badge: "bg-red-900/60 text-red-200 border-red-500" },
  unconscious: { icon: "😵", label: "Unconscious", badge: "bg-purple-900/60 text-purple-200 border-purple-500" },
  trapped: { icon: "🚧", label: "Trapped", badge: "bg-orange-900/60 text-orange-200 border-orange-500" },
  minor: { icon: "🩹", label: "Minor", badge: "bg-emerald-900/60 text-emerald-200 border-emerald-500" },
};

const VEHICLE_META = {
  two_wheeler: { icon: "🏍️", label: "Two Wheeler" },
  car: { icon: "🚗", label: "Car" },
  truck: { icon: "🚚", label: "Truck" },
  pedestrian: { icon: "🚶", label: "Pedestrian" },
};

const STATUS_BADGE = {
  pending: "bg-yellow-500/20 text-yellow-300 border-yellow-500/60",
  accepted: "bg-emerald-500/20 text-emerald-300 border-emerald-500/60",
  referred: "bg-blue-500/20 text-blue-300 border-blue-500/60",
};

function loadSavedContacts() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONTACTS;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONTACTS, ...parsed };
  } catch {
    return DEFAULT_CONTACTS;
  }
}

function saveContactsToStorage(contacts) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(contacts));
    return true;
  } catch {
    return false;
  }
}

function compressImageFile(file, maxDimension = 900, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image format. Please choose JPG or PNG."));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function useBeepAlarm() {
  const audioCtxRef = useRef(null);
  const beepIntervalRef = useRef(null);

  const playSingleBeep = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") ctx.resume();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {
      // Browser autoplay policy fallback
    }
  };

  const startAlarm = () => {
    stopAlarm();
    playSingleBeep();
    beepIntervalRef.current = setInterval(playSingleBeep, 600);
  };

  const stopAlarm = () => {
    if (beepIntervalRef.current) {
      clearInterval(beepIntervalRef.current);
      beepIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  };

  return { startAlarm, stopAlarm };
}

export default function App() {
  const [activeTab, setActiveTab] = useState("detect"); // detect | triage | doctor | dashboard | dispatches

  // Global crash & dispatch records
  const [crashes, setCrashes] = useState([]);
  const [dispatches, setDispatches] = useState([]);
  const [activeCrashId, setActiveCrashId] = useState("");
  const [lastSynced, setLastSynced] = useState(null);
  const [networkError, setNetworkError] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState("");

  // --- TAB 1: Persistent Contacts, Real Live GPS (5s Auto-Refresh) & 20s Timer ---
  const [contacts, setContacts] = useState(loadSavedContacts);
  const [saveNotice, setSaveNotice] = useState("");
  const [coords, setCoords] = useState(null);
  const [gpsAccuracy, setGpsAccuracy] = useState(null);
  const [gpsLastUpdated, setGpsLastUpdated] = useState("");
  const [gpsStatus, setGpsStatus] = useState("detecting"); // detecting | locked | error
  const [gpsNotice, setGpsNotice] = useState("Detecting live device GPS...");

  const [isAlertActive, setIsAlertActive] = useState(false);
  const [countdown, setCountdown] = useState(20);
  const [dispatching, setDispatching] = useState(false);
  const [detectMsg, setDetectMsg] = useState("");
  const [lastDispatch, setLastDispatch] = useState(null);
  const dispatchedGuardRef = useRef(false);
  const { startAlarm, stopAlarm } = useBeepAlarm();

  // --- TAB 2: Bystander Triage & Live Camera Modal ---
  const [victim_count, setVictimCount] = useState(1);
  const [isCustomVictim, setIsCustomVictim] = useState(false);
  const [customVictimInput, setCustomVictimInput] = useState("4");
  const [injury_severity, setInjurySeverity] = useState("bleeding");
  const [vehicle_type, setVehicleType] = useState("two_wheeler");
  const [photo_url, setPhotoUrl] = useState("");
  const [photoFileName, setPhotoFileName] = useState("");
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [triageSaving, setTriageSaving] = useState(false);
  const [triageStatusMsg, setTriageStatusMsg] = useState("");

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [cameraFacingMode, setCameraFacingMode] = useState("environment");
  const [cameraStream, setCameraStream] = useState(null);
  const cameraStreamRef = useRef(null);
  const videoRef = useRef(null);
  const cameraFallbackInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  // --- TAB 3: ER Doctor Referral ---
  const [referral_hospital_id, setReferralHospitalId] = useState("");
  const [doctorSaving, setDoctorSaving] = useState(false);
  const [doctorStatusMsg, setDoctorStatusMsg] = useState("");

  // --- TAB 4: Hospital Dashboard Filter & Photo Modal ---
  const [statusFilter, setStatusFilter] = useState("all");
  const [previewPhoto, setPreviewPhoto] = useState(null);

  const updateContactField = (field, value) => {
    setContacts((prev) => {
      const updated = { ...prev, [field]: value };
      saveContactsToStorage(updated);
      return updated;
    });
  };

  const handleSaveContacts = (e) => {
    if (e) e.preventDefault();
    const ok = saveContactsToStorage(contacts);
    setSaveNotice(
      ok
        ? "Contacts saved permanently on this device."
        : "Unable to persist contacts in browser storage."
    );
    setTimeout(() => setSaveNotice(""), 3000);
  };

  const handleResetDefaults = () => {
    setContacts(DEFAULT_CONTACTS);
    saveContactsToStorage(DEFAULT_CONTACTS);
    setSaveNotice("Contacts reset to default values.");
    setTimeout(() => setSaveNotice(""), 3000);
  };

  // Update GPS state from a GeolocationPosition object
  const applyGpsPosition = (pos) => {
    const fresh = {
      lat: Number(pos.coords.latitude.toFixed(6)),
      lng: Number(pos.coords.longitude.toFixed(6)),
    };
    setCoords(fresh);
    setGpsAccuracy(Math.round(pos.coords.accuracy));
    setGpsLastUpdated(new Date().toLocaleTimeString());
    setGpsStatus("locked");
    setGpsNotice("Auto-refresh every 5s");
    return fresh;
  };

  // Real Live Device GPS (Manual or Silent Background Tick)
  const requestLiveGps = (silent = false) => {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        if (!silent) {
          setGpsStatus("error");
          setGpsNotice("Geolocation is not supported by this browser.");
        }
        resolve(null);
        return;
      }

      if (!silent) {
        setGpsStatus("detecting");
        setGpsNotice("Fetching live device GPS...");
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve(applyGpsPosition(pos));
        },
        (err) => {
          if (!silent) {
            setGpsStatus("error");
            if (err.code === 1) {
              setGpsNotice("Location permission blocked. Please allow GPS access in browser settings.");
            } else {
              setGpsNotice("Unable to acquire GPS signal. Tap Lock GPS to retry.");
            }
          }
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: silent ? 4500 : 10000, maximumAge: 0 }
      );
    });
  };

  // Continuous GPS watch + explicit 5-second auto-refresh interval
  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsStatus("error");
      setGpsNotice("Geolocation is not supported by this browser.");
      return;
    }

    requestLiveGps(false);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => applyGpsPosition(pos),
      () => {},
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );

    const refreshTimer = setInterval(() => {
      requestLiveGps(true);
    }, GPS_REFRESH_INTERVAL_MS);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      clearInterval(refreshTimer);
    };
  }, []);

  // --- LIVE CAMERA (Works on Laptop Webcam & Mobile Rear/Front Camera) ---
  const stopCameraStream = () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraStream(null);
    setCameraOpen(false);
    setCameraStarting(false);
  };

  const openLiveCamera = async (requestedFacing = cameraFacingMode) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      // Fallback for older browsers without WebRTC camera API
      cameraFallbackInputRef.current?.click();
      return;
    }

    // Stop any previous active stream before opening
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }

    setCameraOpen(true);
    setCameraStarting(true);
    setCameraError("");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: requestedFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setCameraStream(stream);
    } catch (err) {
      // Retry with generic video constraint if ideal facingMode fails on desktop
      try {
        const fallbackStream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
        cameraStreamRef.current = fallbackStream;
        setCameraStream(fallbackStream);
      } catch (err2) {
        setCameraError(
          err2.name === "NotAllowedError"
            ? "Camera permission denied. Please allow camera access in your browser bar."
            : `Could not open camera (${err2.message}). You can use Upload JPG / PNG instead.`
        );
      }
    } finally {
      setCameraStarting(false);
    }
  };

  // Attach active MediaStream to <video> element once modal mounts
  useEffect(() => {
    if (cameraOpen && videoRef.current && cameraStream) {
      videoRef.current.srcObject = cameraStream;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraOpen, cameraStream]);

  // Cleanup camera & alarm on unmount
  useEffect(() => {
    return () => {
      stopAlarm();
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const handleSwitchCamera = () => {
    const nextFacing = cameraFacingMode === "environment" ? "user" : "environment";
    setCameraFacingMode(nextFacing);
    openLiveCamera(nextFacing);
  };

  const handleCaptureFromCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError("Camera feed is still loading. Please wait a second and tap Capture.");
      return;
    }

    const maxDimension = 900;
    let width = video.videoWidth;
    let height = video.videoHeight;
    if (width > maxDimension || height > maxDimension) {
      if (width > height) {
        height = Math.round((height * maxDimension) / width);
        width = maxDimension;
      } else {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, width, height);

    const capturedDataUrl = canvas.toDataURL("image/jpeg", 0.72);
    setPhotoUrl(capturedDataUrl);
    setPhotoFileName(`camera_${new Date().toISOString().slice(11, 19).replace(/:/g, "-")}.jpg`);
    setTriageStatusMsg("");
    stopCameraStream();
  };

  // Fetch crashes & dispatches
  const fetchCrashes = async () => {
    try {
      const res = await fetch(`${BASE_URL}/crashes`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setCrashes(list);
      setLastSynced(new Date().toLocaleTimeString());
      setNetworkError("");
      setActiveCrashId((prev) => {
        if (prev && list.some((c) => c.crash_id === prev)) return prev;
        return list[0]?.crash_id ?? "";
      });
      return true;
    } catch (err) {
      setNetworkError(
        `Backend is waking up or unreachable (Render free tier takes 30-50s on cold start). Error: ${err.message}`
      );
      return false;
    }
  };

  const fetchDispatches = async () => {
    try {
      const res = await fetch(`${BASE_URL}/dispatches`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setDispatches(Array.isArray(data) ? data : []);
      return true;
    } catch {
      return false;
    }
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    setRefreshFeedback("");
    const [okCrashes] = await Promise.all([fetchCrashes(), fetchDispatches()]);
    setIsRefreshing(false);
    setRefreshFeedback(okCrashes ? "Synced!" : "Retry failed");
    setTimeout(() => setRefreshFeedback(""), 2200);
  };

  useEffect(() => {
    fetchCrashes();
    fetchDispatches();
    const timer = setInterval(() => {
      fetchCrashes();
      fetchDispatches();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  // 20-Second Countdown Effect
  useEffect(() => {
    if (!isAlertActive) return;

    if (countdown <= 0) {
      stopAlarm();
      setIsAlertActive(false);
      if (!dispatchedGuardRef.current) {
        dispatchedGuardRef.current = true;
        triggerPostCrashAlert();
      }
      return;
    }

    const t = setTimeout(() => setCountdown((prev) => prev - 1), 1000);
    return () => clearTimeout(t);
  }, [isAlertActive, countdown]);

  const handleSimulateCrash = async () => {
    saveContactsToStorage(contacts);
    setDetectMsg("");
    setLastDispatch(null);

    let currentCoords = coords;
    if (!currentCoords) {
      currentCoords = await requestLiveGps(false);
      if (!currentCoords) {
        setDetectMsg(
          "Live GPS location is required before dispatching. Please allow Location permission and tap Lock GPS."
        );
        return;
      }
    }

    dispatchedGuardRef.current = false;
    setCountdown(20);
    setIsAlertActive(true);
    startAlarm();
  };

  const handleCancelAlert = () => {
    stopAlarm();
    setIsAlertActive(false);
    setCountdown(20);
    setDetectMsg("Alert canceled. Glad you are safe.");
  };

  const getConfiguredAlertList = () => {
    return [
      { label: "Ambulance Helpline", number: contacts.official_ambulance.trim() },
      { label: "Family Contact", number: contacts.family_contact.trim() },
      { label: "Police / Emergency", number: contacts.official_police.trim() },
    ].filter((item) => item.number.length > 0);
  };

  // POST /crash/alert
  const triggerPostCrashAlert = async () => {
    setDispatching(true);
    setDetectMsg("Dispatching emergency alert with latest GPS...");

    // Grab the freshest possible GPS reading at the moment of dispatch
    const latestCoords = (await requestLiveGps(true)) || coords;
    if (!latestCoords) {
      setDispatching(false);
      setDetectMsg("Could not read device GPS coordinates. Please enable Location and retry.");
      return;
    }

    const generatedCrashId = `CRASH_${String(Date.now()).slice(-6)}`;
    const alertList = getConfiguredAlertList();
    const primaryContact =
      contacts.contact_number.trim() ||
      contacts.family_contact.trim() ||
      "+919876543210";

    const payload = {
      crash_id: generatedCrashId,
      latitude: latestCoords.lat,
      longitude: latestCoords.lng,
      timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      victim_count: 1,
      injury_severity: null,
      vehicle_type: null,
      photo_url: null,
      hospital_status: "pending",
      referral_hospital_id: null,
      contact_number: primaryContact,
      emergency_contacts: alertList.map((item) => item.number),
    };

    const mapsLink = `https://maps.google.com/?q=${latestCoords.lat},${latestCoords.lng}`;
    const smsText = `EMERGENCY CRASH ALERT [${generatedCrashId}]! Location: ${mapsLink} | Victim Contact: ${primaryContact} | Immediate medical help needed.`;

    try {
      const res = await fetch(`${BASE_URL}/crash/alert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      setActiveCrashId(generatedCrashId);
      await Promise.all([fetchCrashes(), fetchDispatches()]);
      setLastDispatch({
        crashId: generatedCrashId,
        dispatch: data.dispatch || null,
        alertList,
        smsText,
        offline: false,
      });
      setDetectMsg("");
      setTriageStatusMsg("");
    } catch (err) {
      setLastDispatch({
        crashId: generatedCrashId,
        dispatch: null,
        alertList,
        smsText,
        offline: true,
        error: err.message,
      });
      setDetectMsg(
        `Server unreachable (${err.message}). Use the one-tap SMS buttons below to send alerts via your cellular network.`
      );
    } finally {
      setDispatching(false);
    }
  };

  // Gallery / File Picker Upload Handler
  const handlePhotoSelected = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setTriageStatusMsg("Please select a valid JPG or PNG image.");
      return;
    }

    setPhotoProcessing(true);
    setTriageStatusMsg("");
    try {
      const compressed = await compressImageFile(file);
      setPhotoUrl(compressed);
      setPhotoFileName(file.name);
    } catch (err) {
      setTriageStatusMsg(err.message || "Failed to process image.");
    } finally {
      setPhotoProcessing(false);
      e.target.value = "";
    }
  };

  const handleRemovePhoto = () => {
    setPhotoUrl("");
    setPhotoFileName("");
  };

  // PATCH /crash/{crash_id}/triage
  const handleTriageSubmit = async (e) => {
    e.preventDefault();
    if (!activeCrashId) {
      setTriageStatusMsg("Please select an active Case ID or trigger a crash alert first.");
      return;
    }

    const finalVictimCount = isCustomVictim
      ? parseInt(customVictimInput, 10)
      : Number(victim_count);

    if (!Number.isInteger(finalVictimCount) || finalVictimCount < 1) {
      setTriageStatusMsg("Please enter a valid number of victims (1 or more).");
      return;
    }

    setTriageSaving(true);
    setTriageStatusMsg("");

    const payload = {
      victim_count: finalVictimCount,
      injury_severity,
      vehicle_type,
      photo_url: photo_url || null,
    };

    try {
      const res = await fetch(`${BASE_URL}/crash/${encodeURIComponent(activeCrashId)}/triage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      await fetchCrashes();
      setTriageStatusMsg(
        `Triage update saved successfully for ${activeCrashId} (${finalVictimCount} victim${
          finalVictimCount > 1 ? "s" : ""
        }).`
      );
    } catch (err) {
      setTriageStatusMsg(
        `Failed to submit triage update (${err.message}). Please verify the Case ID exists on the server.`
      );
    } finally {
      setTriageSaving(false);
    }
  };

  // PATCH /crash/{crash_id}/status
  const handleDoctorAction = async (newStatus) => {
    if (!activeCrashId) {
      setDoctorStatusMsg("Please select a crash case first.");
      return;
    }
    if (newStatus === "referred" && !referral_hospital_id) {
      setDoctorStatusMsg("Please select a target hospital before referring.");
      return;
    }

    setDoctorSaving(true);
    setDoctorStatusMsg("");

    const payload = {
      hospital_status: newStatus,
      referral_hospital_id: newStatus === "referred" ? referral_hospital_id : null,
    };

    try {
      const res = await fetch(`${BASE_URL}/crash/${encodeURIComponent(activeCrashId)}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      await fetchCrashes();
      setDoctorStatusMsg(
        `Case status updated to ${newStatus.toUpperCase()}${
          newStatus === "referred" ? ` (${referral_hospital_id})` : ""
        }.`
      );
    } catch (err) {
      setDoctorStatusMsg(`Status update failed: ${err.message}`);
    } finally {
      setDoctorSaving(false);
    }
  };

  const selectedCrash = crashes.find((c) => c.crash_id === activeCrashId) || null;
  const filteredCrashes =
    statusFilter === "all"
      ? crashes
      : crashes.filter((c) => c.hospital_status === statusFilter);
  const totalVictims = crashes.reduce((sum, c) => sum + (Number(c.victim_count) || 0), 0);
  const countByStatus = (st) => crashes.filter((c) => c.hospital_status === st).length;

  // FULL-SCREEN RED FLASHING EMERGENCY OVERLAY (20s Timer)
  if (isAlertActive) {
    return (
      <div className="min-h-screen w-full bg-red-700 animate-pulse flex flex-col items-center justify-between p-6 text-white text-center select-none">
        <div className="mt-8">
          <span className="inline-block bg-black/40 border border-white/40 px-4 py-1.5 rounded-full text-xs font-extrabold tracking-widest uppercase">
            Emergency Alert Triggered
          </span>
          <h1 className="text-4xl md:text-5xl font-black mt-4 tracking-tight">
            CRASH DETECTED!
          </h1>
        </div>

        <div className="w-56 h-56 rounded-full border-8 border-yellow-300 bg-red-900/70 flex flex-col items-center justify-center shadow-2xl">
          <span className="text-8xl font-black text-yellow-300 leading-none">
            {countdown}
          </span>
          <span className="text-xs font-bold tracking-widest mt-1 text-red-100">
            SECONDS LEFT
          </span>
        </div>

        <div className="w-full max-w-md mb-6">
          <p className="text-sm md:text-base font-medium mb-6 text-red-100">
            Emergency alerts will be dispatched to your saved contacts and nearest 108 control room when the timer reaches 0. Tap below if you are safe.
          </p>
          <button
            type="button"
            onClick={handleCancelAlert}
            className="w-full py-5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xl font-black shadow-2xl border-2 border-emerald-300 transition"
          >
            I AM SAFE — CANCEL ALERT
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans">
      {/* LIVE CAMERA CAPTURE MODAL (Laptop Webcam + Mobile Camera) */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-slate-900 border border-slate-700 rounded-2xl p-4 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                📷 Live Scene Camera
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
                >
                  🔄 Flip
                </button>
                <button
                  type="button"
                  onClick={stopCameraStream}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-red-300"
                >
                  ✕ Close
                </button>
              </div>
            </div>

            {cameraError ? (
              <div className="p-4 rounded-xl bg-red-950/60 border border-red-700 text-red-200 text-xs mb-3">
                {cameraError}
              </div>
            ) : (
              <div className="relative bg-black rounded-xl overflow-hidden border border-slate-800 mb-4">
                {cameraStarting && (
                  <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300 bg-black/70 z-10">
                    Starting camera...
                  </div>
                )}
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-72 object-cover bg-black"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={stopCameraStream}
                className="py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={cameraStarting || Boolean(cameraError)}
                onClick={handleCaptureFromCamera}
                className="py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-sm disabled:opacity-50"
              >
                📸 Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Lightbox Modal (for Dashboard & Doctor View Photo) */}
      {previewPhoto && (
        <div
          onClick={() => setPreviewPhoto(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-2xl w-full bg-slate-900 border border-slate-700 rounded-2xl p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-3">
              <span className="font-mono text-sm font-bold text-white">
                Scene Photo — {previewPhoto.crashId}
              </span>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
              >
                ✕ Close
              </button>
            </div>
            <img
              src={previewPhoto.src}
              alt="Crash scene"
              className="w-full max-h-[75vh] object-contain rounded-xl border border-slate-800 bg-black"
            />
          </div>
        </div>
      )}

      {/* Top Navbar */}
      <header className="bg-slate-900 border-b border-slate-800 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="bg-red-600 text-white text-xs font-black px-2.5 py-1 rounded">
              LIVE
            </span>
            <div>
              <h1 className="text-lg font-bold leading-tight">Crash2Care</h1>
              <p className="text-xs text-slate-400">
                Golden Hour Emergency Response Platform
              </p>
            </div>
          </div>

          <nav className="flex flex-wrap gap-2">
            {[
              { id: "detect", label: "🚨 20s Alert" },
              { id: "triage", label: "🩹 Bystander Triage" },
              { id: "doctor", label: "🩺 ER Doctor" },
              { id: "dashboard", label: "🏥 Dashboard" },
              { id: "dispatches", label: `📡 Dispatch Logs (${dispatches.length})` },
            ].map((tab) => (
              <button
                type="button"
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-sm font-semibold transition ${
                  activeTab === tab.id
                    ? "bg-red-600 text-white shadow"
                    : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Global Network Warning */}
      {networkError && (
        <div className="max-w-7xl mx-auto px-4 mt-4">
          <div className="bg-amber-950/70 border border-amber-500/60 text-amber-200 px-4 py-2.5 rounded-lg text-xs">
            ⚠️ {networkError}
          </div>
        </div>
      )}

      {/* Case Selector (Triage & Doctor Tabs) */}
      {(activeTab === "triage" || activeTab === "doctor") && (
        <div className="max-w-3xl mx-auto px-4 mt-5">
          <div className="bg-slate-900 border border-slate-800 p-3 rounded-xl flex flex-wrap items-center gap-3">
            <label className="text-xs font-bold uppercase text-slate-400">
              Active Case ID:
            </label>
            <select
              value={activeCrashId}
              onChange={(e) => {
                setActiveCrashId(e.target.value);
                setTriageStatusMsg("");
                setDoctorStatusMsg("");
              }}
              className="flex-1 min-w-[200px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white"
            >
              {crashes.length === 0 ? (
                <option value="">No active crash records found</option>
              ) : (
                crashes.map((c) => (
                  <option key={c.crash_id} value={c.crash_id}>
                    {c.crash_id} — {c.hospital_status.toUpperCase()} (Victims: {c.victim_count ?? 1})
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              disabled={isRefreshing}
              onClick={handleManualRefresh}
              className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 active:scale-95 border border-slate-700 rounded-lg text-xs font-bold text-white transition disabled:opacity-60"
            >
              {isRefreshing
                ? "↻ Syncing..."
                : refreshFeedback
                ? `✓ ${refreshFeedback}`
                : "↻ Refresh"}
            </button>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 py-6">
        {/* ================= TAB 1: CRASH DETECTION & 20s TIMER ================= */}
        {activeTab === "detect" && (
          <div className="max-w-lg mx-auto space-y-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-2xl font-bold text-red-400">
                  Emergency Guard Setup
                </h2>
                <button
                  type="button"
                  onClick={() => requestLiveGps(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200"
                >
                  📍 Lock GPS
                </button>
              </div>

              {/* Real Live Device GPS Status Bar (Auto-Refreshes Every 5s) */}
              <div
                className={`mb-4 p-3 rounded-xl border text-xs ${
                  gpsStatus === "locked"
                    ? "bg-emerald-950/40 border-emerald-700/60 text-emerald-200"
                    : gpsStatus === "error"
                    ? "bg-red-950/40 border-red-700/60 text-red-200"
                    : "bg-slate-950 border-slate-800 text-slate-300"
                }`}
              >
                {coords ? (
                  <div className="space-y-0.5">
                    <div>
                      <span className="font-bold">Live Device GPS:</span>{" "}
                      <span className="font-mono">
                        {coords.lat}, {coords.lng}
                      </span>
                      {gpsAccuracy ? ` (±${gpsAccuracy}m)` : ""}
                    </div>
                    <div className="text-emerald-300/80">
                      ● {gpsNotice}
                      {gpsLastUpdated ? ` · Updated: ${gpsLastUpdated}` : ""}
                    </div>
                  </div>
                ) : (
                  <span>{gpsNotice}</span>
                )}
              </div>

              <form onSubmit={handleSaveContacts} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold uppercase text-slate-300 mb-1">
                    Your Phone Number (Victim Contact)
                  </label>
                  <input
                    type="tel"
                    placeholder="+919876543210"
                    value={contacts.contact_number}
                    onChange={(e) => updateContactField("contact_number", e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm font-mono text-white"
                  />
                </div>

                <div className="pt-2 border-t border-slate-800">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold uppercase text-red-400">
                      3 Emergency Alert Numbers (All Editable for Testing)
                    </span>
                    <button
                      type="button"
                      onClick={handleResetDefaults}
                      className="text-xs text-slate-400 hover:text-slate-200 underline"
                    >
                      Reset Defaults
                    </button>
                  </div>
                  <p className="text-xs text-slate-400 mb-3">
                    Saved automatically on this device. Replace 108 / 112 with family numbers during live testing.
                  </p>

                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        1. Official Ambulance Helpline (Default: 108)
                      </label>
                      <input
                        type="tel"
                        placeholder="108 or +9198XXXXXXXX"
                        value={contacts.official_ambulance}
                        onChange={(e) => updateContactField("official_ambulance", e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm font-mono text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        2. Family Emergency Contact
                      </label>
                      <input
                        type="tel"
                        placeholder="+9198XXXXXXXX"
                        value={contacts.family_contact}
                        onChange={(e) => updateContactField("family_contact", e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm font-mono text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        3. Police / National Emergency (Default: 112)
                      </label>
                      <input
                        type="tel"
                        placeholder="112 or +9198XXXXXXXX"
                        value={contacts.official_police}
                        onChange={(e) => updateContactField("official_police", e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm font-mono text-white"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-sm font-bold transition"
                >
                  Save Emergency Contacts
                </button>

                {saveNotice && (
                  <p className="text-xs text-emerald-400 font-semibold text-center">
                    ✓ {saveNotice}
                  </p>
                )}
              </form>

              <div className="mt-5 pt-5 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleSimulateCrash}
                  disabled={dispatching}
                  className="w-full py-4 rounded-xl bg-red-600 hover:bg-red-500 active:scale-95 text-white text-lg font-black shadow-lg transition disabled:opacity-50"
                >
                  {dispatching ? "Dispatching Alert..." : "🚨 Simulate Crash Impact (20s Demo)"}
                </button>

                {detectMsg && (
                  <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-200">
                    {detectMsg}
                  </div>
                )}
              </div>
            </div>

            {/* Dispatch Confirmation & SMS Status Card */}
            {lastDispatch && (
              <div className="bg-slate-900 border-2 border-emerald-500/70 rounded-2xl p-5 shadow-xl space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-extrabold text-emerald-400">
                    {lastDispatch.offline
                      ? "Offline SMS Fallback Ready"
                      : "Emergency Alert Dispatched"}
                  </h3>
                  <span className="font-mono text-xs font-bold bg-emerald-950 text-emerald-300 border border-emerald-600 px-2.5 py-1 rounded">
                    {lastDispatch.crashId}
                  </span>
                </div>

                {lastDispatch.dispatch && (
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 text-xs space-y-1.5">
                    <p>
                      <span className="text-slate-400">Nearest Station:</span>{" "}
                      <strong>{lastDispatch.dispatch.station_name || lastDispatch.dispatch.dispatch_station_id}</strong>
                    </p>
                    <p>
                      <span className="text-slate-400">Estimated ETA:</span>{" "}
                      <strong>{lastDispatch.dispatch.eta_minutes} min</strong> ({lastDispatch.dispatch.provider})
                    </p>
                    <p>
                      <span className="text-slate-400">Backend SMS Mode:</span>{" "}
                      <strong className="uppercase text-emerald-400">
                        {lastDispatch.dispatch.sms_mode || "mock_sms"}
                      </strong>
                    </p>
                    {lastDispatch.dispatch.google_maps_route_url && (
                      <a
                        href={lastDispatch.dispatch.google_maps_route_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-block text-blue-400 hover:underline font-semibold pt-1"
                      >
                        Open Fastest Ambulance Route on Google Maps ↗
                      </a>
                    )}
                  </div>
                )}

                {lastDispatch.dispatch?.sms_deliveries?.length > 0 && (
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 text-xs space-y-1.5">
                    <p className="font-bold text-slate-300 uppercase">Backend SMS Delivery Log</p>
                    {lastDispatch.dispatch.sms_deliveries.map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between border-t border-slate-800 pt-1.5">
                        <span className="font-mono text-slate-200">{item.to}</span>
                        <span
                          className={`font-semibold ${
                            item.status === "sent"
                              ? "text-emerald-400"
                              : item.status === "mock_logged" || item.status === "skipped_shortcode"
                              ? "text-amber-300"
                              : "text-red-400"
                          }`}
                        >
                          {item.status} {item.detail ? `(${item.detail})` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {lastDispatch.alertList.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase text-slate-400">
                      Instant Mobile SIM SMS (One-Tap Fallback)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {lastDispatch.alertList.map((item, idx) => (
                        <a
                          key={idx}
                          href={`sms:${encodeURIComponent(item.number)}?body=${encodeURIComponent(lastDispatch.smsText)}`}
                          className="text-center py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition"
                        >
                          📩 SMS {item.number}
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab("triage")}
                    className="py-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
                  >
                    Open Bystander Triage →
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("dispatches")}
                    className="py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-sm font-bold"
                  >
                    View Dispatch Logs →
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= TAB 2: BYSTANDER ONE-TAP TRIAGE ================= */}
        {activeTab === "triage" && (
          <form
            onSubmit={handleTriageSubmit}
            className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl"
          >
            <h2 className="text-xl font-bold text-white mb-1">
              Bystander One-Tap Triage
            </h2>
            <p className="text-xs text-slate-400 mb-5 font-mono">
              PATCH /crash/{activeCrashId || "{crash_id}"}/triage
            </p>

            {/* 1. Number of Victims */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">1. Number of Victims</p>
              <div className="grid grid-cols-4 gap-2.5">
                {[1, 2, 3].map((num) => (
                  <button
                    type="button"
                    key={num}
                    onClick={() => {
                      setIsCustomVictim(false);
                      setVictimCount(num);
                    }}
                    className={`py-3.5 rounded-xl text-lg font-black border-2 transition ${
                      !isCustomVictim && victim_count === num
                        ? "bg-red-600 border-red-400 text-white"
                        : "bg-slate-950 border-slate-700 text-slate-300"
                    }`}
                  >
                    {num}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setIsCustomVictim(true)}
                  className={`py-3.5 rounded-xl text-sm font-black border-2 transition ${
                    isCustomVictim
                      ? "bg-red-600 border-red-400 text-white"
                      : "bg-slate-950 border-slate-700 text-slate-300"
                  }`}
                >
                  Custom
                </button>
              </div>

              {isCustomVictim && (
                <div className="mt-3">
                  <label className="block text-xs text-slate-400 mb-1">
                    Enter exact number of victims (e.g., 4, 5, 8):
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="99"
                    value={customVictimInput}
                    onChange={(e) => setCustomVictimInput(e.target.value)}
                    placeholder="Enter count"
                    className="w-full bg-slate-950 border border-red-500/70 rounded-xl px-4 py-2.5 text-base font-mono text-white"
                  />
                </div>
              )}
            </div>

            {/* 2. Injury Severity */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">2. Injury Severity</p>
              <div className="grid grid-cols-2 gap-3">
                {Object.entries(INJURY_META).map(([key, meta]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setInjurySeverity(key)}
                    className={`p-4 rounded-xl border-2 flex flex-col items-center transition ${
                      injury_severity === key
                        ? "bg-red-600 border-red-400 text-white"
                        : "bg-slate-950 border-slate-700 text-slate-300"
                    }`}
                  >
                    <span className="text-3xl mb-1">{meta.icon}</span>
                    <span className="text-sm font-bold">{meta.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Vehicle Type */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">3. Vehicle Type</p>
              <div className="grid grid-cols-2 gap-3">
                {Object.entries(VEHICLE_META).map(([key, meta]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() => setVehicleType(key)}
                    className={`p-4 rounded-xl border-2 flex flex-col items-center transition ${
                      vehicle_type === key
                        ? "bg-blue-600 border-blue-400 text-white"
                        : "bg-slate-950 border-slate-700 text-slate-300"
                    }`}
                  >
                    <span className="text-3xl mb-1">{meta.icon}</span>
                    <span className="text-sm font-bold">{meta.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Scene Photo (Live Camera Modal + Gallery Upload) */}
            <div className="mb-5">
              <p className="text-sm font-semibold mb-2">
                4. Scene Photo (Live Camera or JPG/PNG Upload — Optional)
              </p>

              {/* Hidden fallback & gallery file inputs */}
              <input
                ref={cameraFallbackInputRef}
                type="file"
                accept="image/jpeg,image/png,image/*"
                capture="environment"
                onChange={handlePhotoSelected}
                className="hidden"
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/jpeg,image/png,image/*"
                onChange={handlePhotoSelected}
                className="hidden"
              />

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={photoProcessing}
                  onClick={() => openLiveCamera("environment")}
                  className="py-3 px-3 rounded-xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                >
                  📷 Take Photo
                </button>
                <button
                  type="button"
                  disabled={photoProcessing}
                  onClick={() => galleryInputRef.current?.click()}
                  className="py-3 px-3 rounded-xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                >
                  🖼️ Upload JPG / PNG
                </button>
              </div>

              {photoProcessing && (
                <p className="text-xs text-slate-400 mt-2">Compressing photo...</p>
              )}

              {photo_url && (
                <div className="mt-3 bg-slate-950 border border-slate-700 rounded-xl p-2.5">
                  <img
                    src={photo_url}
                    alt="Selected crash scene"
                    className="w-full h-44 object-cover rounded-lg mb-2"
                  />
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 truncate max-w-[200px]">
                      {photoFileName || "Captured photo ready"}
                    </span>
                    <button
                      type="button"
                      onClick={handleRemovePhoto}
                      className="text-red-400 hover:text-red-300 font-bold"
                    >
                      Remove Photo
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={triageSaving || photoProcessing}
              className="w-full py-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-base shadow-lg disabled:opacity-50"
            >
              {triageSaving ? "Submitting..." : "Send Triage Update"}
            </button>

            {triageStatusMsg && (
              <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm">
                {triageStatusMsg}
              </div>
            )}
          </form>
        )}

        {/* ================= TAB 3: ER DOCTOR REFERRAL ================= */}
        {activeTab === "doctor" && (
          <div className="max-w-lg mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
            {!selectedCrash ? (
              <p className="text-center text-slate-400 py-8">
                No crash case selected. Trigger an alert or select a Case ID above.
              </p>
            ) : (
              <>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-xl font-bold font-mono">
                      {selectedCrash.crash_id}
                    </h2>
                    <p className="text-xs text-slate-400">ER Doctor Referral Interface</p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold uppercase border ${
                      STATUS_BADGE[selectedCrash.hospital_status] ||
                      "bg-slate-800 text-slate-300 border-slate-600"
                    }`}
                  >
                    {selectedCrash.hospital_status}
                  </span>
                </div>

                {selectedCrash.photo_url ? (
                  <img
                    src={selectedCrash.photo_url}
                    alt="Crash scene"
                    onClick={() =>
                      setPreviewPhoto({
                        crashId: selectedCrash.crash_id,
                        src: selectedCrash.photo_url,
                      })
                    }
                    className="w-full h-56 object-cover rounded-xl mb-4 border border-slate-700 cursor-pointer hover:opacity-90"
                  />
                ) : (
                  <div className="w-full h-32 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center text-slate-500 text-sm mb-4">
                    No scene photo uploaded
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs bg-slate-950 p-4 rounded-xl border border-slate-800 mb-5">
                  <div>
                    <span className="text-slate-400 block">Victim Count</span>
                    <strong className="text-sm">{selectedCrash.victim_count ?? "-"}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Injury Severity</span>
                    <strong className="text-sm capitalize">
                      {selectedCrash.injury_severity || "pending"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Vehicle Type</span>
                    <strong className="text-sm capitalize">
                      {selectedCrash.vehicle_type
                        ? selectedCrash.vehicle_type.replace("_", " ")
                        : "pending"}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Contact Number</span>
                    <strong className="text-sm font-mono">
                      {selectedCrash.contact_number}
                    </strong>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-400 block">GPS Coordinates</span>
                    <a
                      href={`https://maps.google.com/?q=${selectedCrash.latitude},${selectedCrash.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-400 hover:underline font-mono"
                    >
                      {Number(selectedCrash.latitude).toFixed(4)},{" "}
                      {Number(selectedCrash.longitude).toFixed(4)} ↗
                    </a>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-400 block">Timestamp</span>
                    <span className="font-mono">{selectedCrash.timestamp}</span>
                  </div>
                </div>

                <div className="mb-4">
                  <label className="block text-xs font-bold uppercase text-slate-400 mb-1.5">
                    Target Referral Hospital (Required for Referral)
                  </label>
                  <select
                    value={referral_hospital_id}
                    onChange={(e) => setReferralHospitalId(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">-- Select a Major Hospital --</option>
                    {MAJOR_HOSPITALS.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} ({h.id})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={doctorSaving}
                    onClick={() => handleDoctorAction("accepted")}
                    className="py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm disabled:opacity-50"
                  >
                    ✅ Keep / Handle
                  </button>
                  <button
                    type="button"
                    disabled={doctorSaving}
                    onClick={() => handleDoctorAction("referred")}
                    className="py-3.5 rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-bold text-sm disabled:opacity-50"
                  >
                    🚑 Refer to Major Hospital
                  </button>
                </div>

                {doctorStatusMsg && (
                  <div className="mt-4 p-3 rounded-xl bg-slate-950 border border-slate-700 text-sm">
                    {doctorStatusMsg}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= TAB 4: HOSPITAL ALERT DASHBOARD ================= */}
        {activeTab === "dashboard" && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-2xl font-bold">Hospital Alert Dashboard</h2>
                <p className="text-xs text-slate-400">
                  Polling <code className="text-slate-300">GET /crashes</code> every 3s
                  {lastSynced ? ` · Last synced: ${lastSynced}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                {["all", "pending", "accepted", "referred"].map((st) => (
                  <button
                    type="button"
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase border ${
                      statusFilter === st
                        ? "bg-red-600 border-red-400 text-white"
                        : "bg-slate-900 border-slate-700 text-slate-300"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">Total Crashes</p>
                <p className="text-3xl font-black mt-1">{crashes.length}</p>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">Total Victims</p>
                <p className="text-3xl font-black mt-1 text-red-400">{totalVictims}</p>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">Pending</p>
                <p className="text-3xl font-black mt-1 text-yellow-400">
                  {countByStatus("pending")}
                </p>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                <p className="text-xs uppercase text-slate-400 font-bold">
                  Accepted / Referred
                </p>
                <p className="text-3xl font-black mt-1 text-emerald-400">
                  {countByStatus("accepted") + countByStatus("referred")}
                </p>
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 uppercase">
                  <tr>
                    <th className="p-3">Case ID</th>
                    <th className="p-3">Victims</th>
                    <th className="p-3">Injury Severity</th>
                    <th className="p-3">Vehicle Type</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Referral Hospital</th>
                    <th className="p-3">Location</th>
                    <th className="p-3">Contact</th>
                    <th className="p-3">Scene Photo</th>
                    <th className="p-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCrashes.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-6 text-center text-slate-500">
                        No crash alerts found.
                      </td>
                    </tr>
                  ) : (
                    filteredCrashes.map((row) => {
                      const injury = INJURY_META[row.injury_severity];
                      const vehicle = VEHICLE_META[row.vehicle_type];
                      return (
                        <tr
                          key={row.crash_id}
                          onClick={() => setActiveCrashId(row.crash_id)}
                          className="border-b border-slate-800 hover:bg-slate-800/50 cursor-pointer"
                        >
                          <td className="p-3 font-mono font-bold text-white">
                            {row.crash_id}
                          </td>
                          <td className="p-3 font-bold text-center">
                            {row.victim_count ?? "-"}
                          </td>
                          <td className="p-3">
                            {injury ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${injury.badge}`}
                              >
                                {injury.icon} {injury.label}
                              </span>
                            ) : (
                              <span className="text-slate-500">Pending</span>
                            )}
                          </td>
                          <td className="p-3">
                            {vehicle ? `${vehicle.icon} ${vehicle.label}` : "-"}
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2 py-0.5 rounded-full uppercase font-bold border ${
                                STATUS_BADGE[row.hospital_status] ||
                                "bg-slate-800 text-slate-300 border-slate-600"
                              }`}
                            >
                              {row.hospital_status}
                            </span>
                          </td>
                          <td className="p-3 font-mono">
                            {row.referral_hospital_id || "-"}
                          </td>
                          <td className="p-3 font-mono">
                            <a
                              href={`https://maps.google.com/?q=${row.latitude},${row.longitude}`}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-blue-400 hover:underline"
                            >
                              {Number(row.latitude).toFixed(4)},{" "}
                              {Number(row.longitude).toFixed(4)}
                            </a>
                          </td>
                          <td className="p-3 font-mono">{row.contact_number}</td>
                          <td className="p-3">
                            {row.photo_url ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPreviewPhoto({
                                    crashId: row.crash_id,
                                    src: row.photo_url,
                                  });
                                }}
                                className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-semibold"
                              >
                                <img
                                  src={row.photo_url}
                                  alt="thumb"
                                  className="w-7 h-7 rounded object-cover border border-slate-700"
                                />
                                View
                              </button>
                            ) : (
                              <span className="text-slate-500">-</span>
                            )}
                          </td>
                          <td className="p-3 text-slate-400 whitespace-nowrap">
                            {new Date(row.timestamp).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= TAB 5: CLEAN AMBULANCE DISPATCH LOGS ================= */}
        {activeTab === "dispatches" && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-2xl font-bold">Ambulance Dispatch & Route Logs</h2>
                <p className="text-xs text-slate-400">
                  Live automated 108 station matching, OSRM/Google Maps routing, and SMS dispatch audit trail
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRefreshing}
                  onClick={handleManualRefresh}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-bold text-white"
                >
                  {isRefreshing ? "↻ Syncing..." : refreshFeedback ? `✓ ${refreshFeedback}` : "↻ Refresh Logs"}
                </button>
                <a
                  href={`${BASE_URL}/dispatches`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg text-xs font-semibold text-slate-300"
                >
                  Raw JSON ↗
                </a>
              </div>
            </div>

            {dispatches.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-slate-400 text-sm">
                No ambulance dispatches logged yet. Trigger a crash alert in Tab 1 to see live routing and SMS logs here.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {dispatches.map((d) => (
                  <div
                    key={d.crash_id}
                    className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-lg space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-base font-black text-white">
                          {d.crash_id}
                        </span>
                        <p className="text-xs text-slate-400">
                          {new Date(d.dispatched_at).toLocaleString()}
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-xs font-bold uppercase bg-emerald-950 text-emerald-300 border border-emerald-600">
                        {d.sms_mode}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-xs bg-slate-950 border border-slate-800 rounded-xl p-3">
                      <div>
                        <span className="text-slate-400 block">Assigned Station</span>
                        <strong className="text-slate-100">{d.station_name}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Distance & ETA</span>
                        <strong className="text-emerald-400">
                          {(Number(d.route_distance_meters || 0) / 1000).toFixed(1)} km · {d.eta_minutes} min
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Routing Engine</span>
                        <strong className="uppercase text-blue-300">{d.route_provider}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Alerted Numbers</span>
                        <strong className="font-mono text-slate-200 break-all">
                          {d.station_phone}
                        </strong>
                      </div>
                    </div>

                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs">
                      <span className="text-slate-400 uppercase font-bold block mb-1">
                        SMS Message Dispatched
                      </span>
                      <p className="font-mono text-slate-300 break-words leading-relaxed">
                        {d.sms_body}
                      </p>
                    </div>

                    <a
                      href={d.google_maps_route_url}
                      target="_blank"
                      rel="noreferrer"
                      className="block w-full text-center py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition"
                    >
                      🗺️ Open Live Ambulance Route on Google Maps ↗
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
