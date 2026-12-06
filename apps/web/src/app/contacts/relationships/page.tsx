"use client";

import { useEffect, useState } from "react";

const API = "http://localhost:4201/api/v1";

export default function ContactRelationshipsPage() {
  const [contacts, setContacts] = useState<any[]>([]);
  const [companies, setCompanies] = useState<any[]>([]);
  const [contactId, setContactId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);
  const [relationships, setRelationships] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const headers = () => ({
    "Content-Type": "application/json",
    Authorization: `Bearer ${localStorage.getItem("clientsphere_token") ?? ""}`,
  });

  async function api(path: string, options: RequestInit = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { ...headers(), ...options.headers },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || `HTTP ${response.status}`);
    return data;
  }

  function extract(data: any, keys: string[]) {
    for (const key of keys) {
      if (Array.isArray(data?.[key])) return data[key];
    }
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.data)) return data.data;
    return [];
  }

  async function loadRelationships(id: string) {
    if (!id) {
      setRelationships([]);
      return;
    }

    const data = await api(`/contacts/${id}`);
    const contact = data.contact ?? data;
    const links =
      contact.companies ??
      contact.companyLinks ??
      contact.contactCompanies ??
      data.companies ??
      [];
    setRelationships(Array.isArray(links) ? links : []);
  }

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [contactData, companyData] = await Promise.all([
        api("/contacts?page=1&limit=100"),
        api("/companies?page=1&limit=100"),
      ]);
      const contactRows = extract(contactData, ["contacts"]);
      const companyRows = extract(companyData, ["companies"]);
      setContacts(contactRows);
      setCompanies(companyRows);

      if (contactRows.length && !contactId) {
        setContactId(contactRows[0].id);
        await loadRelationships(contactRows[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load records.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (contactId) {
      void loadRelationships(contactId).catch((e) =>
        setError(e instanceof Error ? e.message : "Unable to load relationships.")
      );
    }
  }, [contactId]);

  async function addRelationship(event: React.FormEvent) {
    event.preventDefault();
    if (!contactId || !companyId) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      await api(`/contacts/${contactId}/companies`, {
        method: "POST",
        body: JSON.stringify({ companyId, jobTitle: jobTitle.trim() || undefined, isPrimary }),
      });
      setCompanyId("");
      setJobTitle("");
      setIsPrimary(false);
      await loadRelationships(contactId);
      setNotice("Company relationship added.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to add relationship.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRelationship(company: any) {
    const id = company.companyId ?? company.company?.id ?? company.id;
    if (!id || !window.confirm("Remove this company relationship?")) return;

    setBusy(true);
    setError("");
    try {
      await api(`/contacts/${contactId}/companies/${id}`, { method: "DELETE" });
      await loadRelationships(contactId);
      setNotice("Relationship removed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to remove relationship.");
    } finally {
      setBusy(false);
    }
  }

  const selectedContact = contacts.find((c) => c.id === contactId);

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <p className="text-sm text-cyan-400">CLIENTSPHERE / RELATIONSHIPS</p>
          <h1 className="mt-2 text-3xl font-bold">Contact–Company Relationships</h1>
          <p className="mt-2 text-sm text-slate-400">
            A contact can be associated with multiple companies.
          </p>
        </header>

        {error && <div className="rounded-lg border border-red-800 bg-red-950 p-3 text-red-300">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-800 bg-emerald-950 p-3 text-emerald-300">{notice}</div>}

        {loading ? <p className="text-slate-400">Loading CRM records...</p> : (
          <>
            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <label className="mb-2 block text-sm text-slate-400">Select contact</label>
              <select
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3"
              >
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.firstName} {c.lastName} — {c.email ?? c.id}
                  </option>
                ))}
              </select>

              {selectedContact && (
                <div className="mt-4 rounded-lg bg-slate-950 p-4">
                  <h2 className="font-semibold">{selectedContact.firstName} {selectedContact.lastName}</h2>
                  <p className="mt-1 text-sm text-slate-400">{selectedContact.email ?? "No email"} · {selectedContact.phone ?? "No phone"}</p>
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="mb-4 text-lg font-semibold">Link a company</h2>
              <form onSubmit={addRelationship} className="grid gap-4 md:grid-cols-2">
                <label className="space-y-2 text-sm">
                  <span>Company</span>
                  <select required value={companyId} onChange={(e) => setCompanyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                    <option value="">Select company</option>
                    {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="space-y-2 text-sm">
                  <span>Job title at this company</span>
                  <input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="e.g. Director, Advisor"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3" />
                </label>
                <label className="flex items-center gap-2 text-sm md:col-span-2">
                  <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
                  Set as primary company
                </label>
                <button disabled={busy || !contactId || !companyId}
                  className="rounded-lg bg-cyan-500 px-5 py-3 font-semibold text-slate-950 disabled:opacity-40 md:col-span-2">
                  {busy ? "Saving..." : "Add relationship"}
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="mb-4 text-lg font-semibold">Linked companies ({relationships.length})</h2>
              {relationships.length === 0 ? (
                <p className="py-8 text-center text-slate-400">No company relationships found.</p>
              ) : (
                <div className="space-y-3">
                  {relationships.map((link, index) => {
                    const company = link.company ?? link;
                    const id = link.companyId ?? company.id;
                    return (
                      <div key={id ?? index} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 p-4">
                        <div>
                          <p className="font-semibold">{company.name ?? "Company"}</p>
                          <p className="mt-1 text-sm text-slate-400">
                            {link.jobTitle ?? "—"} {link.isPrimary ? "· Primary company" : ""}
                          </p>
                        </div>
                        <button disabled={busy} onClick={() => void removeRelationship(link)}
                          className="text-sm text-red-400 hover:text-red-300 disabled:opacity-40">
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
