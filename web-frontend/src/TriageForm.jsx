import React, { useState } from "react";

const BASE_URL = "https://road-safty-hack.onrender.com"; // Member 2's confirm 

export default function TriageForm({ crash_id }) {
  const [victim_count, setVictimCount] = useState(1);
  const [injury_severity, setInjurySeverity] = useState("bleeding");
  const [vehicle_type, setVehicleType] = useState("two_wheeler");
  const [photo_url, setPhotoUrl] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    setLoading(true);
    const payload = {
      crash_id,
      victim_count: Number(victim_count), // integer (1, 2, 3+)
      injury_severity,                    // bleeding | unconscious | trapped | minor
      vehicle_type,                       // two_wheeler | car | truck | pedestrian
      ...(photo_url && { photo_url })     // optional string
    };

    try {
      // Suggested endpoint — Member 2 se exact path confirm karein
      const res = await fetch(`${BASE_URL}/crash/${crash_id}/triage`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) setSubmitted(true);
    } catch (err) {
      alert("Submit karne mein error aaya. Dobara try karein.");
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-green-50 p-6 text-center">
        <div>
          <div className="text-6xl mb-4">✅</div>
          <h2 className="text-2xl font-bold text-green-800">Madad Bhej Di Gayi Hai</h2>
          <p className="text-gray-700 mt-2">
            Case ID: <strong>{crash_id}</strong> — Ambulance ko update mil gaya hai.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 p-4 max-w-md mx-auto">
      <h1 className="text-2xl font-bold text-red-700 mb-4 text-center">
        Emergency Triage ({crash_id})
      </h1>

      {/* Victim Count */}
      <section className="mb-5">
        <p className="font-semibold mb-2">Kitne log ghayal hain?</p>
        <div className="grid grid-cols-3 gap-3">
          {[1, 2, 3].map((num) => (
            <button
              key={num}
              onClick={() => setVictimCount(num)}
              className={`p-4 rounded-xl text-xl font-bold border-2 ${
                victim_count === num
                  ? "bg-red-600 text-white border-red-700"
                  : "bg-white text-gray-800 border-gray-300"
              }`}
            >
              {num === 3 ? "3+" : num}
            </button>
          ))}
        </div>
      </section>

      {/* Injury Severity */}
      <section className="mb-5">
        <p className="font-semibold mb-2">Chot ki sthiti:</p>
        <div className="grid grid-cols-2 gap-3">
          {[
            { value: "bleeding", label: "Bleeding", icon: "🩸" },
            { value: "unconscious", label: "Unconscious", icon: "😵" },
            { value: "trapped", label: "Trapped", icon: "🚧" },
            { value: "minor", label: "Minor", icon: "🩹" },
          ].map((item) => (
            <button
              key={item.value}
              onClick={() => setInjurySeverity(item.value)}
              className={`p-4 rounded-xl font-semibold border-2 flex flex-col items-center ${
                injury_severity === item.value
                  ? "bg-red-600 text-white border-red-700"
                  : "bg-white text-gray-800 border-gray-300"
              }`}
            >
              <span className="text-3xl mb-1">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Vehicle Type */}
      <section className="mb-5">
        <p className="font-semibold mb-2">Vehicle type:</p>
        <div className="grid grid-cols-2 gap-3">
          {[
            { value: "two_wheeler", label: "Two Wheeler", icon: "🏍️" },
            { value: "car", label: "Car", icon: "🚗" },
            { value: "truck", label: "Truck", icon: "🚚" },
            { value: "pedestrian", label: "Pedestrian", icon: "🚶" },
          ].map((item) => (
            <button
              key={item.value}
              onClick={() => setVehicleType(item.value)}
              className={`p-4 rounded-xl font-semibold border-2 flex flex-col items-center ${
                vehicle_type === item.value
                  ? "bg-blue-600 text-white border-blue-700"
                  : "bg-white text-gray-800 border-gray-300"
              }`}
            >
              <span className="text-3xl mb-1">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Optional Photo URL */}
      <section className="mb-6">
        <p className="font-semibold mb-2">Photo URL (optional):</p>
        <input
          type="url"
          placeholder="https://..."
          value={photo_url}
          onChange={(e) => setPhotoUrl(e.target.value)}
          className="w-full p-3 rounded-xl border border-gray-300 bg-white"
        />
      </section>

      <button
        onClick={handleSubmit}
        disabled={loading}
        className="w-full bg-red-600 text-white py-4 rounded-xl text-lg font-bold shadow-lg"
      >
        {loading ? "Bhej rahe hain..." : "Send Triage Update"}
      </button>
    </div>
  );
}
