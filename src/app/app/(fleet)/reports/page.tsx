"use client";

// Rapporten-pagina — professioneel exportcentrum
// Datum-presets, rapportkeuze met statistieken, datavoorbeeld en CSV-export.
import { useCallback, useEffect, useState } from "react";
import { apiRequest, jsonRequest } from "@/lib/http";
import { ErrorBanner } from "@/components/ui";
import { useDocuments, DocumentList } from "@/components/upload";

type ReportType = {
  type: string;
  title: string;
  desc: string;
  icon: string;
};

const REPORT_TYPES: ReportType[] = [
  {
    type: "events",
    title: "Regel-overtredingen",
    desc: "Alle events met voertuig, regel, ernst, tijdstip en gemeten waarde.",
    icon: "🚨",
  },
  {
    type: "activity",
    title: "Voertuigactiviteit",
    desc: "Laatste positie, snelheid en status van elk voertuig.",
    icon: "🚗",
  },
  {
    type: "availability",
    title: "Tracker-beschikbaarheid",
    desc: "Laatst gezien, leeftijd en aantal GPS-punten per voertuig.",
    icon: "📡",
  },
  {
    type: "distances",
    title: "Kilometerstanden",
    desc: "Startstand, huidige km-stand en totaal gereden afstand per voertuig.",
    icon: "🧭",
  },
  {
    type: "tasks",
    title: "Takenoverzicht",
    desc: "Status, prioriteit, toewijzing, vervaldatum en te-laat-indicatie.",
    icon: "📋",
  },
  {
    type: "fuel",
    title: "Brandstof & verbruik",
    desc: "Tankbeurten met liters, kosten, km-stand en wie het invoerde.",
    icon: "⛽",
  },
  {
    type: "drivers",
    title: "Chauffier-scorecards",
    desc: "Meldingen, taken en gedragsscore per chauffeur met vlootvergelijking.",
    icon: "🧑‍✈️",
  },
  {
    type: "trips",
    title: "Ritten",
    desc: "Automatisch gedetecteerde ritten met afstand, duur en maximumsnelheid.",
    icon: "🛣️",
  },
];

type Preview = {
  type: string;
  title: string;
  columns: string[];
  total: number;
  from: string | null;
  to: string | null;
  generatedAt: string;
  rows: Record<string, string | number | null>[];
  truncated: boolean;
};

const PRESETS = [
  { key: "today", label: "Vandaag" },
  { key: "7d", label: "7 dagen" },
  { key: "30d", label: "30 dagen" },
  { key: "month", label: "Deze maand" },
  { key: "all", label: "Alles" },
] as const;

// D15: presetlogica gedeeld met het history-panel (lib/date-presets).
import { reportPresetRange as presetRange } from "@/lib/date-presets";

// ── Rapportplanning (feature 4.10) ──
type Schedule = {
  id: string;
  name: string | null;
  type: string;
  weekdays: number[];
  time: string;
  recipients: string[];
  periodDays: number;
  enabled: boolean;
  lastRunAt: string | null;
  createdAt: string;
};

const DAY_LABELS = ["zo", "ma", "di", "wo", "do", "vr", "za"];

/** Eén gepland rapport: status, acties en de historie van opgeslagen CSV's. */
function ScheduleRow({
  s,
  types,
  onChanged,
  onError,
}: {
  s: Schedule;
  types: ReportType[];
  onChanged: () => void;
  onError: (msg: string | null) => void;
}) {
  const { documents, refresh } = useDocuments("report", s.id, "document");
  const [showHistory, setShowHistory] = useState(false);
  const title = types.find((t) => t.type === s.type)?.title ?? s.type;

  async function toggle() {
    const r = await apiRequest(
      `/api/reports/schedules/${s.id}`,
      jsonRequest("PATCH", { enabled: !s.enabled })
    );
    if (!r.ok) return onError(r.error);
    onError(null);
    onChanged();
  }

  async function remove() {
    if (!confirm(`Plan "${s.name ?? title}" verwijderen?`)) return;
    const r = await apiRequest(`/api/reports/schedules/${s.id}`, {
      method: "DELETE",
    });
    if (!r.ok) return onError(r.error);
    onError(null);
    onChanged();
  }

  return (
    <li className="border-b border-slate-100 px-4 py-3 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-800">
            {s.name ?? title}
            <span className="ml-2 text-xs font-normal text-slate-400">
              {title} · elke {s.weekdays.map((d) => DAY_LABELS[d]).join(", ")} om{" "}
              {s.time} · laatste {s.periodDays} dagen
            </span>
          </p>
          <p className="text-xs text-slate-400">
            {s.recipients.length > 0
              ? `📩 ${s.recipients.join(", ")}`
              : "Alleen opslaan (geen e-mail)"}
            {s.lastRunAt &&
              ` · laatst uitgevoerd ${new Date(s.lastRunAt).toLocaleString("nl-NL")}`}
            {!s.enabled && " · uitgeschakeld"}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              if (!showHistory) refresh();
              setShowHistory((v) => !v);
            }}
            className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
          >
            📄 Historie ({documents.length})
          </button>
          <button
            onClick={() => void toggle()}
            className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
          >
            {s.enabled ? "Uit" : "Aan"}
          </button>
          <button
            onClick={() => void remove()}
            title="Verwijderen"
            className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-50"
          >
            ✕
          </button>
        </div>
      </div>
      {showHistory && (
        <div className="mt-2">
          <DocumentList documents={documents} onChanged={refresh} />
        </div>
      )}
    </li>
  );
}

