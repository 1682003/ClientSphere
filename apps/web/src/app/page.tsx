"use client";

import { useCallback, useEffect, useState } from "react";

const API =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4201/api/v1";

type DashboardData = {
  generatedAt: string;
  summary: {
    leads: number;
    contacts: number;
    companies: number;
    opportunities: number;
    openOpportunities: number;
    pipelines: number;
    tasks: number;
    overdueTasks: number;
    completedTasks: number;
    totalPipelineValue: string;
    currency: string;
  };
  breakdown: {
    leadsByStatus: Record<string, number>;
    opportunitiesByStatus: Record<string, number>;
    tasksByStatus: Record<string, number>;
  };
  recentActivities: {
    items: Array<{
      id: string;
      type: string;
      subject: string;
      description?: string | null;
      occurredAt: string;
      user?: { name: string } | null;
    }>;
    pagination: {
      total: number;
    };
  };
  recentOpportunities: Array<{
    id: string;
    name: string;
    amount: string;
    currency: string;
    status: string;
    owner?: { name: string } | null;
    pipeline?: { name: string } | null;
    stage?: { name: string; probability: number } | null;
  }>;
};

const initialForm = {
  email: "",
  password: "",
  organizationSlug: "",
};

function formatCurrency(value: string, currency: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

function formatDate(value: string) {
  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function Home() {
  const [token, setToken] = useState("");
  const [form, setForm] = useState(initialForm);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [user, setUser] = useState<any>(null);

  const loadDashboard = useCallback(async (accessToken: string) => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API}/dashboard?page=1&limit=8`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        cache: "no-store",
      });

      if (response.status === 401 || response.status === 403) {
        localStorage.removeItem("clientsphere_token");
        setToken("");
        setData(null);
        setUser(null);
        throw new Error("Your session expired. Please sign in again.");
      }

      if (!response.ok) {
        throw new Error("Unable to load dashboard data.");
      }

      const result = await response.json();
      setData(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Dashboard request failed."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem("clientsphere_token");

    if (saved) {
      setToken(saved);
      void loadDashboard(saved);
    }
  }, [loadDashboard]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginLoading(true);
    setError("");

    try {
      const response = await fetch(`${API}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result?.error?.message || "Invalid login credentials."
        );
      }

      const accessToken = result.accessToken;

      if (!accessToken) {
        throw new Error("Authentication response did not contain a token.");
      }

      localStorage.setItem("clientsphere_token", accessToken);
      setToken(accessToken);
      setUser(result.user || null);

      await loadDashboard(accessToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setLoginLoading(false);
    }
  }

  function logout() {
    localStorage.removeItem("clientsphere_token");
    setToken("");
    setData(null);
    setUser(null);
    setForm(initialForm);
    setError("");
  }

  const cards = data
    ? [
        { label: "Total Leads", value: data.summary.leads, icon: "\u25CF" },
        { label: "Contacts", value: data.summary.contacts, icon: "\u25CF" },
        { label: "Companies", value: data.summary.companies, icon: "\u25CF" },
        {
          label: "Open Opportunities",
          value: data.summary.openOpportunities,
          icon: "\u25CF",
        },
        { label: "Active Tasks", value: data.summary.tasks, icon: "\u25CF" },
        {
          label: "Overdue Tasks",
          value: data.summary.overdueTasks,
          icon: "\u25CF",
        },
      ]
    : [];

  if (!token) {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="brand-mark">C</div>
          <p className="eyebrow">CLIENT RELATIONSHIP MANAGEMENT</p>
          <h1>Welcome to ClientSphere</h1>
          <p className="muted">
            Sign in to manage your customers, sales pipeline and team.
          </p>

          <form onSubmit={login} className="login-form">
            <label>
              Email address
              <input
                type="email"
                required
                autoComplete="username"
                placeholder="you@company.com"
                value={form.email}
                onChange={(e) =>
                  setForm({ ...form, email: e.target.value })
                }
              />
            </label>

            <label>
              Password
              <input
                type="password"
                required
                autoComplete="current-password"
                placeholder="Enter your password"
                value={form.password}
                onChange={(e) =>
                  setForm({ ...form, password: e.target.value })
                }
              />
            </label>

            <label>
              Organization slug
              <input
                required
                placeholder="your-organization"
                value={form.organizationSlug}
                onChange={(e) =>
                  setForm({
                    ...form,
                    organizationSlug: e.target.value,
                  })
                }
              />
            </label>

            {error && <div className="error-box">{error}</div>}

            <button className="primary-button" disabled={loginLoading}>
              {loginLoading ? "Signing in..." : "Sign in to ClientSphere"}
            </button>
          </form>

          <p className="login-foot">
            Secure organization-scoped CRM access
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark small">C</div>
          <span>ClientSphere</span>
        </div>

        <p className="nav-heading">WORKSPACE</p>
        <nav>
          <a className="nav-item active" href="#">
            <span>{"\u25CF"}</span> Overview
          </a>
          <a className="nav-item" href="#opportunities">
            <span>{"\u25CF"}</span> Opportunities
          </a>
          <a className="nav-item" href="#leads">
            <span>{"\u25CF"}</span> Leads
          </a>
          <a className="nav-item" href="#contacts">
            <span>{"\u25CF"}</span> Contacts
          </a>
          <a className="nav-item" href="#companies">
            <span>{"\u25CF"}</span> Companies
          </a>
          <a className="nav-item" href="#tasks">
            <span>{"\u25CF"}</span> Tasks
          </a>
          <a className="nav-item" href="#activities">
            <span>{"\u25CF"}</span> Activities
          </a>
          <a className="nav-item" href="/webhooks"><span>↗</span> Webhooks</a>
        </nav>

        <div className="sidebar-bottom">
          <div className="profile-avatar">
            {(user?.name || form.email || "U").charAt(0).toUpperCase()}
          </div>
          <div className="profile-info">
            <strong>{user?.name || "CRM User"}</strong>
            <span>{user?.role || "Authenticated user"}</span>
          </div>
          <button className="logout-button" onClick={logout} title="Logout">
            â†ª
          </button>
        </div>
      </aside>

      <section className="main-content">
        <header className="topbar">
          <div>
            <p className="eyebrow">WORKSPACE / OVERVIEW</p>
            <h1>Sales Dashboard</h1>
          </div>
          <div className="topbar-right">
            <span className="live-indicator">{"\u25CF"} Live data</span>
            <button
              className="secondary-button"
              onClick={() => void loadDashboard(token)}
              disabled={loading}
            >
              {loading ? "Refreshing..." : "â†» Refresh"}
            </button>
          </div>
        </header>

        <div className="welcome-row">
          <div>
            <h2>Good to see you again.</h2>
            <p className="muted">
              Here's what's happening across your CRM workspace.
            </p>
          </div>
          <span className="date-label">
            {new Date().toLocaleDateString("en-IN", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </span>
        </div>

        {error && <div className="error-box">{error}</div>}

        {!data && loading && (
          <div className="panel loading-panel">Loading your CRM data...</div>
        )}

        {data && (
          <>
            <section className="stats-grid">
              {cards.map((card) => (
                <article className="stat-card" key={card.label}>
                  <div className="stat-top">
                    <span>{card.label}</span>
                    <span className="stat-icon">{card.icon}</span>
                  </div>
                  <strong>{card.value.toLocaleString("en-IN")}</strong>
                </article>
              ))}
            </section>

            <section className="content-grid">
              <article className="panel pipeline-panel" id="opportunities">
                <div className="panel-heading">
                  <div>
                    <h3>Sales Pipeline</h3>
                    <p className="muted">Current opportunity overview</p>
                  </div>
                  <span className="badge">
                    {data.summary.pipelines} pipelines
                  </span>
                </div>

                <div className="pipeline-value">
                  {formatCurrency(
                    data.summary.totalPipelineValue,
                    data.summary.currency
                  )}
                </div>
                <p className="muted">Total recorded opportunity value</p>

                <div className="breakdown-list">
                  {Object.entries(data.breakdown.opportunitiesByStatus).map(
                    ([status, count]) => (
                      <div className="breakdown-row" key={status}>
                        <span>{status.replaceAll("_", " ")}</span>
                        <strong>{count}</strong>
                      </div>
                    )
                  )}
                </div>
              </article>

              <article className="panel" id="tasks">
                <div className="panel-heading">
                  <div>
                    <h3>Task Overview</h3>
                    <p className="muted">Task status distribution</p>
                  </div>
                </div>

                <div className="task-highlight">
                  <div>
                    <strong>{data.summary.completedTasks}</strong>
                    <span>Completed</span>
                  </div>
                  <div>
                    <strong>{data.summary.overdueTasks}</strong>
                    <span>Overdue</span>
                  </div>
                </div>

                <div className="breakdown-list">
                  {Object.entries(data.breakdown.tasksByStatus).map(
                    ([status, count]) => (
                      <div className="breakdown-row" key={status}>
                        <span>{status.replaceAll("_", " ")}</span>
                        <strong>{count}</strong>
                      </div>
                    )
                  )}
                </div>
              </article>
            </section>

            <section className="content-grid">
              <article className="panel wide-panel" id="opportunities-list">
                <div className="panel-heading">
                  <div>
                    <h3>Recent Opportunities</h3>
                    <p className="muted">Latest sales records</p>
                  </div>
                  <span className="badge">
                    {data.summary.opportunities} total
                  </span>
                </div>

                {data.recentOpportunities.length === 0 ? (
                  <p className="empty-state">No opportunities found.</p>
                ) : (
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Opportunity</th>
                          <th>Pipeline stage</th>
                          <th>Owner</th>
                          <th>Amount</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recentOpportunities.map((opportunity) => (
                          <tr key={opportunity.id}>
                            <td>
                              <strong>{opportunity.name}</strong>
                            </td>
                            <td>
                              {opportunity.stage?.name || "Unassigned"}
                            </td>
                            <td>{opportunity.owner?.name || "Unassigned"}</td>
                            <td>
                              {formatCurrency(
                                opportunity.amount,
                                opportunity.currency
                              )}
                            </td>
                            <td>
                              <span className="status-pill">
                                {opportunity.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </article>

              <article className="panel" id="activities">
                <div className="panel-heading">
                  <div>
                    <h3>Recent Activities</h3>
                    <p className="muted">
                      {data.recentActivities.pagination.total} recorded
                    </p>
                  </div>
                </div>

                {data.recentActivities.items.length === 0 ? (
                  <p className="empty-state">No recent activities.</p>
                ) : (
                  <div className="activity-list">
                    {data.recentActivities.items.map((activity) => (
                      <div className="activity-item" key={activity.id}>
                        <div className="activity-dot" />
                        <div>
                          <strong>{activity.subject}</strong>
                          <p>{activity.type} Â· {activity.user?.name || "System"}</p>
                          <span>{formatDate(activity.occurredAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </section>

            <footer className="footer">
              ClientSphere CRM Â· Organization-scoped workspace Â·{" "}
              {formatDate(data.generatedAt)}
            </footer>
          </>
        )}
      </section>
    </main>
  );
}
