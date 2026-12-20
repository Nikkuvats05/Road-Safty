import React, { useEffect, useState } from "react";

const BASE_URL = "https://road-safty-hack.onrender.com"; // Replace with deployed backend URL
const POLL_INTERVAL_MS = 3000;

const INJURY_META = {
  bleeding: { icon: "🩸", label: "Bleeding", badge: "bg-red-100 text-red-800 border-red-300" },
  unconscious: { icon: "😵", label: "Unconscious", badge: "bg-purple-100 text-purple-800 border-purple-300" },
  trapped: { icon: "🚧", label: "Trapped", badge: "bg-orange-100 text-orange-800 border-orange-300" },
  minor: { icon: "🩹", label: "Minor", badge: "bg-green-100 text-green-800 border-green-300" },
};

const VEHICLE_ICON = {
  two_wheeler: "🏍️",
  car: "🚗",
  truck: "🚚",
  pedestrian: "🚶",
};

const STATUS_BADGE = {
  pending: "bg-yellow-100 text-yellow-800 border-yellow-300",
  accepted: "bg-green-100 text-green-800 border-green-300",
  referred: "bg-blue-100 text-blue-800 border-blue-300",
};

export default function HospitalDashboard() {
  const [crashes, setCrashes] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [lastSynced, setLastSynced] = useState(null);
  const [error, setError] = useState("");

  const fetchCrashes = async () => {
    try {
      const res = await fetch(`${BASE_URL}/crashes`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setCrashes(Array.isArray(data) ? data : []);
      setLastSynced(new Date().toLocaleTimeString());
      setError("");
    } catch (err) {
      setError(`Backend polling failed: ${err.message}`);
    }
  };

  useEffect(() => {
    fetchCrashes();
    const timer = setInterval(fetchCrashes, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  const filteredCrashes =
    statusFilter === "all"
      ? crashes
      : crashes.filter((c) => c.hospital_status === statusFilter);

  const countByStatus = (status) =>
    crashes.filter((c) => c.hospital_status === status).length;

  const totalVictims = crashes.reduce(
    (sum, c) => sum + (Number(c.victim_count) || 0),
    0
  );

  return (
    <div className="min-h-screen bg-slate-100 p-6 font-sans text-slate-900">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Hospital Alert Dashboard
          </h1>
          <p className="text-sm text-slate-600">
            Auto-polling every {POLL_INTERVAL_MS / 1000}s
            {lastSynced ? ` · Last synced: ${lastSynced}` : ""}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {["all", "pending", "accepted", "referred"].map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold border capitalize ${
                statusFilter === status
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-700 border-slate-300"
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </header>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-300 text-red-800 text-sm">
          {error}
        </div>
      )}

      {/* Summary Cards */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-white p-4 rounded-xl shadow-sm border">
          <p className="text-xs uppercase text-slate-500 font-semibold">Total Crashes</p>
          <p className="text-3xl font-bold mt-1">{crashes.length}</p>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border">
          <p className="text-xs uppercase text-slate-500 font-semibold">Total Victims</p>
          <p className="text-3xl font-bold mt-1 text-red-600">{totalVictims}</p>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border">
          <p className="text-xs uppercase text-slate-500 font-semibold">Pending</p>
          <p className="text-3xl font-bold mt-1 text-yellow-600">{countByStatus("pending")}</p>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border">
          <p className="text-xs uppercase text-slate-500 font-semibold">Referred</p>
          <p className="text-3xl font-bold mt-1 text-blue-600">{countByStatus("referred")}</p>
        </div>
      </section>

      {/* Incoming Crash Table */}
      <section className="bg-white rounded-xl shadow-sm border overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead className="bg-slate-50 border-b text-xs uppercase text-slate-600">
            <tr>
              <th className="p-3">crash_id</th>
              <th className="p-3">victim_count</th>
              <th className="p-3">injury_severity</th>
              <th className="p-3">vehicle_type</th>
              <th className="p-3">hospital_status</th>
              <th className="p-3">referral_hospital_id</th>
              <th className="p-3">Location</th>
              <th className="p-3">contact_number</th>
              <th className="p-3">timestamp</th>
            </tr>
          </thead>
          <tbody>
            {filteredCrashes.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-6 text-center text-slate-500">
                  No crash alerts found.
                </td>
              </tr>
            ) : (
              filteredCrashes.map((row) => {
                const injury = INJURY_META[row.injury_severity];
                const statusClass =
                  STATUS_BADGE[row.hospital_status] ||
                  "bg-slate-100 text-slate-700 border-slate-300";

                return (
                  <tr key={row.crash_id} className="border-b hover:bg-slate-50">
                    <td className="p-3 font-mono font-semibold">{row.crash_id}</td>
                    <td className="p-3 font-bold text-center">{row.victim_count ?? "-"}</td>
                    <td className="p-3">
                      {injury ? (
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${injury.badge}`}
                        >
                          <span>{injury.icon}</span>
                          <span>{injury.label}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">Pending triage</span>
                      )}
                    </td>
                    <td className="p-3">
                      {row.vehicle_type
                        ? `${VEHICLE_ICON[row.vehicle_type] || ""} ${row.vehicle_type}`
                        : "-"}
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold border uppercase ${statusClass}`}
                      >
                        {row.hospital_status}
                      </span>
                    </td>
                    <td className="p-3 font-mono text-xs">
                      {row.referral_hospital_id || "-"}
                    </td>
                    <td className="p-3">
                      <a
                        href={`https://maps.google.com/?q=${row.latitude},${row.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:underline font-mono text-xs"
                      >
                        {Number(row.latitude).toFixed(4)}, {Number(row.longitude).toFixed(4)}
                      </a>
                    </td>
                    <td className="p-3 font-mono text-xs">{row.contact_number}</td>
                    <td className="p-3 text-xs text-slate-600">
                      {new Date(row.timestamp).toLocaleString()}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
