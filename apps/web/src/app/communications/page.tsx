"use client";
import Link from "next/link";

import { useCallback, useEffect, useState, type FormEvent } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4201/api/v1";

type RecordItem = {
  id: string;
  kind: string;
  direction: string;
  status: string;
  subject: string;
  description?: string | null;
  recipient?: string | null;
  phoneNumber?: string | null;
  scheduledAt?: string | null;
  occurredAt: string;
  durationMinutes?: number | null;
  outcome?: string | null;
  user?: { name: string };
};

export default function CommunicationsPage() {
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [kind, setKind] = useState("EMAIL");
  const [filter, setFilter] = useState("ALL");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [recipient, setRecipient] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [outcome, setOutcome] = useState("Connected");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const token = localStorage.getItem("clientsphere_token");
    if (!token) {
      setError("Please log in to access communications.");
      return;
    }

    const response = await fetch(
      `${API}/communications?limit=100${filter === "ALL" ? "" : `&kind=${filter}`}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      },
    );

    if (response.status === 401) {
      localStorage.removeItem("clientsphere_token");
      setError("Session expired. Please log in again.");
      return;
    }

    const body = await response.json();
    if (!response.ok) {
      setError(body.error?.message ?? "Unable to load records.");
      return;
    }

    setRecords(body.records ?? []);
    setError("");
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");

    const token = localStorage.getItem("clientsphere_token");
    if (!token) {
      setError("Please log in first.");
      setBusy(false);
      return;
    }

    const payload: Record<string, unknown> = {
      kind,
      subject,
      description,
      direction: "OUTBOUND",
    };

    if (kind === "EMAIL") payload.recipient = recipient;
    if (kind === "CALL") {
      payload.phoneNumber = phoneNumber;
      payload.durationMinutes = Number(durationMinutes);
      payload.outcome = outcome;
    }
    if (kind === "CALENDAR") {
      payload.scheduledAt = new Date(scheduledAt).toISOString();
      payload.durationMinutes = Number(durationMinutes);
    }

    try {
      const response = await fetch(`${API}/communications`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const body = await response.json();

      if (!response.ok) {
        setError(body.error?.message ?? "Unable to create record.");
      } else {
        setMessage(
          kind === "EMAIL"
            ? "Email saved in sandbox. No real email was sent."
            : kind === "CALL"
              ? "Mock call logged successfully. No real phone call was placed."
              : "Calendar event saved successfully.",
        );
        setSubject("");
        setDescription("");
        setRecipient("");
        setPhoneNumber("");
        setScheduledAt("");
        await load();
      }
    } catch {
      setError("API connection failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ padding: 32, maxWidth: 1200, margin: "0 auto", color: "#172033" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 30, fontWeight: 750 }}>Communications Hub</h1>
          <p style={{ color: "#64748b", marginTop: 6 }}>Email, calendar and telephony sandbox integrations</p>
        </div>
        <Link href="/" style={{ color: "#2563eb" }}>← Dashboard</Link>
      </div>

      <div style={{ marginTop: 24, padding: 12, borderRadius: 8, background: "#fff7ed", color: "#9a3412" }}>
        Sandbox mode: email delivery and phone calls are simulated. Calendar events are stored in ClientSphere, not synced to an external calendar.
      </div>

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 20, marginTop: 24 }}>
        <form onSubmit={submit} style={{ padding: 22, border: "1px solid #e2e8f0", borderRadius: 12, background: "white", display: "grid", gap: 12 }}>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Create communication</h2>

          <label>
            Type
            <select value={kind} onChange={(e) => setKind(e.target.value)} style={field}>
              <option value="EMAIL">Email</option>
              <option value="CALENDAR">Calendar event</option>
              <option value="CALL">Phone call</option>
            </select>
          </label>

          <label>
            Subject / title
            <input required minLength={2} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} style={field} />
          </label>

          {kind === "EMAIL" && (
            <label>
              Recipient email
              <input required type="email" value={recipient} onChange={(e) => setRecipient(e.target.value)} style={field} />
            </label>
          )}

          {kind === "CALL" && (
            <>
              <label>
                Phone number
                <input required value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} style={field} />
              </label>
              <label>
                Call outcome
                <select value={outcome} onChange={(e) => setOutcome(e.target.value)} style={field}>
                  <option>Connected</option>
                  <option>No answer</option>
                  <option>Busy</option>
                  <option>Voicemail</option>
                  <option>Follow-up required</option>
                </select>
              </label>
            </>
          )}

          {kind === "CALENDAR" && (
            <label>
              Event date and time
              <input required type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} style={field} />
            </label>
          )}

          {(kind === "CALL" || kind === "CALENDAR") && (
            <label>
              Duration (minutes)
              <input type="number" min="1" max="1440" value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} style={field} />
            </label>
          )}

          <label>
            Description / notes
            <textarea rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} style={field} />
          </label>

          <button disabled={busy} type="submit" style={{ padding: 12, border: 0, borderRadius: 8, background: "#2563eb", color: "white", fontWeight: 700, cursor: "pointer" }}>
            {busy ? "Saving..." : "Save communication"}
          </button>

          {message && <p style={{ color: "#15803d" }}>{message}</p>}
          {error && <p style={{ color: "#dc2626" }}>{error}</p>}
        </form>

        <section style={{ padding: 22, border: "1px solid #e2e8f0", borderRadius: 12, background: "white" }}>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>Communication history</h2>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} style={field}>
            <option value="ALL">All types</option>
            <option value="EMAIL">Emails</option>
            <option value="CALENDAR">Calendar events</option>
            <option value="CALL">Calls</option>
          </select>

          <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
            {records.length === 0 && <p style={{ color: "#64748b" }}>No communication records yet.</p>}
            {records.map((record) => (
              <article key={record.id} style={{ padding: 14, border: "1px solid #e2e8f0", borderRadius: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong>{record.subject}</strong>
                  <span style={{ fontSize: 12, color: "#2563eb" }}>{record.kind}</span>
                </div>
                <p style={{ fontSize: 13, color: "#64748b", marginTop: 5 }}>
                  {record.status} · {new Date(record.scheduledAt ?? record.occurredAt).toLocaleString()}
                </p>
                {record.recipient && <p style={{ fontSize: 13 }}>To: {record.recipient}</p>}
                {record.phoneNumber && <p style={{ fontSize: 13 }}>Phone: {record.phoneNumber}</p>}
                {record.outcome && <p style={{ fontSize: 13 }}>Outcome: {record.outcome}</p>}
                {record.description && <p style={{ fontSize: 13, marginTop: 6 }}>{record.description}</p>}
                <p style={{ fontSize: 12, color: "#64748b", marginTop: 6 }}>By {record.user?.name ?? "Former user"}</p>
              </article>
            ))}
          </div>
        </section>
      </section>
    </main>
  );
}

const field = {
  display: "block",
  width: "100%",
  boxSizing: "border-box" as const,
  padding: 10,
  marginTop: 6,
  border: "1px solid #cbd5e1",
  borderRadius: 7,
  background: "white",
};