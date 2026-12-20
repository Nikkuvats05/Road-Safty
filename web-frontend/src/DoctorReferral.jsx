import React, { useState } from "react";

const BASE_URL = "https://road-safty-hack.onrender.com"; // Member 2's confirm 

const MAJOR_HOSPITALS = [
  { id: "HOSP_TRAUMA_01", name: "District Trauma Centre (Level 1 — ICU & Neuro)" },
  { id: "HOSP_CIVIL_02", name: "Civil Hospital Emergency Wing (24x7 Trauma)" },
  { id: "HOSP_CITY_03", name: "City Multi-Specialty Hospital (Ortho & Surgery)" },
  { id: "HOSP_HIGHWAY_04", name: "Highway Trauma Care Unit (Blood Bank)" },
];

export default function DoctorReferral({ crashData }) {
  const {
    crash_id,
    latitude,
    longitude,
    timestamp,
    victim_count,
    injury_severity,
    vehicle_type,
    photo_url,
    hospital_status,
    contact_number,
  } = crashData;

  const [status, setStatus] = useState(hospital_status || "pending");
  const [referral_hospital_id, setReferralHospitalId] = useState("");
  const [saving, setSaving] = useState(false);

  const updateHospitalStatus = async (newStatus) => {
    if (newStatus === "referred" && !referral_hospital_id.trim()) {
      alert("Refer karne ke liye referral_hospital_id daalein.");
      return;
    }

    setSaving(true);
    const payload = {
      crash_id,
      hospital_status: newStatus, // accepted | referred
      ...(newStatus === "referred" && { referral_hospital_id }),
    };

    try {
      // Suggested endpoint — Member 2 se exact path confirm karein
      const res = await fetch(`${BASE_URL}/crash/${crash_id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) setStatus(newStatus);
    } catch (err) {
      alert("Status update karne mein error aaya.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto bg-white shadow-md rounded-xl p-6 border">
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-xl font-bold text-gray-900">ER Triage: {crash_id}</h2>
        <span className="px-3 py-1 rounded-full text-sm font-semibold bg-yellow-100 text-yellow-800 uppercase">
          {status}
        </span>
      </div>

      {photo_url ? (
        <img
          src={photo_url}
          alt="Crash scene"
          className="w-full h-56 object-cover rounded-lg mb-4 border"
        />
      ) : (
        <div className="w-full h-32 bg-gray-100 rounded-lg mb-4 flex items-center justify-center text-gray-500">
          No photo uploaded
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 text-sm mb-4 bg-gray-50 p-3 rounded-lg">
        <div><strong>Victims:</strong> {victim_count}</div>
        <div><strong>Severity:</strong> {injury_severity}</div>
        <div><strong>Vehicle:</strong> {vehicle_type}</div>
        <div><strong>Contact:</strong> {contact_number}</div>
        <div className="col-span-2">
          <strong>Location:</strong> {latitude}, {longitude}
        </div>
        <div className="col-span-2">
          <strong>Time:</strong> {timestamp}
        </div>
      </div>

      <div className="mb-4">
  <label className="block text-sm font-semibold mb-1">
    Select Major Hospital (sirf refer karne par):
  </label>
  <select
    value={referral_hospital_id}
    onChange={(e) => setReferralHospitalId(e.target.value)}
    className="w-full p-2.5 border rounded-lg bg-white"
  >
    <option value="">-- Hospital choose karein --</option>
    {MAJOR_HOSPITALS.map((hosp) => (
      <option key={hosp.id} value={hosp.id}>
        {hosp.name} ({hosp.id})
      </option>
    ))}
  </select>
</div>

      <div className="flex gap-3">
        <button
          disabled={saving}
          onClick={() => updateHospitalStatus("accepted")}
          className="flex-1 bg-green-600 text-white py-3 rounded-lg font-bold"
        >
          Keep / Handle
        </button>
        <button
          disabled={saving}
          onClick={() => updateHospitalStatus("referred")}
          className="flex-1 bg-orange-600 text-white py-3 rounded-lg font-bold"
        >
          Refer to Major Hospital
        </button>
      </div>
    </div>
  );
}
