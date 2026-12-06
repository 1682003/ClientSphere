"use client";

import { useEffect, useState } from "react";

const API = "http://localhost:4201/api/v1";

export default function TimelinePage() {
  const [activities, setActivities] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const token = localStorage.getItem("clientsphere_token");
        if (!token) throw new Error("Please sign in again.");

        const headers = { Authorization: `Bearer ${token}` };
        const [a, t] = await Promise.all([
          fetch(`${API}/activities?page=1&limit=100`, { headers, cache: "no-store" }),
          fetch(`${API}/tasks?page=1&limit=100`, { headers, cache: "no-store" }),
        ]);

        const ad = await a.json();
        const td = await t.json();

        if (!a.ok) throw new Error(ad?.error?.message ?? "Unable to load activities.");
        if (!t.ok) throw new Error(td?.error?.message ?? "Unable to load tasks.");

        setActivities(ad.activities ?? ad.items ?? []);
        setTasks(td.tasks ?? td.items ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Timeline loading failed.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  const events = [
    ...activities.map((item) => ({
      id: item.id,
      label: item.subject ?? "Activity",
      description: item.description ?? "",
      type: item.type ?? "ACTIVITY",
      date: item.occurredAt ?? item.createdAt,
    })),
    ...tasks.map((item) => ({
      id: item.id,
      label: item.title ?? "Task",
      description: item.description ?? "",
      type: `TASK · ${item.status ?? "OPEN"}`,
      date: item.dueDate ?? item.createdAt,
    })),
  ].sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime());

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <p className="text-sm text-cyan-400">CLIENTSPHERE / CRM</p>
          <h1 className="mt-2 text-3xl font-bold">Unified Activity Timeline</h1>
          <p className="mt-2 text-sm text-slate-400">Recent activities and tasks in chronological order.</p>
        </header>

        {error && <div className="rounded-lg border border-red-800 bg-red-950 p-3 text-red-300">{error}</div>}
        {loading ? <p className="py-12 text-center text-slate-400">Loading timeline...</p> :
          events.length === 0 ? <p className="rounded-xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">No timeline events found.</p> :
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="space-y-5">
              {events.map((event) => (
                <article key={`${event.type}-${event.id}`} className="relative border-l-2 border-cyan-900 pb-5 pl-6 last:pb-0">
                  <span className="absolute -left-[7px] top-1 h-3 w-3 rounded-full bg-cyan-400" />
                  <p className="text-xs uppercase tracking-wide text-cyan-400">{event.type}</p>
                  <h2 className="mt-1 font-semibold">{event.label}</h2>
                  {event.description && <p className="mt-1 text-sm text-slate-400">{event.description}</p>}
                  <p className="mt-2 text-xs text-slate-500">
                    {event.date ? new Date(event.date).toLocaleString("en-IN") : "Date unavailable"}
                  </p>
                </article>
              ))}
            </div>
          </section>
        }
      </div>
    </main>
  );
}
