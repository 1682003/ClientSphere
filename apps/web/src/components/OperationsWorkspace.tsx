"use client";

import { useCallback, useEffect, useState } from "react";

type Mode = "activities" | "tasks";

const API = "http://localhost:4201/api/v1";

export default function OperationsWorkspace({ mode }: { mode: Mode }) {
  const endpoint = mode === "activities" ? "/activities" : "/tasks";
  const title = mode === "activities" ? "Activities" : "Tasks";

  const [items, setItems] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState({
    subject: "",
    title: "",
    description: "",
    type: "CALL",
    status: "OPEN",
    priority: "MEDIUM",
    dueDate: "",
    occurredAt: "",
  });

  async function request(path: string, options: RequestInit = {}) {
    const token = localStorage.getItem("clientsphere_token");
    if (!token) throw new Error("Please sign in again.");

    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...options.headers,
      },
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        data?.error?.message ||
        data?.message ||
        `Request failed (${response.status})`
      );
    }
    return data;
  }

  const extract = (data: any) => {
    const key = mode === "activities" ? "activities" : "tasks";
    if (Array.isArray(data?.[key])) return data[key];
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.data)) return data.data;
    return [];
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: "20" });
      if (search.trim()) params.set("search", search.trim());

      const data = await request(`${endpoint}?${params.toString()}`);
      setItems(extract(data));
    } catch (e) {
      setError(e instanceof Error ? e.message : `Unable to load ${title}.`);
    } finally {
      setLoading(false);
    }
  }, [endpoint, page, search]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    const payload: Record<string, any> =
      mode === "activities"
        ? {
            subject: form.subject.trim(),
            type: form.type,
            description: form.description.trim() || undefined,
            occurredAt: form.occurredAt || new Date().toISOString(),
          }
        : {
            title: form.title.trim(),
            description: form.description.trim() || undefined,
            status: form.status,
            priority: form.priority,
            dueDate: form.dueDate || undefined,
          };

    try {
      await request(endpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      });

      setFormOpen(false);
      setForm({
        subject: "", title: "", description: "",
        type: "CALL", status: "OPEN",
        priority: "MEDIUM", dueDate: "", occurredAt: "",
      });
      setNotice(`${mode === "activities" ? "Activity" : "Task"} created.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save.");
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(item: any, status: string) {
    setError("");
    setNotice("");
    try {
      await request(`${endpoint}/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice("Status updated.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update status.");
    }
  }

  async function remove(item: any) {
    if (!window.confirm(`Delete this ${mode === "activities" ? "activity" : "task"}?`)) return;
    setError("");
    try {
      await request(`${endpoint}/${item.id}`, { method: "DELETE" });
      setNotice("Record deleted.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete.");
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-cyan-400">CLIENTSPHERE / WORKSPACE</p>
            <h1 className="mt-2 text-3xl font-bold">{title}</h1>
            <p className="mt-2 text-sm text-slate-400">
              Track, manage and review your organization's {title.toLowerCase()}.
            </p>
          </div>
          <button onClick={() => setFormOpen(!formOpen)}
            className="rounded-lg bg-cyan-500 px-5 py-3 font-semibold text-slate-950">
            + Create {mode === "activities" ? "Activity" : "Task"}
          </button>
        </header>

        {error && <div className="rounded-lg border border-red-800 bg-red-950 p-3 text-red-300">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-800 bg-emerald-950 p-3 text-emerald-300">{notice}</div>}

        {formOpen && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <h2 className="mb-4 text-lg font-semibold">Create {mode === "activities" ? "activity" : "task"}</h2>
            <form onSubmit={save} className="grid gap-4 md:grid-cols-2">
              {mode === "activities" ? (
                <>
                  <label className="space-y-2 text-sm">
                    <span>Subject *</span>
                    <input required value={form.subject}
                      onChange={(e) => setForm({ ...form, subject: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                  </label>
                  <label className="space-y-2 text-sm">
                    <span>Activity type</span>
                    <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                      <option value="CALL">Call</option>
                      <option value="EMAIL">Email</option>
                      <option value="MEETING">Meeting</option>
                      <option value="NOTE">Note</option>
                      <option value="TASK">Task</option>
                    </select>
                  </label>
                  <label className="space-y-2 text-sm md:col-span-2">
                    <span>Description</span>
                    <textarea rows={3} value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                  </label>
                  <label className="space-y-2 text-sm">
                    <span>Occurred at</span>
                    <input type="datetime-local" value={form.occurredAt}
                      onChange={(e) => setForm({ ...form, occurredAt: e.target.value ? new Date(e.target.value).toISOString() : "" })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                  </label>
                </>
              ) : (
                <>
                  <label className="space-y-2 text-sm">
                    <span>Task title *</span>
                    <input required value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                  </label>
                  <label className="space-y-2 text-sm">
                    <span>Priority</span>
                    <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                      <option value="LOW">Low</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="HIGH">High</option>
                      <option value="URGENT">Urgent</option>
                    </select>
                  </label>
                  <label className="space-y-2 text-sm">
                    <span>Status</span>
                    <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                      <option value="OPEN">Open</option>
                      <option value="IN_PROGRESS">In progress</option>
                      <option value="COMPLETED">Completed</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                  </label>
                  <label className="space-y-2 text-sm">
                    <span>Due date</span>
                    <input type="datetime-local" value={form.dueDate}
                      onChange={(e) => setForm({ ...form, dueDate: e.target.value ? new Date(e.target.value).toISOString() : "" })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                  </label>
                  <label className="space-y-2 text-sm md:col-span-2">
                    <span>Description</span>
                    <textarea rows={3} value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                  </label>
                </>
              )}
              <div className="flex gap-3 md:col-span-2">
                <button disabled={saving}
                  className="rounded-lg bg-cyan-500 px-5 py-2.5 font-semibold text-slate-950 disabled:opacity-50">
                  {saving ? "Saving..." : "Save"}
                </button>
                <button type="button" onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-slate-700 px-5 py-2.5">Cancel</button>
              </div>
            </form>
          </section>
        )}

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{title} directory</h2>
            <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder={`Search ${title.toLowerCase()}...`}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2 sm:w-80" />
          </div>

          {loading ? <p className="py-10 text-center text-slate-400">Loading...</p> :
            items.length === 0 ? <p className="py-10 text-center text-slate-400">No records found.</p> :
            <div className="space-y-3">
              {items.map((item) => (
                <article key={item.id} className="rounded-lg border border-slate-800 bg-slate-950 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-semibold">{item.subject ?? item.title ?? "Untitled"}</h3>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-400">{item.description ?? "No description"}</p>
                      <p className="mt-2 text-xs text-slate-500">
                        {item.type ?? item.priority ?? ""} · {item.occurredAt ?? item.dueDate ?? item.createdAt ?? ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      {mode === "tasks" && (
                        <select value={item.status ?? "OPEN"} onChange={(e) => void updateStatus(item, e.target.value)}
                          className="rounded border border-slate-700 bg-slate-900 p-2 text-xs">
                          <option value="OPEN">Open</option>
                          <option value="IN_PROGRESS">In progress</option>
                          <option value="COMPLETED">Completed</option>
                          <option value="CANCELLED">Cancelled</option>
                        </select>
                      )}
                      <button onClick={() => setSelected(item)} className="text-sm text-cyan-400">Details</button>
                      <button onClick={() => void remove(item)} className="text-sm text-red-400">Delete</button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          }

          <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4">
            <span className="text-sm text-slate-400">Page {page}</span>
            <div className="flex gap-2">
              <button disabled={page === 1} onClick={() => setPage(page - 1)}
                className="rounded border border-slate-700 px-4 py-2 text-sm disabled:opacity-30">Previous</button>
              <button disabled={items.length < 20} onClick={() => setPage(page + 1)}
                className="rounded border border-slate-700 px-4 py-2 text-sm disabled:opacity-30">Next</button>
            </div>
          </div>
        </section>

        {selected && (
          <section className="rounded-xl border border-cyan-900 bg-slate-900 p-5">
            <div className="mb-4 flex justify-between">
              <h2 className="font-semibold">Record details</h2>
              <button onClick={() => setSelected(null)} className="text-sm text-slate-400">Close</button>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-xs text-slate-300">
              {JSON.stringify(selected, null, 2)}
            </pre>
          </section>
        )}
      </div>
    </main>
  );
}
