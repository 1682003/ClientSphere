"use client";
import Link from "next/link";

import { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4201/api/v1";

const STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED", "CONVERTED"];

type Lead = {
  id: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  companyName?: string | null;
  source?: string | null;
  status: string;
  score: number;
  owner?: { id: string; name: string; email: string } | null;
  createdAt: string;
  updatedAt: string;
};

type LeadForm = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  companyName: string;
  source: string;
  status: string;
  score: number;
};

const emptyForm: LeadForm = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  companyName: "",
  source: "",
  status: "NEW",
  score: 0,
};

function date(value: string) {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function statusClass(status: string) {
  const styles: Record<string, string> = {
    NEW: "bg-blue-50 text-blue-700",
    CONTACTED: "bg-amber-50 text-amber-700",
    QUALIFIED: "bg-emerald-50 text-emerald-700",
    UNQUALIFIED: "bg-rose-50 text-rose-700",
    CONVERTED: "bg-violet-50 text-violet-700",
  };
  return styles[status] || "bg-slate-100 text-slate-700";
}

export default function LeadsPage() {
  const [token, setToken] = useState("");
  const [leads, setLeads] = useState<Lead[]>([]);
  const [selected, setSelected] = useState<Lead | null>(null);
  const [form, setForm] = useState<LeadForm>(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [role, setRole] = useState("");

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const request = async (url: string, options: RequestInit = {}) => {
    const response = await fetch(`${API}${url}`, {
      ...options,
      headers: { ...headers, ...(options.headers || {}) },
      cache: "no-store",
    });

    const result = await response.json().catch(() => ({}));

    if (response.status === 401 || response.status === 403) {
      if (response.status === 401) {
        localStorage.removeItem("clientsphere_token");
        window.location.href = "/";
      }
      throw new Error(result?.error?.message || "Access denied.");
    }

    if (!response.ok) {
      throw new Error(result?.error?.message || "Request failed.");
    }

    return result;
  };

  const loadLeads = useCallback(async (accessToken: string, currentPage: number, query: string, currentStatus: string) => {
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams({
        page: String(currentPage),
        limit: "10",
      });

      if (query.trim()) params.set("search", query.trim());
      if (currentStatus) params.set("status", currentStatus);

      const response = await fetch(`${API}/leads?${params}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result?.error?.message || "Unable to load leads.");
      }

      setLeads(result.leads || []);
      setTotal(result.pagination?.total || 0);
      setTotalPages(Math.max(1, result.pagination?.totalPages || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load leads.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("clientsphere_token");

    if (!saved) {
      window.location.href = "/";
      return;
    }

    setToken(saved);

    fetch(`${API}/auth/me`, {
      headers: { Authorization: `Bearer ${saved}` },
    })
      .then((r) => r.json())
      .then((result) => setRole(result?.user?.role || ""))
      .catch(() => setRole(""));

    void loadLeads(saved, page, search, status);
  }, [loadLeads]);

  useEffect(() => {
    if (!token) return;
    const timer = setTimeout(() => {
      void loadLeads(token, page, search, status);
    }, 300);
    return () => clearTimeout(timer);
  }, [token, page, search, status, loadLeads]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setError("");
    setShowForm(true);
  }

  function openEdit(lead: Lead) {
    setEditing(lead.id);
    setForm({
      firstName: lead.firstName,
      lastName: lead.lastName,
      email: lead.email || "",
      phone: lead.phone || "",
      companyName: lead.companyName || "",
      source: lead.source || "",
      status: lead.status,
      score: lead.score,
    });
    setError("");
    setShowForm(true);
  }

  async function saveLead(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");

    try {
      const payload = {
        ...form,
        email: form.email || null,
        phone: form.phone || null,
        companyName: form.companyName || null,
        source: form.source || null,
        score: Number(form.score),
      };

      const result = await request(
        editing ? `/leads/${editing}` : "/leads",
        {
          method: editing ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        }
      );

      setShowForm(false);
      setSelected(result.lead || null);
      setNotice(editing ? "Lead updated successfully." : "Lead created successfully.");
      await loadLeads(token, page, search, status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save lead.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteLead(lead: Lead) {
    if (!window.confirm(`Delete ${lead.firstName} ${lead.lastName}? This cannot be undone.`)) return;

    setError("");
    setNotice("");

    try {
      await request(`/leads/${lead.id}`, { method: "DELETE" });
      setSelected(null);
      setNotice("Lead deleted successfully.");
      await loadLeads(token, page, search, status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete lead.");
    }
  }

  async function changeStatus(lead: Lead, newStatus: string) {
    try {
      const result = await request(`/leads/${lead.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: newStatus }),
      });

      setSelected(result.lead);
      setNotice("Lead status updated.");
      await loadLeads(token, page, search, status);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update status.");
    }
  }

  const canDelete = role === "CRM_ADMIN" || role === "SALES_MANAGER";

  return (
    <main className="min-h-screen bg-[#f5f7fb] text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1500px] items-center justify-between px-5 py-4 lg:px-8">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-lg font-bold text-white">C</Link>
            <div>
              <h1 className="text-xl font-bold tracking-tight">ClientSphere</h1>
              <p className="text-xs text-slate-500">Customer Relationship Management</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">Dashboard</Link>
            <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700">Leads</span>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1500px] px-5 py-8 lg:px-8">
        <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="mb-1 text-sm font-medium text-indigo-600">Sales workspace / CRM</p>
            <h2 className="text-3xl font-bold tracking-tight">Leads</h2>
            <p className="mt-1 text-sm text-slate-500">Manage prospects, track qualification and move deals forward.</p>
          </div>
          <button onClick={openCreate} className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700">
            + Create Lead
          </button>
        </div>

        {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
        {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Total matching leads</p>
            <p className="mt-2 text-3xl font-bold">{total}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Showing on this page</p>
            <p className="mt-2 text-3xl font-bold">{leads.length}</p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-sm text-slate-500">Current page</p>
            <p className="mt-2 text-3xl font-bold">{page} <span className="text-base font-medium text-slate-400">/ {totalPages}</span></p>
          </div>
        </div>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-5 md:flex-row">
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search name, email, company or phone..."
              className="min-w-0 flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            <select
              value={status}
              onChange={(e) => { setStatus(e.target.value); setPage(1); }}
              className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-indigo-500"
            >
              <option value="">All statuses</option>
              {STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
            </select>
            <button onClick={() => { setSearch(""); setStatus(""); setPage(1); }} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-600 hover:bg-slate-50">
              Clear filters
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-4">Lead</th>
                  <th className="px-5 py-4">Company</th>
                  <th className="px-5 py-4">Status</th>
                  <th className="px-5 py-4">Score</th>
                  <th className="px-5 py-4">Owner</th>
                  <th className="px-5 py-4">Created</th>
                  <th className="px-5 py-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={7} className="px-5 py-16 text-center text-slate-500">Loading leads...</td></tr>
                ) : leads.length === 0 ? (
                  <tr><td colSpan={7} className="px-5 py-16 text-center">
                    <p className="font-semibold text-slate-700">No leads found</p>
                    <p className="mt-1 text-slate-500">Try changing filters or create a new lead.</p>
                  </td></tr>
                ) : leads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-4">
                      <button onClick={() => setSelected(lead)} className="text-left font-semibold text-indigo-700 hover:underline">
                        {lead.firstName} {lead.lastName}
                      </button>
                      <p className="mt-1 text-xs text-slate-500">{lead.email || lead.phone || "No contact details"}</p>
                    </td>
                    <td className="px-5 py-4 text-slate-600">{lead.companyName || "—"}</td>
                    <td className="px-5 py-4"><span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${statusClass(lead.status)}`}>{lead.status.replace("_", " ")}</span></td>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-indigo-500" style={{ width: `${lead.score}%` }} />
                        </div>
                        <span className="font-semibold">{lead.score}</span>
                      </div>
                    </td>
                    <td className="px-5 py-4 text-slate-600">{lead.owner?.name || "Unassigned"}</td>
                    <td className="px-5 py-4 text-slate-500">{date(lead.createdAt)}</td>
                    <td className="px-5 py-4">
                      <button onClick={() => openEdit(lead)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100">Edit</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 px-5 py-4">
            <p className="text-xs text-slate-500">Total records: {total}</p>
            <div className="flex gap-2">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm disabled:opacity-40">Previous</button>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm disabled:opacity-40">Next</button>
            </div>
          </div>
        </section>

        {selected && (
          <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/40" onClick={() => setSelected(null)}>
            <section onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-2xl">
              <div className="mb-8 flex items-center justify-between">
                <div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">Lead profile</p><h3 className="mt-1 text-2xl font-bold">{selected.firstName} {selected.lastName}</h3></div>
                <button onClick={() => setSelected(null)} className="rounded-lg bg-slate-100 px-3 py-2">✕</button>
              </div>
              <div className="space-y-5">
                {[
                  ["Email", selected.email],
                  ["Phone", selected.phone],
                  ["Company", selected.companyName],
                  ["Source", selected.source],
                  ["Owner", selected.owner?.name],
                  ["Created", date(selected.createdAt)],
                  ["Updated", date(selected.updatedAt)],
                  ["Lead ID", selected.id],
                ].map(([label, value]) => (
                  <div key={label} className="border-b border-slate-100 pb-3">
                    <p className="text-xs text-slate-500">{label}</p>
                    <p className="mt-1 break-all text-sm font-medium">{value || "—"}</p>
                  </div>
                ))}
                <div>
                  <p className="mb-2 text-xs text-slate-500">Lead status</p>
                  <select value={selected.status} onChange={(e) => void changeStatus(selected, e.target.value)} className="w-full rounded-xl border border-slate-200 p-3 text-sm">
                    {STATUSES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </div>
                <div className="rounded-xl bg-indigo-50 p-4">
                  <div className="flex justify-between text-sm font-semibold"><span>Lead score</span><span>{selected.score}/100</span></div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-white"><div className="h-full bg-indigo-600" style={{ width: `${selected.score}%` }} /></div>
                </div>
                <button onClick={() => { openEdit(selected); setSelected(null); }} className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-700">Edit Lead</button>
                {canDelete && <button onClick={() => void deleteLead(selected)} className="w-full rounded-xl border border-rose-200 py-3 text-sm font-semibold text-rose-600 hover:bg-rose-50">Delete Lead</button>}
              </div>
            </section>
          </div>
        )}

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4">
            <form onSubmit={saveLead} className="my-8 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl">
              <div className="mb-6 flex items-center justify-between">
                <div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">CRM / Leads</p><h3 className="mt-1 text-2xl font-bold">{editing ? "Edit Lead" : "Create Lead"}</h3></div>
                <button type="button" onClick={() => setShowForm(false)} className="rounded-lg bg-slate-100 px-3 py-2">✕</button>
              </div>

              {error && <p className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  ["First name", "firstName", true],
                  ["Last name", "lastName", true],
                  ["Email", "email", false],
                  ["Phone", "phone", false],
                  ["Company", "companyName", false],
                  ["Source", "source", false],
                ].map(([label, key, required]) => (
                  <label key={String(key)} className="text-sm font-medium text-slate-700">
                    {String(label)} {required && <span className="text-rose-500">*</span>}
                    <input
                      required={Boolean(required)}
                      type={key === "email" ? "email" : "text"}
                      value={form[key as keyof LeadForm] as string | number}
                      onChange={(e) => setForm((f) => ({ ...f, [String(key) as keyof Omit<LeadForm, "status" | "score">]: e.target.value }))}
                      className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3 outline-none focus:border-indigo-500"
                    />
                  </label>
                ))}

                <label className="text-sm font-medium text-slate-700">
                  Status
                  <select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3">
                    {STATUSES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </label>

                <label className="text-sm font-medium text-slate-700">
                  Score (0–100)
                  <input type="number" min="0" max="100" value={form.score} onChange={(e) => setForm((f) => ({ ...f, score: Number(e.target.value) }))} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3" />
                </label>
              </div>

              <div className="mt-7 flex justify-end gap-3">
                <button type="button" onClick={() => setShowForm(false)} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-semibold">Cancel</button>
                <button disabled={saving} className="rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving..." : editing ? "Save Changes" : "Create Lead"}</button>
              </div>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}

