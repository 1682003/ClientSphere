"use client";

import { useCallback, useEffect, useState } from "react";

type Field = {
  key: string;
  label: string;
  required?: boolean;
  type?: string;
};

type Config = {
  title: string;
  singular: string;
  endpoint: string;
  fields: Field[];
  listKeys: string[];
  displayKeys: string[];
};

const API = "http://localhost:4201/api/v1";

export default function EntityWorkspace({ config }: { config: Config }) {
  const [items, setItems] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const token = () =>
    typeof window !== "undefined"
      ? localStorage.getItem("clientsphere_token")
      : null;

  const request = async (path: string, options: RequestInit = {}) => {
    const accessToken = token();
    if (!accessToken) throw new Error("Session expired. Please log in again.");

    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...options.headers,
      },
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.message || data.error || `Request failed (${response.status})`);
    }
    return data;
  };

  const extractItems = (data: any) => {
    for (const key of config.listKeys) {
      if (Array.isArray(data?.[key])) return data[key];
    }
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.data)) return data.data;
    return [];
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: "10",
      });
      if (search.trim()) params.set("search", search.trim());

      const data = await request(`${config.endpoint}?${params.toString()}`);
      setItems(extractItems(data));
      setTotal(
        Number(data?.pagination?.total ?? data?.total ?? extractItems(data).length)
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load records.");
    } finally {
      setLoading(false);
    }
  }, [config.endpoint, page, search]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  const emptyForm = () =>
    Object.fromEntries(config.fields.map((field) => [field.key, ""]));

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setSelected(null);
    setError("");
    setNotice("");
  };

  const openEdit = (item: any) => {
    setEditingId(item.id);
    const next = emptyForm();
    for (const field of config.fields) {
      next[field.key] = item[field.key] == null ? "" : String(item[field.key]);
    }
    setForm(next);
    setSelected(null);
    setError("");
    setNotice("");
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    const payload: Record<string, string> = {};
    for (const field of config.fields) {
      const value = form[field.key]?.trim() ?? "";
      if (value) payload[field.key] = value;
    }

    try {
      const path = editingId
        ? `${config.endpoint}/${editingId}`
        : config.endpoint;

      await request(path, {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });

      setNotice(`${config.singular} ${editingId ? "updated" : "created"} successfully.`);
      setEditingId(null);
      setForm(emptyForm());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save record.");
    } finally {
      setSaving(false);
    }
  };

  const openDetails = async (item: any) => {
    setError("");
    try {
      const data = await request(`${config.endpoint}/${item.id}`);
      const detail =
        data?.[config.singular.toLowerCase()] ??
        data?.contact ??
        data?.company ??
        data?.item ??
        data;
      setSelected(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load details.");
    }
  };

  const remove = async (item: any) => {
    if (!window.confirm(`Delete this ${config.singular.toLowerCase()}? This cannot be undone.`)) return;

    setError("");
    setNotice("");
    try {
      await request(`${config.endpoint}/${item.id}`, { method: "DELETE" });
      setNotice(`${config.singular} deleted.`);
      if (selected?.id === item.id) setSelected(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete record.");
    }
  };

  const value = (item: any, key: string) => {
    const raw = item?.[key];
    if (raw == null || raw === "") return "—";
    if (typeof raw === "object") return JSON.stringify(raw);
    return String(raw);
  };

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-cyan-400">CLIENTSPHERE / CRM</p>
            <h1 className="mt-1 text-3xl font-bold">{config.title}</h1>
            <p className="mt-2 text-sm text-slate-400">
              Manage your organization&apos;s {config.title.toLowerCase()}.
            </p>
          </div>
          <button
            onClick={openCreate}
            className="rounded-lg bg-cyan-500 px-5 py-3 font-semibold text-slate-950 hover:bg-cyan-400"
          >
            + Add {config.singular}
          </button>
        </header>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <p className="text-sm text-slate-400">Total records</p>
            <p className="mt-2 text-3xl font-bold">{total}</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <p className="text-sm text-slate-400">Current page</p>
            <p className="mt-2 text-3xl font-bold">{page}</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <p className="text-sm text-slate-400">Records displayed</p>
            <p className="mt-2 text-3xl font-bold">{items.length}</p>
          </div>
        </section>

        {error && (
          <div className="rounded-lg border border-red-800 bg-red-950/50 p-3 text-sm text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-300">
            {notice}
          </div>
        )}

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{config.title} directory</h2>
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder={`Search ${config.title.toLowerCase()}...`}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2 text-sm outline-none focus:border-cyan-500 sm:w-80"
            />
          </div>

          {loading ? (
            <p className="py-10 text-center text-slate-400">Loading records...</p>
          ) : items.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-slate-300">No records found.</p>
              <p className="mt-2 text-sm text-slate-500">Create your first {config.singular.toLowerCase()} to get started.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    {config.displayKeys.map((key) => (
                      <th key={key} className="px-3 py-3 font-medium">
                        {config.fields.find((field) => field.key === key)?.label ?? key}
                      </th>
                    ))}
                    <th className="px-3 py-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b border-slate-800/70 hover:bg-slate-800/40">
                      {config.displayKeys.map((key) => (
                        <td key={key} className="max-w-64 truncate px-3 py-4">
                          {value(item, key)}
                        </td>
                      ))}
                      <td className="px-3 py-4">
                        <div className="flex gap-3">
                          <button onClick={() => void openDetails(item)} className="text-cyan-400 hover:text-cyan-300">View</button>
                          <button onClick={() => openEdit(item)} className="text-amber-400 hover:text-amber-300">Edit</button>
                          <button onClick={() => void remove(item)} className="text-red-400 hover:text-red-300">Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-4 text-sm">
            <span className="text-slate-400">Page {page} · {total} total records</span>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                className="rounded-lg border border-slate-700 px-4 py-2 disabled:opacity-30"
              >
                Previous
              </button>
              <button
                disabled={page * 10 >= total}
                onClick={() => setPage((current) => current + 1)}
                className="rounded-lg border border-slate-700 px-4 py-2 disabled:opacity-30"
              >
                Next
              </button>
            </div>
          </div>
        </section>

        {(form && Object.keys(form).length > 0) && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                {editingId ? "Edit" : "Create"} {config.singular}
              </h2>
              <button onClick={() => { setForm({}); setEditingId(null); }} className="text-sm text-slate-400 hover:text-white">
                Close
              </button>
            </div>
            <form onSubmit={save} className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {config.fields.map((field) => (
                <label key={field.key} className="space-y-2">
                  <span className="text-sm text-slate-300">
                    {field.label}{field.required ? " *" : ""}
                  </span>
                  <input
                    required={field.required}
                    type={field.type ?? "text"}
                    value={form[field.key] ?? ""}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 outline-none focus:border-cyan-500"
                  />
                </label>
              ))}
              <div className="flex gap-3 pt-2 md:col-span-2">
                <button disabled={saving} className="rounded-lg bg-cyan-500 px-5 py-2.5 font-semibold text-slate-950 disabled:opacity-50">
                  {saving ? "Saving..." : editingId ? "Save changes" : `Create ${config.singular}`}
                </button>
                <button type="button" onClick={() => { setForm({}); setEditingId(null); }} className="rounded-lg border border-slate-700 px-5 py-2.5">
                  Cancel
                </button>
              </div>
            </form>
          </section>
        )}

        {selected && (
          <section className="rounded-xl border border-cyan-900 bg-slate-900 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">{config.singular} details</h2>
              <button onClick={() => setSelected(null)} className="text-sm text-slate-400">Close</button>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(selected).map(([key, val]) => (
                <div key={key} className="rounded-lg bg-slate-950 p-3">
                  <p className="text-xs uppercase tracking-wide text-slate-500">{key}</p>
                  <p className="mt-1 break-words text-sm text-slate-200">
                    {val == null ? "—" : typeof val === "object" ? JSON.stringify(val) : String(val)}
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