export default function ReportsPage() {
  const [type, setType] = useState("events");
  const [preset, setPreset] = useState<string>("30d");
  const [from, setFrom] = useState(presetRange("30d").from);
  const [to, setTo] = useState(presetRange("30d").to);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Rapportplanning (feature 4.10)
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [schedError, setSchedError] = useState<string | null>(null);
  const [schedForm, setSchedForm] = useState({
    name: "",
    type: "distances",
    weekdays: [1, 2, 3, 4, 5] as number[],
    time: "17:00",
    recipients: "",
    periodDays: "7",
  });

  const loadSchedules = useCallback(async () => {
    const r = await apiRequest<{ schedules: Schedule[] }>("/api/reports/schedules");
    if (r.ok) setSchedules(r.data.schedules);
  }, []);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  async function addSchedule() {
    const recipients = schedForm.recipients
      .split(/[,\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (schedForm.weekdays.length === 0) {
      setSchedError("Kies minimaal één dag");
      return;
    }
    setSchedError(null);
    const r = await apiRequest<Schedule>(
      "/api/reports/schedules",
      jsonRequest("POST", {
        name: schedForm.name.trim() || null,
        type: schedForm.type,
        weekdays: schedForm.weekdays,
        time: schedForm.time,
        recipients,
        periodDays: Number(schedForm.periodDays) || 7,
      })
    );
    if (!r.ok) {
      setSchedError(r.error);
      return;
    }
    setSchedForm((f) => ({ ...f, name: "", recipients: "" }));
    void loadSchedules();
  }

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ type, format: "json" });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      // D12: apiRequest i.p.v. ruwe fetch + json + fout-extractie.
      const r = await apiRequest<Preview>(`/api/reports?${params}`);
      if (!r.ok) {
        setError(r.error);
        setPreview(null);
        return;
      }
      setPreview(r.data);
    } finally {
      setLoading(false);
    }
  }, [type, from, to]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  function applyPreset(key: string) {
    setPreset(key);
    const r = presetRange(key);
    setFrom(r.from);
    setTo(r.to);
  }

  async function download() {
    setDownloading(true);
    try {
      const params = new URLSearchParams({ type });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const res = await fetch(`/api/reports?${params}`);
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `rapport-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      }
    } finally {
      setDownloading(false);
    }
  }

  const activeReport = REPORT_TYPES.find((r) => r.type === type);

  return (
    <div className="p-4 lg:p-6">
      <div className="mb-6">
        <h1 className="text-xl font-bold lg:text-2xl">Rapporten</h1>
        <p className="text-sm text-slate-500">
          Genereer en exporteer rapportages als CSV — met voorbeeld op het scherm
        </p>
      </div>

      {/* Datumperiode */}
      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="mb-3 text-sm font-medium text-slate-700">Periode</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                onClick={() => applyPreset(p.key)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  preset === p.key
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex items-end gap-2">
            <label className="text-sm text-slate-600">
              Van
              <input
                type="date"
                value={from}
                onChange={(e) => {
                  setPreset("custom");
                  setFrom(e.target.value);
                }}
                className="ml-2 block rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-600">
              Tot
              <input
                type="date"
                value={to}
                onChange={(e) => {
                  setPreset("custom");
                  setTo(e.target.value);
                }}
                className="ml-2 block rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Rapporttype-keuze */}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {REPORT_TYPES.map((r) => (
          <button
            key={r.type}
            onClick={() => setType(r.type)}
            className={`rounded-xl border p-4 text-left transition-colors ${
              type === r.type
                ? "border-blue-500 bg-blue-50 ring-1 ring-blue-200"
                : "border-slate-200 bg-white hover:border-slate-300"
            }`}
          >
            <div className="mb-1.5 text-2xl">{r.icon}</div>
            <h3 className="text-sm font-semibold text-slate-900">{r.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">{r.desc}</p>
          </button>
        ))}
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      {/* Statistieken + actie */}
      {preview && (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-x-8 gap-y-2">
            <div>
              <p className="text-xs text-slate-400">Rapport</p>
              <p className="text-sm font-semibold text-slate-900">
                {preview.title}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Regels</p>
              <p className="text-sm font-semibold text-slate-900">
                {loading ? "…" : preview.total}
                {preview.truncated && (
                  <span className="ml-1 text-xs font-normal text-slate-400">
                    (voorbeeld toont eerste 200)
                  </span>
                )}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Periode</p>
              <p className="text-sm font-medium text-slate-700">
                {preview.from && preview.to
                  ? `${new Date(preview.from).toLocaleDateString("nl-NL")} – ${new Date(preview.to).toLocaleDateString("nl-NL")}`
                  : "Alle data"}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Gegenereerd</p>
              <p className="text-sm font-medium text-slate-700">
                {new Date(preview.generatedAt).toLocaleTimeString("nl-NL")}
              </p>
            </div>
          </div>
          <button
            onClick={() => void download()}
            disabled={downloading || loading}
            className="shrink-0 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {downloading ? "Bezig…" : "⬇ CSV downloaden"}
          </button>
        </div>
      )}

      {/* Voorbeeldtabel */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Voorbeeld — {activeReport?.title ?? type}
          </h2>
        </div>
        <div className="overflow-x-auto">
          {preview && preview.rows.length > 0 ? (
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <tr>
                  {preview.columns.map((c) => (
                    <th key={c} className="whitespace-nowrap px-4 py-2.5">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row, i) => (
                  <tr key={i} className="border-b border-slate-100 hover:bg-slate-50">
                    {preview.columns.map((c) => (
                      <td key={c} className="whitespace-nowrap px-4 py-2 text-slate-700">
                        {row[c] === null || row[c] === "" ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          String(row[c])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="p-10 text-center text-sm text-slate-400">
              {loading
                ? "Laden…"
                : "Geen data voor deze selectie. Pas de periode of rapport aan."}
            </p>
          )}
        </div>
      </div>

      {/* Geplande rapporten (feature 4.10) */}
      <div className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Geplande rapporten
          </h2>
          <p className="text-xs text-slate-400">
            Periodiek CSV genereren, opslaan bij het plan en e-mailen
          </p>
        </div>

        {schedError && (
          <div className="px-4 pt-3">
            <ErrorBanner>{schedError}</ErrorBanner>
          </div>
        )}

        {schedules.length === 0 ? (
          <p className="px-4 py-4 text-sm text-slate-400">
            Nog geen plannen — maak er hieronder één (bijv. &quot;wekelijks
            kilometerstand-rapport op vrijdag&quot;).
          </p>
        ) : (
          <ul>
            {schedules.map((s) => (
              <ScheduleRow
                key={s.id}
                s={s}
                types={REPORT_TYPES}
                onChanged={() => void loadSchedules()}
                onError={setSchedError}
              />
            ))}
          </ul>
        )}

        {/* Nieuw plan */}
        <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 p-4">
          <label className="text-xs">
            <span className="mb-1 block text-slate-500">Naam (optioneel)</span>
            <input
              value={schedForm.name}
              onChange={(e) => setSchedForm({ ...schedForm, name: e.target.value })}
              placeholder="bijv. Wekelijks overzicht"
              className="w-44 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="mb-1 block text-slate-500">Rapport</span>
            <select
              value={schedForm.type}
              onChange={(e) => setSchedForm({ ...schedForm, type: e.target.value })}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            >
              {REPORT_TYPES.map((t) => (
                <option key={t.type} value={t.type}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <div className="text-xs">
            <span className="mb-1 block text-slate-500">Dagen</span>
            <div className="flex gap-1">
              {DAY_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() =>
                    setSchedForm({
                      ...schedForm,
                      weekdays: schedForm.weekdays.includes(idx)
                        ? schedForm.weekdays.filter((d) => d !== idx)
                        : [...schedForm.weekdays, idx].sort(),
                    })
                  }
                  className={`rounded-md px-2 py-1.5 text-xs ${
                    schedForm.weekdays.includes(idx)
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className="text-xs">
            <span className="mb-1 block text-slate-500">Tijd</span>
            <input
              type="time"
              value={schedForm.time}
              onChange={(e) => setSchedForm({ ...schedForm, time: e.target.value })}
              className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs">
            <span className="mb-1 block text-slate-500">Periode (dagen)</span>
            <input
              type="number"
              min={1}
              max={365}
              value={schedForm.periodDays}
              onChange={(e) =>
                setSchedForm({ ...schedForm, periodDays: e.target.value })
              }
              className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="text-xs sm:min-w-[220px] sm:flex-1">
            <span className="mb-1 block text-slate-500">
              E-mailadressen (komma-gescheiden, leeg = alleen opslaan)
            </span>
            <input
              value={schedForm.recipients}
              onChange={(e) =>
                setSchedForm({ ...schedForm, recipients: e.target.value })
              }
              placeholder="baas@bedrijf.nl, planner@bedrijf.nl"
              className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
            />
          </label>
          <button
            onClick={() => void addSchedule()}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
          >
            + Plan
          </button>
        </div>
      </div>
    </div>
  );
}
