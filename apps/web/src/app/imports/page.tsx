"use client";

import { useMemo, useState } from "react";

type LeadRow = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  companyName: string;
  source: string;
  status: string;
  score: number;
  errors: string[];
  duplicate: boolean;
  original: Record<string, string>;
};

const API = "http://localhost:4201/api/v1";

function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === '"' && quoted && text[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

function normalize(value: string) {
  return value.trim().toLowerCase();
}

function scoreLead(row: Record<string, string>) {
  let score = 0;
  const reasons: string[] = [];

  if (row.email) { score += 25; reasons.push("Email available +25"); }
  if (row.phone) { score += 20; reasons.push("Phone available +20"); }
  if (row.companyName) { score += 20; reasons.push("Company available +20"); }
  if (row.source) { score += 10; reasons.push("Source available +10"); }
  if (row.firstName && row.lastName) { score += 15; reasons.push("Full name available +15"); }
  if (row.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
    score += 10;
    reasons.push("Valid email format +10");
  }

  return { score: Math.min(100, score), reasons };
}

export default function LeadImportPage() {
  const [headers, setHeaders] = useState<string[]>([]);
  const [records, setRecords] = useState<Record<string, string>[]>([]);
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState({ imported: 0, failed: 0 });
  const [fileName, setFileName] = useState("leads.csv");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [mapping, setMapping] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    companyName: "",
    source: "",
  });

  async function parseFile(file?: File) {
    if (!file) return;
    setError("");
    setNotice("");

    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Please upload a CSV file.");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("Maximum file size is 5 MB.");
      return;
    }

    try {
      const content = await file.text();
      const parsed = parseCSV(content);
      if (parsed.length < 2) throw new Error("CSV must contain a header and at least one data row.");

      const cols = parsed[0].map((v) => v.trim().replace(/^\uFEFF/, ""));
      const data = parsed.slice(1).map((values) =>
        Object.fromEntries(cols.map((col, index) => [col, (values[index] ?? "").trim()]))
      );

      setHeaders(cols);
      setFileName(file.name);
      setIdempotencyKey(crypto.randomUUID());
      setRecords(data);

      const find = (...names: string[]) =>
        cols.find((h) => names.includes(h.toLowerCase().replace(/[\s_-]/g, ""))) ?? "";

      setMapping({
        firstName: find("firstname", "first"),
        lastName: find("lastname", "last"),
        email: find("email", "emailaddress"),
        phone: find("phone", "phonenumber", "mobile"),
        companyName: find("company", "companyname", "organization"),
        source: find("source", "leadsource"),
      });

      setLeads([]);
      setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : "CSV parsing failed.");
    }
  }

  const preview = useMemo(() => {
    if (!records.length || !mapping.firstName || !mapping.lastName) return [];

    const seenEmails = new Set<string>();
    const seenPhones = new Set<string>();

    return records.map((record): LeadRow => {
      const value = (key: keyof typeof mapping) =>
        mapping[key] ? (record[mapping[key]] ?? "").trim() : "";

      const lead = {
        firstName: value("firstName"),
        lastName: value("lastName"),
        email: value("email").toLowerCase(),
        phone: value("phone"),
        companyName: value("companyName"),
        source: value("source"),
        status: "NEW",
        score: 0,
        errors: [] as string[],
        duplicate: false,
        original: record,
      };

      if (!lead.firstName) lead.errors.push("First name required");
      if (!lead.lastName) lead.errors.push("Last name required");
      if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
        lead.errors.push("Invalid email format");
      }

      const email = normalize(lead.email);
      const phone = lead.phone.replace(/\D/g, "");

      if (email && seenEmails.has(email)) lead.duplicate = true;
      if (phone && seenPhones.has(phone)) lead.duplicate = true;
      if (email) seenEmails.add(email);
      if (phone) seenPhones.add(phone);

      const scored = scoreLead({ firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, companyName: lead.companyName, source: lead.source });
      lead.score = scored.score;
      return lead;
    });
  }, [records, mapping]);

  async function validateAndPreview() {
    if (!mapping.firstName || !mapping.lastName) {
      setError("Map both First Name and Last Name columns.");
      return;
    }

    setLeads(preview);
    setStep(3);
    setError("");
  }

  async function importRecords() {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const token = localStorage.getItem("clientsphere_token");
      if (!token) throw new Error("Please sign in again.");

      // Rows flagged as duplicate in the preview are deliberately excluded.
      // Invalid rows are sent so the backend can record their validation errors.
      const rowsToSubmit = leads
        .filter((lead) => !lead.duplicate)
        .map((lead) => ({
          firstName: lead.firstName,
          lastName: lead.lastName,
          email: lead.email || undefined,
          phone: lead.phone || undefined,
          companyName: lead.companyName || undefined,
          source: lead.source || undefined,
          status: "NEW",
          score: lead.score,
        }));

      if (!rowsToSubmit.length) {
        throw new Error("No rows available to submit. All rows were duplicates.");
      }

      const response = await fetch(`${API}/imports`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": idempotencyKey || crypto.randomUUID(),
        },
        body: JSON.stringify({
          fileName,
          rows: rowsToSubmit,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data?.error?.message ?? "Bulk lead import failed."
        );
      }

      const summary = data.summary ?? data.batch ?? {};
      const imported = summary.importedRows ?? 0;
      const invalid = summary.invalidRows ?? 0;
      const duplicates = summary.duplicateRows ?? 0;
      const failed = summary.failedRows ?? 0;
      const clientSkipped = leads.filter((lead) => lead.duplicate).length;

      setResult({
        imported,
        failed: invalid + duplicates + failed + clientSkipped,
      });

      setNotice(
        `Import finished: ${imported} imported, ${invalid} invalid, ` +
        `${duplicates} server duplicates, ${clientSkipped} preview duplicates, ` +
        `${failed} failed.`
      );

      setStep(4);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }
  const invalidCount = leads.filter((l) => l.errors.length).length;
  const duplicateCount = leads.filter((l) => l.duplicate).length;

  return (
    <main className="min-h-screen bg-slate-950 p-5 text-slate-100 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <p className="text-sm text-cyan-400">CLIENTSPHERE / DATA MANAGEMENT</p>
          <h1 className="mt-2 text-3xl font-bold">Lead Import Wizard</h1>
          <p className="mt-2 text-sm text-slate-400">Upload, map, validate, review and import CSV leads.</p>
        </header>

        <div className="grid grid-cols-4 gap-2">
          {["Upload", "Map fields", "Preview", "Import"].map((label, index) => (
            <div key={label} className={`rounded-lg p-3 text-center text-xs sm:text-sm ${step >= index + 1 ? "bg-cyan-500 text-slate-950" : "bg-slate-900 text-slate-500"}`}>
              {index + 1}. {label}
            </div>
          ))}
        </div>

        {error && <div className="rounded-lg border border-red-800 bg-red-950 p-3 text-red-300">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-800 bg-emerald-950 p-3 text-emerald-300">{notice}</div>}

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <h2 className="mb-4 text-lg font-semibold">1. Upload CSV file</h2>
          <input type="file" accept=".csv,text/csv" onChange={(e) => void parseFile(e.target.files?.[0])}
            className="block w-full text-sm text-slate-300 file:mr-4 file:rounded-lg file:border-0 file:bg-cyan-500 file:px-4 file:py-2 file:font-semibold file:text-slate-950" />
          <p className="mt-3 text-xs text-slate-500">Maximum 5 MB. CSV files only. Use UTF-8 encoding where possible.</p>
          <a href="/sample-leads.csv" download className="mt-3 inline-block text-sm text-cyan-400">Download sample CSV</a>
        </section>

        {step >= 2 && step < 4 && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <h2 className="mb-4 text-lg font-semibold">2. Map CSV columns</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(mapping) as Array<keyof typeof mapping>).map((key) => (
                <label key={key} className="space-y-2 text-sm">
                  <span className="capitalize">{key.replace(/([A-Z])/g, " $1")}</span>
                  <select value={mapping[key]} onChange={(e) => setMapping({ ...mapping, [key]: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3">
                    <option value="">Not mapped</option>
                    {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <button onClick={() => void validateAndPreview()}
              className="mt-5 rounded-lg bg-cyan-500 px-5 py-3 font-semibold text-slate-950">
              Validate and preview {records.length} rows
            </button>
          </section>
        )}

        {step >= 3 && step < 4 && (
          <>
            <section className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><p className="text-sm text-slate-400">Rows</p><p className="mt-2 text-2xl font-bold">{leads.length}</p></div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><p className="text-sm text-slate-400">Invalid</p><p className="mt-2 text-2xl font-bold text-red-400">{invalidCount}</p></div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4"><p className="text-sm text-slate-400">Duplicate candidates</p><p className="mt-2 text-2xl font-bold text-amber-400">{duplicateCount}</p></div>
            </section>

            <section className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="mb-4 text-lg font-semibold">3. Preview and validate</h2>
              <table className="w-full min-w-[850px] text-left text-sm">
                <thead className="border-b border-slate-700 text-slate-400">
                  <tr>
                    {["Name", "Email", "Phone", "Company", "Score", "Validation"].map((h) => <th key={h} className="p-3">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {leads.slice(0, 100).map((lead, index) => (
                    <tr key={index} className="border-b border-slate-800">
                      <td className="p-3">{lead.firstName} {lead.lastName}</td>
                      <td className="p-3">{lead.email || "—"}</td>
                      <td className="p-3">{lead.phone || "—"}</td>
                      <td className="p-3">{lead.companyName || "—"}</td>
                      <td className="p-3">{lead.score}/100</td>
                      <td className="p-3">
                        {lead.errors.length ? <span className="text-red-400">{lead.errors.join(", ")}</span> :
                          lead.duplicate ? <span className="text-amber-400">Duplicate in file</span> :
                          <span className="text-emerald-400">Valid</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {leads.length > 100 && <p className="mt-3 text-xs text-slate-400">Showing first 100 rows; all valid rows will be processed.</p>}
              <button disabled={busy || !leads.some((l) => !l.errors.length && !l.duplicate)}
                onClick={() => void importRecords()}
                className="mt-5 rounded-lg bg-emerald-500 px-5 py-3 font-semibold text-slate-950 disabled:opacity-40">
                {busy ? "Importing..." : "Import valid, non-duplicate leads"}
              </button>
            </section>
          </>
        )}

        {step === 4 && (
          <section className="rounded-xl border border-emerald-900 bg-slate-900 p-6">
            <h2 className="text-xl font-semibold">Import summary</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg bg-slate-950 p-4"><p className="text-sm text-slate-400">Successfully imported</p><p className="mt-2 text-3xl font-bold text-emerald-400">{result.imported}</p></div>
              <div className="rounded-lg bg-slate-950 p-4"><p className="text-sm text-slate-400">Skipped / failed</p><p className="mt-2 text-3xl font-bold text-amber-400">{result.failed}</p></div>
            </div>
            <button onClick={() => { setStep(1); setRecords([]); setLeads([]); setHeaders([]); setNotice(""); setFileName("leads.csv"); setIdempotencyKey(""); }}
              className="mt-5 rounded-lg bg-cyan-500 px-5 py-3 font-semibold text-slate-950">
              Start another import
            </button>
          </section>
        )}
      </div>
    </main>
  );
}

