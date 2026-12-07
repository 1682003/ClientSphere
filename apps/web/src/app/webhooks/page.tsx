"use client";
import Link from "next/link";

import { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4201/api/v1";

const EVENTS = [
  "lead.created",
  "lead.updated",
  "opportunity.created",
  "opportunity.updated",
  "opportunity.stage_changed",
  "activity.created",
  "activity.updated",
  "task.created",
  "task.updated",
];

type Endpoint = {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: { deliveries: number };
};

type Delivery = {
  id: string;
  event: string;
  status: string;
  attemptCount: number;
  responseStatus?: number | null;
  responseBody?: string | null;
  lastError?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
};

const initialForm = { name: "", url: "", events: ["lead.created"] };

export default function WebhooksPage() {
  const [token, setToken] = useState("");
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [selected, setSelected] = useState<Endpoint | null>(null);
  const [form, setForm] = useState(initialForm);
  const [secret, setSecret] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [role, setRole] = useState("");

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const request = async (path: string, options: RequestInit = {}) => {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { ...headers, ...(options.headers || {}) },
      cache: "no-store",
    });

    const result = await response.json().catch(() => ({}));

    if (response.status === 401) {
      localStorage.removeItem("clientsphere_token");
      window.location.href = "/";
      throw new Error("Session expired. Sign in again.");
    }

    if (!response.ok) {
      throw new Error(result?.error?.message || "Request failed.");
    }

    return result;
  };

  const loadEndpoints = useCallback(async (accessToken: string) => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API}/webhooks`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      const result = await response.json();

      if (response.status === 401) {
        localStorage.removeItem("clientsphere_token");
        window.location.href = "/";
        return;
      }

      if (!response.ok) throw new Error(result?.error?.message || "Unable to load endpoints.");

      setEndpoints(result.endpoints || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load webhooks.");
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
      .then((r) => setRole(r?.user?.role || ""))
      .catch(() => setRole(""));

    void loadEndpoints(saved);
  }, [loadEndpoints]);

  async function createEndpoint(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    setSecret("");

    try {
      const result = await request("/webhooks", {
        method: "POST",
        body: JSON.stringify(form),
      });

      setSecret(result.secret || "");
      setNotice("Endpoint created. Copy and securely store the signing secret now.");
      setForm(initialForm);
      setShowForm(false);
      await loadEndpoints(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Creation failed.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEndpoint(endpoint: Endpoint) {
    setError("");
    setNotice("");

    try {
      await request(`/webhooks/${endpoint.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !endpoint.isActive }),
      });
      setNotice(`Endpoint ${endpoint.isActive ? "disabled" : "enabled"}.`);
      await loadEndpoints(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    }
  }

  async function deleteEndpoint(endpoint: Endpoint) {
    if (!window.confirm(`Delete webhook "${endpoint.name}" and its delivery history?`)) return;

    setError("");
    setNotice("");

    try {
      await request(`/webhooks/${endpoint.id}`, { method: "DELETE" });
      if (selected?.id === endpoint.id) {
        setSelected(null);
        setDeliveries([]);
      }
      setNotice("Webhook endpoint deleted.");
      await loadEndpoints(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    }
  }

  async function loadDeliveries(endpoint: Endpoint) {
    setSelected(endpoint);
    setError("");
    setDeliveries([]);

    try {
      const result = await request(`/webhooks/${endpoint.id}/deliveries`);
      setDeliveries(result.deliveries || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load deliveries.");
    }
  }

  async function retryDelivery(delivery: Delivery) {
    if (!selected) return;

    setError("");
    setNotice("");

    try {
      const result = await request(
        `/webhooks/${selected.id}/retry/${delivery.id}`,
        { method: "POST" },
      );
      setNotice(result.message || "Retry queued.");
      await loadDeliveries(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Retry failed.");
    }
  }

  function toggleEvent(eventName: string) {
    setForm((current) => ({
      ...current,
      events: current.events.includes(eventName)
        ? current.events.filter((event) => event !== eventName)
        : [...current.events, eventName],
    }));
  }

  const canManage = ["CRM_ADMIN", "SALES_MANAGER"].includes(role);

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link href="/" className="text-sm font-semibold text-indigo-600">← ClientSphere</Link>
            <h1 className="mt-3 text-3xl font-bold">Webhook Management</h1>
            <p className="mt-1 text-sm text-slate-500">
              Manage outbound event notifications and inspect delivery attempts.
            </p>
          </div>
          {canManage && (
            <button
              onClick={() => setShowForm(!showForm)}
              className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              {showForm ? "Cancel" : "+ Add endpoint"}
            </button>
          )}
        </header>

        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}

        {secret && (
          <section className="rounded-xl border border-amber-300 bg-amber-50 p-5">
            <h2 className="font-bold text-amber-900">Signing secret — shown only once</h2>
            <p className="my-2 text-sm text-amber-800">Copy this secret into your receiver's secure secret store. It cannot be retrieved later.</p>
            <code className="block overflow-x-auto rounded bg-white p-3 text-sm">{secret}</code>
            <button
              onClick={() => navigator.clipboard.writeText(secret)}
              className="mt-3 rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white"
            >
              Copy secret
            </button>
          </section>
        )}

        {showForm && canManage && (
          <form onSubmit={createEndpoint} className="space-y-5 rounded-xl border bg-white p-6 shadow-sm">
            <h2 className="text-xl font-bold">Create webhook endpoint</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="grid gap-2 text-sm font-semibold">
                Endpoint name
                <input required minLength={2} maxLength={120} value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Production CRM receiver"
                  className="rounded-lg border p-3 font-normal outline-none focus:border-indigo-500" />
              </label>
              <label className="grid gap-2 text-sm font-semibold">
                HTTPS destination URL
                <input required type="url" value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                  placeholder="https://example.com/webhooks"
                  className="rounded-lg border p-3 font-normal outline-none focus:border-indigo-500" />
              </label>
            </div>

            <div>
              <h3 className="mb-3 text-sm font-bold">Subscribe to events</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {EVENTS.map((eventName) => (
                  <label key={eventName} className="flex items-center gap-2 rounded-lg border p-3 text-sm">
                    <input type="checkbox" checked={form.events.includes(eventName)}
                      onChange={() => toggleEvent(eventName)} />
                    {eventName}
                  </label>
                ))}
              </div>
            </div>

            <button disabled={saving || form.events.length === 0}
              className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
              {saving ? "Creating..." : "Create endpoint"}
            </button>
          </form>
        )}

        <section className="rounded-xl border bg-white shadow-sm">
          <div className="flex items-center justify-between border-b p-5">
            <div>
              <h2 className="text-lg font-bold">Configured endpoints</h2>
              <p className="text-sm text-slate-500">{endpoints.length} endpoint(s)</p>
            </div>
            <button onClick={() => void loadEndpoints(token)}
              className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-slate-50">
              Refresh
            </button>
          </div>

          {loading ? <p className="p-8 text-sm text-slate-500">Loading endpoints...</p> :
            endpoints.length === 0 ? <p className="p-8 text-sm text-slate-500">No webhook endpoints configured.</p> :
            <div className="divide-y">
              {endpoints.map((endpoint) => (
                <article key={endpoint.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold">{endpoint.name}</h3>
                      <span className={`rounded-full px-2 py-1 text-xs font-bold ${endpoint.isActive ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                        {endpoint.isActive ? "ACTIVE" : "DISABLED"}
                      </span>
                    </div>
                    <p className="mt-1 break-all text-sm text-slate-500">{endpoint.url}</p>
                    <p className="mt-2 text-xs text-slate-500">
                      {endpoint.events.join(" · ")} · {endpoint._count?.deliveries ?? 0} deliveries
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => void loadDeliveries(endpoint)}
                      className="rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-slate-50">
                      Deliveries
                    </button>
                    {canManage && <>
                      <button onClick={() => void toggleEndpoint(endpoint)}
                        className="rounded-lg border px-3 py-2 text-sm font-semibold hover:bg-slate-50">
                        {endpoint.isActive ? "Disable" : "Enable"}
                      </button>
                      <button onClick={() => void deleteEndpoint(endpoint)}
                        className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">
                        Delete
                      </button>
                    </>}
                  </div>
                </article>
              ))}
            </div>
          }
        </section>

        {selected && (
          <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-5">
              <div>
                <h2 className="text-lg font-bold">Delivery history</h2>
                <p className="text-sm text-slate-500">{selected.name} · Latest 100 attempts</p>
              </div>
              <button onClick={() => void loadDeliveries(selected)}
                className="rounded-lg border px-4 py-2 text-sm font-semibold">Refresh history</button>
            </div>

            {deliveries.length === 0 ? <p className="p-8 text-sm text-slate-500">No delivery records found.</p> :
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="p-4">Event</th>
                      <th className="p-4">Status</th>
                      <th className="p-4">Attempts</th>
                      <th className="p-4">HTTP</th>
                      <th className="p-4">Created</th>
                      <th className="p-4">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {deliveries.map((delivery) => (
                      <tr key={delivery.id}>
                        <td className="p-4 font-medium">{delivery.event}</td>
                        <td className="p-4">
                          <span className={`rounded-full px-2 py-1 text-xs font-bold ${delivery.status === "DELIVERED" ? "bg-emerald-100 text-emerald-700" : delivery.status === "FAILED" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}>
                            {delivery.status}
                          </span>
                          {delivery.lastError && <p className="mt-1 max-w-xs break-words text-xs text-red-600">{delivery.lastError}</p>}
                        </td>
                        <td className="p-4">{delivery.attemptCount}</td>
                        <td className="p-4">{delivery.responseStatus ?? "—"}</td>
                        <td className="p-4 whitespace-nowrap">{new Date(delivery.createdAt).toLocaleString("en-IN")}</td>
                        <td className="p-4">
                          {canManage && delivery.status === "FAILED" && selected.isActive &&
                            <button onClick={() => void retryDelivery(delivery)}
                              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white">
                              Retry
                            </button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          </section>
        )}
      </div>
    </main>
  );
}
