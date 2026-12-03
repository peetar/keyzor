"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AlertTriangle, Bot, Check, ChevronDown, ChevronRight, Copy, KeyRound, Plus, Trash2, X } from "lucide-react";
import { buildAgentSetupSnippets, type AgentClientId } from "@/lib/mcp/setup";
import type { ProjectAgentsData } from "@/lib/oauth/project-agents";

interface Props {
  /** Project being viewed; null on the home screen with no projects. */
  project: { id: string; name: string } | null;
  /** Opens the legacy API-key modal (kept until Phase 4 retires keys). */
  onOpenLegacyKeys: () => void;
}

const SCOPE_SHORT: Record<string, string> = {
  "projects:read": "Read",
  "features:read": "Read",
  "features:write": "Write",
  "docs:read": "Docs",
  "docs:write": "Docs",
  "projects:create": "Create projects",
};

/**
 * Modals render into document.body: the dashboard header uses backdrop-blur,
 * which would otherwise trap position:fixed overlays inside the header.
 */
function BodyPortal({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? createPortal(children, document.body) : null;
}

function scopeSummary(scopes: string[]): string {
  return Array.from(new Set(scopes.map((s) => SCOPE_SHORT[s] || s))).join(" · ");
}

function relative(iso: string | null): string {
  if (!iso) return "never used";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function AgentsButton({ project, onOpenLegacyKeys }: Props) {
  const [data, setData] = useState<ProjectAgentsData | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [nudgeHandled, setNudgeHandled] = useState(false);

  const load = useCallback(async () => {
    if (!project) {
      setData(null);
      return;
    }
    try {
      const res = await fetch(`/api/v1/projects/${encodeURIComponent(project.id)}/agents`, { cache: "no-store" });
      const json = await res.json();
      if (json.ok) setData(json as ProjectAgentsData);
    } catch {
      // Leave the neutral button in place; nothing else depends on this.
    }
  }, [project]);

  useEffect(() => {
    load();
  }, [load]);

  // One-time pop-up: once per user ever, only while viewing a project with no agents.
  useEffect(() => {
    if (data?.showNudge && !nudgeHandled) setNudgeOpen(true);
  }, [data?.showNudge, nudgeHandled]);

  const dismissNudge = useCallback(async (openPanel: boolean) => {
    setNudgeOpen(false);
    setNudgeHandled(true);
    if (openPanel) setPanelOpen(true);
    try {
      await fetch("/api/v1/user/agent-nudge-seen", { method: "POST" });
    } catch {
      // Best effort; worst case the pop-up shows once more.
    }
  }, []);

  const count = data?.summary.count ?? null;
  const zero = count === 0;
  const attention = !!data && count! > 0 && (data.summary.staleCount === count || data.summary.expiringCount > 0);
  const label = count === null ? "Agents" : `${count} ${count === 1 ? "agent" : "agents"} configured`;
  const tooltip = !data
    ? "Connect an AI agent to this project"
    : data.summary.expiringCount > 0
    ? "An agent connection expires soon. Reconnect it."
    : attention
    ? "No agent activity in 30 days"
    : undefined;

  return (
    <>
      <button
        onClick={() => setPanelOpen(true)}
        title={tooltip}
        className={
          zero
            ? "relative inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-300 text-red-700 text-xs font-semibold transition shadow-2xs"
            : "relative inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 hover:text-slate-900 text-xs font-semibold transition shadow-2xs"
        }
      >
        {zero ? <AlertTriangle className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5 text-slate-500" />}
        <span>{label}</span>
        {attention && (
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 border-2 border-white" aria-hidden />
        )}
      </button>

      {nudgeOpen && project && (
        <BodyPortal>
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <button onClick={() => dismissNudge(false)} aria-label="Close" className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:bg-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">Let your coding agent keep this flowchart current</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Connect Claude Code, Gemini, Cursor, or the Keyzor CLI so your agent can update{" "}
                <strong className="text-slate-900">{project.name}</strong>&rsquo;s flowchart as you work. No API keys to copy.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => dismissNudge(false)} className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-xs font-semibold text-slate-700">
                Not now
              </button>
              <button onClick={() => dismissNudge(true)} className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold text-white">
                Connect an agent
              </button>
            </div>
          </div>
        </div>
        </BodyPortal>
      )}

      {panelOpen && (
        <BodyPortal>
        <AgentsPanel
          project={project}
          data={data}
          onClose={() => setPanelOpen(false)}
          onChanged={load}
          onOpenLegacyKeys={() => {
            setPanelOpen(false);
            onOpenLegacyKeys();
          }}
        />
        </BodyPortal>
      )}
    </>
  );
}

function AgentsPanel({
  project,
  data,
  onClose,
  onChanged,
  onOpenLegacyKeys,
}: {
  project: Props["project"];
  data: ProjectAgentsData | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenLegacyKeys: () => void;
}) {
  const [showOthers, setShowOthers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [client, setClient] = useState<AgentClientId>("claude");
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");

  useEffect(() => setOrigin(window.location.origin), []);

  // Pre-select this project on the consent screen if the user connects an agent now.
  useEffect(() => {
    if (!project) return;
    fetch("/api/v1/user/pending-connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id }),
    }).catch(() => {});
  }, [project]);

  const snippets = origin ? buildAgentSetupSnippets(origin) : [];
  const active = snippets.find((s) => s.id === client);
  const agents = data?.agents ?? [];

  async function act(fn: () => Promise<Response>, failMsg: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || failMsg);
      }
      await onChanged();
    } catch {
      setError(failMsg);
    }
    setBusy(false);
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h3 className="text-lg font-bold text-slate-900">{project ? `Agents on ${project.name}` : "Connect an agent"}</h3>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg bg-slate-100 text-slate-500 hover:text-slate-800 hover:bg-slate-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>}

        {project && agents.length > 0 && (
          <ul className="space-y-2">
            {agents.map((a) => (
              <li key={a.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${a.stale ? "bg-amber-500" : "bg-emerald-500"}`} aria-hidden />
                    <span className="text-sm font-semibold text-slate-900 truncate">{a.label}</span>
                  </div>
                  <span className="text-[11px] text-slate-500 whitespace-nowrap">{scopeSummary(a.scopes)}</span>
                </div>
                <p className="text-[11px] text-slate-600 pl-4" suppressHydrationWarning>
                  Last used {relative(a.lastUsedAt)}
                  {a.lastUsedLocation ? ` from ${a.lastUsedLocation}` : ""}
                  {a.lastAction ? ` — ${a.lastAction.action}` : ""}
                </p>
                {a.expiresSoon && (
                  <p className="text-[11px] text-amber-700 font-medium pl-4">
                    Expires {new Date(a.expiresAt).toLocaleDateString()}. Reconnect from the agent.
                  </p>
                )}
                <div className="flex justify-end gap-1.5 pt-1">
                  <Link href="/account/agents" className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-[11px] font-medium text-slate-700">
                    Manage
                  </Link>
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Revoke "${a.label}"? It stops working immediately on every project.`)) return;
                      act(() => fetch(`/api/v1/agent-grants/${a.id}`, { method: "DELETE" }), "Could not revoke the agent.");
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-[11px] font-medium text-red-700 disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" /> Revoke
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {project && data && data.otherAgents.length > 0 && (
          <div className="space-y-2">
            <button onClick={() => setShowOthers((v) => !v)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700">
              {showOthers ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              Your other agents (not on this project): {data.otherAgents.length}
            </button>
            {showOthers && (
              <ul className="space-y-1.5 pl-5">
                {data.otherAgents.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 text-xs text-slate-700">
                    <span className="truncate">{a.label}</span>
                    <button
                      disabled={busy}
                      onClick={() =>
                        act(
                          () =>
                            fetch(`/api/v1/projects/${encodeURIComponent(project.id)}/agents`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ grantId: a.id }),
                            }),
                          "Could not add the project."
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-[11px] font-medium text-slate-700 whitespace-nowrap disabled:opacity-50"
                    >
                      <Plus className="w-3 h-3" /> Add to this project
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {data && data.legacyKeyCount > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-3">
            <span>
              <KeyRound className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
              Legacy API keys: <strong>{data.legacyKeyCount}</strong>. These will be retired. Connect an agent below to replace them.
            </span>
            <button onClick={onOpenLegacyKeys} className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-semibold whitespace-nowrap">
              View keys
            </button>
          </div>
        )}

        <div className="space-y-3 pt-1">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <span className="h-px flex-1 bg-slate-200" />
            Connect a new agent
            <span className="h-px flex-1 bg-slate-200" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {snippets.map((s) => (
              <button
                key={s.id}
                onClick={() => setClient(s.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                  client === s.id ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          {active && (
            <div className="space-y-2">
              <div className="relative">
                <pre className="text-xs font-mono text-slate-900 whitespace-pre-wrap break-all bg-slate-50 p-3 pr-20 rounded-lg border border-slate-200">
                  {active.snippet}
                </pre>
                <button
                  onClick={() => copy(active.snippet)}
                  className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white border border-slate-300 text-[11px] font-medium text-slate-700"
                >
                  {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="text-[11px] text-slate-600">{active.hint}</p>
              <p className="text-[11px] text-slate-500">
                When your browser opens, pick {project ? <strong>{project.name}</strong> : "your projects"} on the approval screen. Nothing here is secret.
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <Link href="/account/agents" className="text-xs font-semibold text-indigo-600 hover:text-indigo-800">
            Manage all agents in Account → Connected agents
          </Link>
          <button onClick={onClose} className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
