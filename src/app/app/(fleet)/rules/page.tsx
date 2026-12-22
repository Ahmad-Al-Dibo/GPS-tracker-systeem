"use client";

// Regels-pagina: iedereen mag bekijken; alleen admin maakt/bewerkt/verwijdert
import { useCallback, useEffect, useState } from "react";
import { ErrorBanner } from "@/components/ui";
import { apiRequest, jsonRequest } from "@/lib/http";
import { Modal } from "@/components/modal";

type RuleCondition = {
  field: string;
  operator: string;
  value1: number | null;
  value2: number | null;
};

type Rule = {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  logic: string;
  severity: string;
  notificationMessage: string | null;
  notifyChannels?: string[];
  thresholdValue: number | null;
  timezone: string;
  weekdays: number[];
  timeFrom: string | null;
  timeTo: string | null;
  conditions: RuleCondition[];
  geofence: { id: string; name: string } | null;
  version: number;
  createdAt: string;
};

const FIELD_OPTIONS = [
  { value: "speed_kmh", label: "Snelheid (km/u)" },
  { value: "last_seen_age_s", label: "Laatst gezien (sec)" },
  { value: "hour_of_day", label: "Uur van de dag" },
  { value: "day_of_week", label: "Dag van de week" },
  { value: "latitude", label: "Breedtegraad" },
  { value: "longitude", label: "Lengtegraad" },
];

const OPERATOR_OPTIONS: Record<string, { value: string; label: string }[]> = {
  speed_kmh: [
    { value: "gt", label: "Groter dan" },
    { value: "gte", label: "Groter of gelijk" },
    { value: "lt", label: "Kleiner dan" },
    { value: "lte", label: "Kleiner of gelijk" },
  ],
  last_seen_age_s: [
    { value: "gt", label: "Ouder dan (sec)" },
    { value: "lt", label: "Nieuwer dan (sec)" },
  ],
  hour_of_day: [
    { value: "between", label: "Tussen uren" },
    { value: "outside_hours", label: "Buiten uren" },
  ],
  day_of_week: [{ value: "eq", label: "Op dag" }],
  latitude: [
    { value: "gt", label: "Noorderlijker dan" },
    { value: "lt", label: "Zuidelijker dan" },
  ],
  longitude: [
    { value: "gt", label: "Oostelijker dan" },
    { value: "lt", label: "Westelijker dan" },
  ],
};

const EMPTY_CONDITION: RuleCondition = {
  field: "speed_kmh",
  operator: "gt",
  value1: 80,
  value2: null,
};

const DAY_LABELS = ["zo", "ma", "di", "wo", "do", "vr", "za"];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
type ScheduleMode = "hours" | "start" | "except";

/** Planning (weekdays/tijd) → UI-toestand — omgekeerd van het opslaan. */
function scheduleToForm(
  weekdays: number[],
  timeFrom: string | null,
  timeTo: string | null
): { enabled: boolean; mode: ScheduleMode; days: number[]; timeFrom: string; timeTo: string } {
  if (timeFrom && timeTo) return { enabled: true, mode: "hours", days: weekdays, timeFrom, timeTo };
  if (timeFrom && !timeTo) return { enabled: true, mode: "start", days: weekdays, timeFrom, timeTo: "" };
  if (weekdays.length < 7) {
    const excluded = ALL_DAYS.filter((d) => !weekdays.includes(d));
    return { enabled: true, mode: "except", days: excluded, timeFrom: "", timeTo: "" };
  }
  return { enabled: false, mode: "hours", days: weekdays, timeFrom: "", timeTo: "" };
}

