"use client";

import React, { useState } from "react";
import { AlertTriangle, BadgeCheck, Globe, Pencil, Trash2, X } from "lucide-react";
import type { ConnectedAgent } from "@/lib/oauth/service";

interface Props {
  initialAgents: ConnectedAgent[];
  projects: Array<{ id: string; name: string; slug: string }>;
  scopeOptions: Array<{ id: string; description: string }>;
}

const EXPIRY_WARNING_MS = 14 * 24 * 60 * 60 * 1000;

function relative(iso: string | null): string {
  if (!iso) return "Never";
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function TrustBadge({ trust }: { trust: ConnectedAgent["clientTrust"] }) {
  if (trust === "verified")
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700">
        <BadgeCheck className="w-3 h-3" /> Verified
      </span>
    );
  if (trust === "domain")
    return (
      <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
        <Globe className="w-3 h-3" /> Domain-identified
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-[10px] text-amber-700">
      <AlertTriangle className="w-3 h-3" /> Unverified name
    </span>
  );
}

export function ConnectedAgentsManager({ initialAgents, projects, scopeOptions }: Props) {
  const [agents, setAgents] = useState(initialAgents);
  const [editing, setEditing] = useState<ConnectedAgent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch("/api/v1/agent-grants");
    const json = await res.json();
    if (json.ok) setAgents(json.agents);
  }

  async function revoke(agent: ConnectedAgent) {
    if (!window.confirm(`Revoke "${agent.label}"? It will stop working immediately.`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/v1/agent-grants/${agent.id}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) setError(json.error || "Could not revoke the agent.");
    await refresh();
    setBusy(false);
  }

  async function saveEdit(form: HTMLFormElement) {
    if (!editing) return;
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/v1/agent-grants/${editing.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: String(data.get("label") || ""),
        scopes: data.getAll("scope").map(String),
        allProjects: data.get("project_mode") === "all",
        projectIds: data.getAll("project_id").map(String),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(json.error || "Could not save changes.");
    } else {
      setEditing(null);
      await refresh();
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

      {agents.length === 0 ? (
        <div className="p-8 rounded-2xl bg-white border border-dashed border-slate-300 text-center space-y-1">
          <p className="text-sm font-semibold text-slate-800">No agents connected yet</p>
          <p className="text-xs text-slate-500">
            Agents you approve from Claude Code, Gemini CLI, Cursor, or the Keyzor CLI will appear here.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-left">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Agent</th>
                <th className="px-4 py-2.5 font-semibold">Projects</th>
                <th className="px-4 py-2.5 font-semibold">Permissions</th>
                <th className="px-4 py-2.5 font-semibold">Last used</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {agents.map((a) => {
                const expiresSoon = new Date(a.expiresAt).getTime() - Date.now() < EXPIRY_WARNING_MS;
                return (
                  <tr key={a.id} className="align-top">
                    <td className="px-4 py-3 space-y-0.5">
                      <div className="font-semibold text-slate-900">{a.label}</div>
                      <div className="text-[11px] text-slate-500">{a.clientName}</div>
                      <TrustBadge trust={a.clientTrust} />
                      {!a.active && <div className="text-[11px] text-red-700 font-medium">Expired: reconnect from the agent</div>}
                      {a.active && expiresSoon && (
                        <div className="text-[11px] text-amber-700 font-medium">
                          Expires {new Date(a.expiresAt).toLocaleDateString()}. Reconnect from the agent.
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {a.allProjects ? (
                        <span className="font-medium">All projects</span>
                      ) : a.projects.length === 0 ? (
                        <span className="text-slate-400">None</span>
                      ) : (
                        a.projects.map((p) => p.name).join(", ")
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 font-mono text-[10px] leading-relaxed">{a.scopes.join(" ")}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <div suppressHydrationWarning>{relative(a.lastUsedAt)}</div>
                      {a.lastUsedLocation && <div className="text-[11px] text-slate-400">from {a.lastUsedLocation}</div>}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        onClick={() => setEditing(a)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-medium disabled:opacity-50"
                      >
                        <Pencil className="w-3 h-3" /> Manage
                      </button>
                      <button
                        onClick={() => revoke(a)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-red-700 font-medium disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" /> Revoke
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveEdit(e.currentTarget);
            }}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Manage {editing.label}</h2>
              <button type="button" onClick={() => setEditing(null)} className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <EditFields agent={editing} projects={projects} scopeOptions={scopeOptions} />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-700">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold text-white disabled:opacity-50">
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function EditFields({
  agent,
  projects,
  scopeOptions,
}: {
  agent: ConnectedAgent;
  projects: Props["projects"];
  scopeOptions: Props["scopeOptions"];
}) {
  const [mode, setMode] = useState<"selected" | "all">(agent.allProjects ? "all" : "selected");
  const selected = new Set(agent.projects.map((p) => p.id));
  return (
    <>
      <label className="block space-y-1.5">
        <span className="text-xs font-semibold text-slate-800">Name in your activity log</span>
        <input
          name="label"
          defaultValue={agent.label}
          maxLength={100}
          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </label>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-slate-800 mb-1">Permissions</legend>
        {scopeOptions.map((s) => (
          <label key={s.id} className="flex items-start gap-2 text-xs text-slate-700">
            <input type="checkbox" name="scope" value={s.id} defaultChecked={agent.scopes.includes(s.id)} className="mt-0.5 accent-indigo-600" />
            <span>{s.description}</span>
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-slate-800 mb-1">Projects</legend>
        <div className="flex gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="project_mode" value="selected" checked={mode === "selected"} onChange={() => setMode("selected")} className="accent-indigo-600" />
            Selected projects
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" name="project_mode" value="all" checked={mode === "all"} onChange={() => setMode("all")} className="accent-indigo-600" />
            All current and future projects
          </label>
        </div>
        {mode === "selected" && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 max-h-48 overflow-y-auto space-y-1.5">
            {projects.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" name="project_id" value={p.id} defaultChecked={selected.has(p.id)} className="accent-indigo-600" />
                <span className="font-medium text-slate-900">{p.name}</span>
                <span className="font-mono text-slate-400">{p.slug}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </>
  );
}
