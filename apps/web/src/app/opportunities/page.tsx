"use client";

import { useCallback, useEffect, useState } from "react";

const API = "http://localhost:4201/api/v1";

type Stage = { id: string; name: string; position?: number; probability?: number };
type Pipeline = { id: string; name: string; stages: Stage[] };
type Opportunity = {
  id: string;
  name: string;
  amount?: string | number;
  currency?: string;
  status?: string;
  stageId: string;
  pipelineId: string;
  expectedCloseDate?: string;
  description?: string;
  ownerId?: string;
  company?: { name: string };
  contact?: { firstName: string; lastName: string };
};

export default function OpportunitiesPage() {
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [pipelineId, setPipelineId] = useState("");
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [selected, setSelected] = useState<Opportunity | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    name: "",
    amount: "",
    currency: "INR",
    pipelineId: "",
    stageId: "",
    description: "",
    expectedCloseDate: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function api(path: string, options: RequestInit = {}) {
    const token = localStorage.getItem("clientsphere_token");
    if (!token) throw new Error("Session expired. Please log in again.");
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...options.headers,
      },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
    return data;
  }

  const rows = (data: any, key: string) =>
    Array.isArray(data?.[key]) ? data[key] :
    Array.isArray(data?.items) ? data.items :
    Array.isArray(data?.data) ? data.data : [];

  const loadOpportunities = useCallback(async (id: string) => {
    if (!id) {
      setOpportunities([]);
      return;
    }
    const data = await api(`/opportunities?pipelineId=${encodeURIComponent(id)}&limit=100`);
    setOpportunities(rows(data, "opportunities"));
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api("/pipelines");
      const list = rows(data, "pipelines");
      setPipelines(list);
      if (list.length) {
        const activeId = pipelineId && list.some((p: Pipeline) => p.id === pipelineId)
          ? pipelineId : list[0].id;
        setPipelineId(activeId);
        const selectedPipeline = list.find((p: Pipeline) => p.id === activeId);
        setForm((f) => ({
          ...f,
          pipelineId: activeId,
          stageId: selectedPipeline?.stages?.[0]?.id ?? "",
        }));
        await loadOpportunities(activeId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load sales pipeline.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  useEffect(() => {
    if (pipelineId) {
      void loadOpportunities(pipelineId).catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to load opportunities.")
      );
    }
  }, [pipelineId, loadOpportunities]);

  const activePipeline = pipelines.find((p) => p.id === pipelineId);
  const stages = [...(activePipeline?.stages ?? [])].sort(
    (a, b) => (a.position ?? 0) - (b.position ?? 0)
  );

  async function moveOpportunity(item: Opportunity, stageId: string) {
    if (item.stageId === stageId) return;
    setError("");
    setNotice("");
    try {
      await api(`/opportunities/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ stageId }),
      });
      setNotice(`Moved "${item.name}" to the selected stage.`);
      await loadOpportunities(pipelineId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Stage transition failed.");
    }
  }

  async function createOpportunity(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        amount: form.amount ? Number(form.amount) : undefined,
        currency: form.currency,
        pipelineId: form.pipelineId,
        stageId: form.stageId,
        description: form.description.trim() || undefined,
        expectedCloseDate: form.expectedCloseDate || undefined,
      };
      await api("/opportunities", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setShowCreate(false);
      setForm((f) => ({ ...f, name: "", amount: "", description: "", expectedCloseDate: "" }));
      setNotice("Opportunity created successfully.");
      await loadOpportunities(pipelineId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create opportunity.");
    } finally {
      setSaving(false);
    }
  }

  async function showDetails(item: Opportunity) {
    setError("");
    try {
      const data = await api(`/opportunities/${item.id}`);
      setSelected(data.opportunity ?? data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load opportunity details.");
    }
  }

  const money = (item: Opportunity) => {
    const amount = Number(item.amount ?? 0);
    return `${item.currency ?? "INR"} ${amount.toLocaleString("en-IN")}`;
  };

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-[1500px] space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-cyan-400">CLIENTSPHERE / SALES</p>
            <h1 className="mt-2 text-3xl font-bold">Opportunities</h1>
            <p className="mt-2 text-sm text-slate-400">Manage deals and move them through your sales pipeline.</p>
          </div>
          <button onClick={() => setShowCreate((v) => !v)}
            className="rounded-lg bg-cyan-500 px-5 py-3 font-semibold text-slate-950">
            + New opportunity
          </button>
        </header>

        {error && <div className="rounded-lg border border-red-800 bg-red-950 p-3 text-red-300">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-800 bg-emerald-950 p-3 text-emerald-300">{notice}</div>}

        <section className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <label className="text-sm text-slate-400">Sales pipeline</label>
          <select value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}
            className="min-w-64 rounded-lg border border-slate-700 bg-slate-950 p-3">
            {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <span className="text-sm text-slate-400">{opportunities.length} opportunities</span>
        </section>

        {showCreate && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <h2 className="mb-4 text-lg font-semibold">Create opportunity</h2>
            <form onSubmit={createOpportunity} className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-2 text-sm">
                <span>Opportunity name *</span>
                <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
              </label>
              <label className="space-y-2 text-sm">
                <span>Amount</span>
                <input type="number" min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
              </label>
              <label className="space-y-2 text-sm">
                <span>Currency</span>
                <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                  <option>INR</option><option>USD</option><option>EUR</option><option>GBP</option>
                </select>
              </label>
              <label className="space-y-2 text-sm">
                <span>Pipeline</span>
                <select value={form.pipelineId} onChange={(e) => {
                  const p = pipelines.find((x) => x.id === e.target.value);
                  setForm({ ...form, pipelineId: e.target.value, stageId: p?.stages?.[0]?.id ?? "" });
                }} className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                  {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="space-y-2 text-sm">
                <span>Initial stage</span>
                <select value={form.stageId} onChange={(e) => setForm({ ...form, stageId: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                  {(pipelines.find((p) => p.id === form.pipelineId)?.stages ?? []).map((s) =>
                    <option key={s.id} value={s.id}>{s.name}</option>
                  )}
                </select>
              </label>
              <label className="space-y-2 text-sm">
                <span>Expected close date</span>
                <input type="date" value={form.expectedCloseDate} onChange={(e) => setForm({ ...form, expectedCloseDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
              </label>
              <label className="space-y-2 text-sm md:col-span-2 lg:col-span-3">
                <span>Description</span>
                <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
              </label>
              <div className="flex gap-3 md:col-span-2 lg:col-span-3">
                <button disabled={saving || !form.stageId}
                  className="rounded-lg bg-cyan-500 px-5 py-2.5 font-semibold text-slate-950 disabled:opacity-40">
                  {saving ? "Creating..." : "Create opportunity"}
                </button>
                <button type="button" onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-700 px-5 py-2.5">Cancel</button>
              </div>
            </form>
          </section>
        )}

        {loading ? <p className="py-12 text-center text-slate-400">Loading pipeline...</p> :
          stages.length === 0 ? (
            <section className="rounded-xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
              No pipeline stages found. Create a pipeline and stages first.
            </section>
          ) : (
            <section className="flex gap-4 overflow-x-auto pb-4">
              {stages.map((stage) => {
                const cards = opportunities.filter((o) => o.stageId === stage.id);
                const total = cards.reduce((sum, o) => sum + Number(o.amount ?? 0), 0);
                return (
                  <div key={stage.id} className="w-72 shrink-0 rounded-xl border border-slate-800 bg-slate-900">
                    <div className="border-b border-slate-800 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-semibold">{stage.name}</h2>
                        <span className="rounded-full bg-slate-800 px-2 py-1 text-xs">{cards.length}</span>
                      </div>
                      <p className="mt-2 text-xs text-slate-400">{activePipeline?.name} · {stage.probability ?? 0}% probability</p>
                      <p className="mt-1 text-sm text-cyan-300">INR {total.toLocaleString("en-IN")}</p>
                    </div>
                    <div className="min-h-48 space-y-3 p-3">
                      {cards.map((item) => (
                        <article key={item.id} className="rounded-lg border border-slate-700 bg-slate-950 p-4">
                          <button onClick={() => void showDetails(item)} className="text-left font-semibold hover:text-cyan-300">
                            {item.name}
                          </button>
                          <p className="mt-2 text-sm text-cyan-300">{money(item)}</p>
                          <p className="mt-1 text-xs text-slate-500">{item.company?.name ?? "No company linked"}</p>
                          <label className="mt-4 block text-xs text-slate-400">Move to stage</label>
                          <select value={item.stageId}
                            onChange={(e) => void moveOpportunity(item, e.target.value)}
                            className="mt-1 w-full rounded border border-slate-700 bg-slate-900 p-2 text-xs">
                            {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                          </select>
                        </article>
                      ))}
                      {cards.length === 0 && <p className="py-8 text-center text-xs text-slate-600">No opportunities</p>}
                    </div>
                  </div>
                );
              })}
            </section>
          )
        }

        {selected && (
          <section className="rounded-xl border border-cyan-900 bg-slate-900 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold">{selected.name}</h2>
              <button onClick={() => setSelected(null)} className="text-sm text-slate-400">Close</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(selected).map(([key, value]) => (
                <div key={key} className="rounded-lg bg-slate-950 p-3">
                  <p className="text-xs uppercase text-slate-500">{key}</p>
                  <p className="mt-1 break-words text-sm">
                    {value == null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