/** Planning → korte weergave in de regeltabel. */
function scheduleSummary(
  weekdays: number[],
  timeFrom: string | null,
  timeTo: string | null
): string {
  const days = [...weekdays].sort();
  const isFull = days.length === 7;
  const daysLabel = isFull ? "elke dag" : days.map((d) => DAY_LABELS[d]).join(", ");
  if (timeFrom && timeTo) return `${daysLabel} ${timeFrom}–${timeTo}`;
  if (timeFrom && !timeTo) return `${daysLabel} vanaf ${timeFrom}`;
  if (!isFull) {
    const excluded = ALL_DAYS.filter((d) => !weekdays.includes(d))
      .map((d) => DAY_LABELS[d])
      .join(", ");
    return `elke dag behalve ${excluded}`;
  }
  return "";
}

export default function RulesPage() {
  const [me, setMe] = useState<{ role: string } | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Rule | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<{
    name: string;
    description: string;
    severity: string;
    thresholdValue: number | null;
    conditions: RuleCondition[];
    notificationMessage: string;
    scheduleEnabled: boolean;
    scheduleMode: ScheduleMode;
    weekdays: number[];
    timeFrom: string;
    timeTo: string;
    channels: string[];
  }>({
    name: "",
    description: "",
    severity: "warning",
    thresholdValue: 80,
    conditions: [EMPTY_CONDITION],
    notificationMessage: "",
    scheduleEnabled: false,
    scheduleMode: "hours",
    weekdays: ALL_DAYS,
    timeFrom: "08:00",
    timeTo: "18:00",
    channels: ["in_app"],
  });

  const load = useCallback(async () => {
    // D12: gedeelde apiRequests i.p.v. ruwe fetch + json.
    const [meRes, rulesRes] = await Promise.all([
      apiRequest<{ role: string }>("/api/me"),
      apiRequest<{ rules: Rule[] }>("/api/rules"),
    ]);
    if (meRes.ok) setMe(meRes.data);
    if (rulesRes.ok) setRules(rulesRes.data.rules);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!form.name.trim()) {
      setError("Naam is verplicht");
      return;
    }
    // Actieve periode valideren (vóór saving-state)
    if (form.scheduleEnabled) {
      if (form.weekdays.length === 0) {
        setError("Selecteer minimaal één dag voor de actieve periode");
        return;
      }
      if (form.scheduleMode === "hours" && (!form.timeFrom || !form.timeTo)) {
        setError("Vul van- en tot-tijd in voor het tijdvenster");
        return;
      }
      if (form.scheduleMode === "start" && !form.timeFrom) {
        setError("Vul een starttijd in");
        return;
      }
      if (form.scheduleMode === "except" && form.weekdays.length === 7) {
        setError("Sluit minimaal één dag uit (anders is de regel nooit actief)");
        return;
      }
    }
    setSaving(true);
    setError(null);

    // Planning → weekdays/timeFrom/timeTo (except = uitgesloten dagen)
    const schedule = form.scheduleEnabled
      ? form.scheduleMode === "hours"
        ? { weekdays: form.weekdays, timeFrom: form.timeFrom, timeTo: form.timeTo }
        : form.scheduleMode === "start"
          ? { weekdays: form.weekdays, timeFrom: form.timeFrom, timeTo: null }
          : {
              weekdays: ALL_DAYS.filter((d) => !form.weekdays.includes(d)),
              timeFrom: null,
              timeTo: null,
            }
      : { weekdays: ALL_DAYS, timeFrom: null, timeTo: null };

    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      severity: form.severity,
      thresholdValue: form.thresholdValue,
      logic: "single",
      notificationMessage: form.notificationMessage.trim() || null,
      // Meldcentrale-kanalen (4.6): minstens in_app.
      notifyChannels: form.channels.length > 0 ? form.channels : ["in_app"],
      ...schedule,
      conditions: form.conditions.filter((c) => c.field && c.operator),
    };

    try {
      // D12: apiRequest + jsonRequest i.p.v. ruwe fetch.
      const url = editing ? `/api/rules/${editing.id}` : "/api/rules";
      const r = await apiRequest(url, jsonRequest(editing ? "PATCH" : "POST", payload));
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setShowForm(false);
      setEditing(null);
      void load();
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(rule: Rule) {
    // D12: apiRequest vangt netfouten op (voorheen onbehandelde reject);
    // lijst altijd verversen, net als voorheen.
    await apiRequest(`/api/rules/${rule.id}`, jsonRequest("PATCH", { enabled: !rule.enabled }));
    void load();
  }

  async function deleteRule(id: string) {
    if (!confirm("Regel verwijderen?")) return;
    await apiRequest(`/api/rules/${id}`, { method: "DELETE" });
    void load();
  }

  function editRule(rule: Rule) {
    setEditing(rule);
    const sched = scheduleToForm(rule.weekdays, rule.timeFrom, rule.timeTo);
    setForm({
      name: rule.name,
      description: rule.description ?? "",
      severity: rule.severity,
      thresholdValue: rule.thresholdValue,
      conditions:
        rule.conditions.length > 0
          ? rule.conditions
          : [EMPTY_CONDITION],
      notificationMessage: rule.notificationMessage ?? "",
      scheduleEnabled: sched.enabled,
      scheduleMode: sched.mode,
      weekdays: sched.days,
      timeFrom: sched.timeFrom || "08:00",
      timeTo: sched.timeTo || "18:00",
      channels: [
        "in_app",
        ...(rule.notifyChannels ?? []).filter((c) => c !== "in_app"),
      ],
    });
    setShowForm(true);
    setError(null);
  }

  const isAdmin = me?.role === "admin";

  const sevColor: Record<string, string> = {
    info: "bg-sky-500/20 text-blue-600",
    warning: "bg-amber-50 text-amber-700",
    critical: "bg-red-50 text-red-600",
  };

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Regels</h1>
          <p className="text-sm text-slate-400">
            Configurabele monitoringsregels
            {!isAdmin && " Â· alleen-lezen"}
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={() => {
              setEditing(null);
              setForm({
                name: "",
                description: "",
                severity: "warning",
                thresholdValue: 80,
                conditions: [EMPTY_CONDITION],
                notificationMessage: "",
                scheduleEnabled: false,
                scheduleMode: "hours",
                weekdays: ALL_DAYS,
                timeFrom: "08:00",
                timeTo: "18:00",
                channels: ["in_app"],
              });
              setError(null);
              setShowForm(true);
            }}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold hover:bg-emerald-500"
          >
            + Nieuwe regel
          </button>
        )}
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      {showForm && (
        <Modal
          open={showForm}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
            setError(null);
          }}
          title={editing ? "Regel bewerken" : "Nieuwe regel"}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm">
              Naam *
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Bijv. Snelheid > 80 km/u"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            <label className="text-sm">
              Ernst
              <select
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="info">Info</option>
                <option value="warning">Waarschuwing</option>
                <option value="critical">Kritiek</option>
              </select>
            </label>
            <label className="text-sm sm:col-span-2">
              Beschrijving
              <input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Optioneel"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          </div>

          <h3 className="mb-2 mt-4 text-sm font-semibold">Notificatie</h3>
          <label className="text-sm">
            Meldingstekst (optioneel)
            <input
              value={form.notificationMessage}
              onChange={(e) => setForm({ ...form, notificationMessage: e.target.value })}
              placeholder="Eigen bericht; gebruik {vehicle} voor de voertuignaam"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            />
          </label>
          <p className="mt-1 text-xs text-slate-400">
            Leeg = standaardbericht. Voorbeeld: &quot;{`{vehicle}`} rijdt te snel — direct ingrijpen&quot;
          </p>

          {/* Meldcentrale-kanalen (feature 4.6) */}
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="mb-2 text-xs font-semibold text-slate-600">
              Waarheen meldingen bij overtreding
            </p>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5 text-sm" title="Altijd aan">
                <input
                  type="checkbox"
                  checked
                  disabled
                  className="h-4 w-4 accent-sky-500"
                />
                In-app
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={form.channels.includes("email")}
                  onChange={() => {
                    const has = form.channels.includes("email");
                    setForm({
                      ...form,
                      channels: has
                        ? form.channels.filter((c) => c !== "email")
                        : [...form.channels, "email"],
                    });
                  }}
                  className="h-4 w-4 accent-sky-500"
                />
                E-mail
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={form.channels.includes("webhook")}
                  onChange={() => {
                    const has = form.channels.includes("webhook");
                    setForm({
                      ...form,
                      channels: has
                        ? form.channels.filter((c) => c !== "webhook")
                        : [...form.channels, "webhook"],
                    });
                  }}
                  className="h-4 w-4 accent-sky-500"
                />
                Webhook
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={form.channels.includes("push")}
                  onChange={() => {
                    const has = form.channels.includes("push");
                    setForm({
                      ...form,
                      channels: has
                        ? form.channels.filter((c) => c !== "push")
                        : [...form.channels, "push"],
                    });
                  }}
                  className="h-4 w-4 accent-sky-500"
                />
                Push
              </label>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              E-mail vereist SMTP in{" "}
              <code className="rounded bg-slate-200 px-1">.env</code>, webhook de
              URL op de Instellingen-pagina en push de belknop op het apparaat.
              Kritieke regels sturen altijd direct een e-mail naar de admins.
            </p>
          </div>

          <h3 className="mb-2 mt-4 text-sm font-semibold">Actieve periode</h3>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.scheduleEnabled}
              onChange={(e) => setForm({ ...form, scheduleEnabled: e.target.checked })}
              className="h-4 w-4"
            />
            Alleen actief in een geselecteerde periode
          </label>
          {form.scheduleEnabled && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <label className="text-sm">
                Wanneer actief
                <select
                  value={form.scheduleMode}
                  onChange={(e) =>
                    setForm({ ...form, scheduleMode: e.target.value as ScheduleMode })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="hours">Tussen bepaalde uren op geselecteerde dagen</option>
                  <option value="start">Op geselecteerde dagen vanaf een starttijd</option>
                  <option value="except">Elke dag behalve geselecteerde dagen</option>
                </select>
              </label>

              <div className="mt-3">
                <p className="text-xs font-medium text-slate-600">
                  {form.scheduleMode === "except" ? "Uitgesloten dagen" : "Dagen"}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {DAY_LABELS.map((d, i) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          weekdays: form.weekdays.includes(i)
                            ? form.weekdays.filter((x) => x !== i)
                            : [...form.weekdays, i].sort((a, b) => a - b),
                        })
                      }
                      className={`rounded-md border px-2 py-1 text-xs font-medium ${
                        form.weekdays.includes(i)
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              {(form.scheduleMode === "hours" || form.scheduleMode === "start") && (
                <div className="mt-3 flex flex-wrap gap-3">
                  <label className="text-xs text-slate-600">
                    Vanaf
                    <input
                      type="time"
                      value={form.timeFrom}
                      onChange={(e) => setForm({ ...form, timeFrom: e.target.value })}
                      className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </label>
                  {form.scheduleMode === "hours" && (
                    <label className="text-xs text-slate-600">
                      Tot
                      <input
                        type="time"
                        value={form.timeTo}
                        onChange={(e) => setForm({ ...form, timeTo: e.target.value })}
                        className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                  )}
                  {form.scheduleMode === "start" && (
                    <p className="self-end pb-2 text-xs text-slate-400">
                      Actief vanaf dit uur tot einde dag.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <h3 className="mb-2 mt-4 text-sm font-semibold">Voorwaarden</h3>
          {form.conditions.map((cond, i) => (
            <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
              <select
                value={cond.field}
                onChange={(e) => {
                  const newConds = [...form.conditions];
                  newConds[i] = {
                    ...newConds[i],
                    field: e.target.value,
                    operator: OPERATOR_OPTIONS[e.target.value]?.[0]?.value ?? "gt",
                  };
                  setForm({ ...form, conditions: newConds });
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {FIELD_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
              <select
                value={cond.operator}
                onChange={(e) => {
                  const newConds = [...form.conditions];
                  newConds[i] = { ...newConds[i], operator: e.target.value };
                  setForm({ ...form, conditions: newConds });
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {(OPERATOR_OPTIONS[cond.field] ?? []).map((op) => (
                  <option key={op.value} value={op.value}>
                    {op.label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={cond.value1 ?? ""}
                onChange={(e) => {
                  const newConds = [...form.conditions];
                  newConds[i] = {
                    ...newConds[i],
                    value1: e.target.value ? Number(e.target.value) : null,
                  };
                  setForm({ ...form, conditions: newConds });
                }}
                placeholder="Waarde"
                className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              {cond.operator === "between" && (
                <input
                  type="number"
                  value={cond.value2 ?? ""}
                  onChange={(e) => {
                    const newConds = [...form.conditions];
                    newConds[i] = {
                      ...newConds[i],
                      value2: e.target.value ? Number(e.target.value) : null,
                    };
                    setForm({ ...form, conditions: newConds });
                  }}
                  placeholder="Tot"
                  className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              )}
            </div>
          ))}

          <div className="mt-4 flex gap-2">
            <button
              onClick={save}
              disabled={saving || !form.name.trim()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Bezig…" : editing ? "Bijwerken" : "Aanmaken"}
            </button>
            <button
              onClick={() => {
                setShowForm(false);
                setEditing(null);
                setError(null);
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
            >
              Annuleren
            </button>
          </div>
        </Modal>
      )}

      {/* overflow-x: mobiel schuift de tabel horizontaal i.p.v. de pagina breken */}
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-white text-left text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3">Naam</th>
              <th className="px-4 py-3">Voorwaarde</th>
              <th className="px-4 py-3">Ernst</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Acties</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id} className="border-t border-slate-200">
                <td className="px-4 py-3">
                  <p className="font-medium">{r.name}</p>
                  {r.description && (
                    <p className="text-xs text-slate-400">{r.description}</p>
                  )}
                  {scheduleSummary(r.weekdays, r.timeFrom, r.timeTo) && (
                    <p className="text-xs text-slate-500">
                      📅 {scheduleSummary(r.weekdays, r.timeFrom, r.timeTo)}
                    </p>
                  )}
                  {r.notificationMessage && (
                    <p
                      className="max-w-[240px] truncate text-xs text-slate-500"
                      title={r.notificationMessage}
                    >
                      📢 {r.notificationMessage}
                    </p>
                  )}
                  <p className="text-xs text-slate-600">v{r.version}</p>
                </td>
                <td className="px-4 py-3 text-xs text-slate-400">
                  {r.conditions.length === 0
                    ? `Drempel: ${r.thresholdValue ?? "—"}`
                    : r.conditions.map((c, i) => (
                        <span key={i} className="mr-2 block">
                          {FIELD_OPTIONS.find((f) => f.value === c.field)?.label}{" "}
                          {OPERATOR_OPTIONS[c.field]?.find((o) => o.value === c.operator)?.label}{" "}
                          <strong>{c.value1}</strong>
                        </span>
                      ))}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${sevColor[r.severity] ?? sevColor.info}`}
                  >
                    {r.severity}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {isAdmin ? (
                    <button
                      onClick={() => void toggleEnabled(r)}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        r.enabled
                          ? "bg-green-50 text-green-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {r.enabled ? "Actief" : "Uit"}
                    </button>
                  ) : (
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        r.enabled
                          ? "bg-green-50 text-green-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {r.enabled ? "Actief" : "Uit"}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  {isAdmin ? (
                    <div className="flex gap-2">
                      <button
                        onClick={() => editRule(r)}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        Bewerken
                      </button>
                      <button
                        onClick={() => void deleteRule(r.id)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        Verwijderen
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-600">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rules.length === 0 && (
          <p className="p-8 text-center text-sm text-slate-400">
            Nog geen regels. Klik op &quot;+ Nieuwe regel&quot; om te beginnen.
          </p>
        )}
      </div>
    </div>
  );
}

