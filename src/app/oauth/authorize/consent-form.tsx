"use client";

import React, { useState } from "react";
import { AlertTriangle, BadgeCheck, Globe, ShieldCheck } from "lucide-react";

export interface ConsentFormProps {
  /** Server action that receives the form. */
  action: (formData: FormData) => void | Promise<void>;
  /** Hidden fields that identify the request (authorize query or device code). */
  hidden: Record<string, string>;
  clientName: string;
  trust: { tier: "unverified" | "domain" | "verified"; label: string };
  /** Line under the client name, e.g. where the code is sent. */
  destination: React.ReactNode;
  userName: string;
  scopes: Array<{ id: string; description: string; checked: boolean }>;
  projects: Array<{ id: string; name: string; ref: string }>;
  selectedProjectIds: string[];
  allProjects: boolean;
  /** Offers to create the user's first KPP; null when they already have one. */
  personalProject: { checked: boolean } | null;
  defaultLabel: string;
  isReconnect: boolean;
  error: string | null;
}

export function ConsentForm(props: ConsentFormProps) {
  const [mode, setMode] = useState<"selected" | "all">(props.allProjects ? "all" : "selected");
  const [submitting, setSubmitting] = useState(false);

  return (
    <form action={props.action} onSubmit={() => setSubmitting(true)} className="space-y-6">
      {Object.entries(props.hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <div className="space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-base font-bold text-slate-900">&ldquo;{props.clientName}&rdquo;</span>
          {props.trust.tier === "verified" && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold">
              <BadgeCheck className="w-3 h-3" /> Verified
            </span>
          )}
          {props.trust.tier === "domain" && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium">
              <Globe className="w-3 h-3" /> {props.trust.label}
            </span>
          )}
          {props.trust.tier === "unverified" && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium">
              <AlertTriangle className="w-3 h-3" /> {props.trust.label}
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500">
          {props.destination}
          {props.isReconnect && " You've connected this agent before; your previous settings are filled in."}
        </p>
      </div>

      {props.error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{props.error}</div>
      )}

      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-slate-800 mb-2">
          It will be able to act as {props.userName} to:
        </legend>
        {props.scopes.map((s) => (
          <label key={s.id} className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input type="checkbox" name="scope" value={s.id} defaultChecked={s.checked} className="mt-0.5 accent-indigo-600" />
            <span>
              {s.description} <code className="text-[10px] text-slate-400 font-mono">{s.id}</code>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset className="space-y-2.5">
        <legend className="text-xs font-semibold text-slate-800 mb-2">On these projects:</legend>
        {props.personalProject && (
          <label className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              name="create_personal_project"
              defaultChecked={props.personalProject.checked}
              className="mt-0.5 accent-indigo-600"
            />
            <span>
              <span className="font-semibold text-slate-900">Create a personal project for me</span>
              <span className="block text-slate-600 mt-0.5">
                A private list called &ldquo;Personal&rdquo; for to-dos, reminders, and goals. This agent can use it right away.
              </span>
            </span>
          </label>
        )}
        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              name="project_mode"
              value="selected"
              checked={mode === "selected"}
              onChange={() => setMode("selected")}
              className="accent-indigo-600"
            />
            Selected projects
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              name="project_mode"
              value="all"
              checked={mode === "all"}
              onChange={() => setMode("all")}
              className="accent-indigo-600"
            />
            All current and future projects
          </label>
        </div>
        {mode === "selected" && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 max-h-48 overflow-y-auto space-y-1.5">
            {props.projects.length === 0 && (
              <p className="text-xs text-slate-500">You don&rsquo;t have any other projects yet.</p>
            )}
            {props.projects.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  name="project_id"
                  value={p.id}
                  defaultChecked={props.selectedProjectIds.includes(p.id)}
                  className="accent-indigo-600"
                />
                <span className="font-medium text-slate-900">{p.name}</span>
                <span className="font-mono text-slate-400">{p.ref}</span>
              </label>
            ))}
          </div>
        )}
        {mode === "all" && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
            Includes projects you create or join later.
          </p>
        )}
      </fieldset>

      <label className="block space-y-1.5">
        <span className="text-xs font-semibold text-slate-800">Name in your activity log</span>
        <input
          type="text"
          name="label"
          defaultValue={props.defaultLabel}
          maxLength={100}
          placeholder="e.g. Claude Code (work laptop)"
          className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </label>

      <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
        <button
          type="submit"
          name="decision"
          value="deny"
          formNoValidate
          disabled={submitting}
          className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-700 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          name="decision"
          value="approve"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold text-white shadow-xs disabled:opacity-50"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          Connect agent
        </button>
      </div>
    </form>
  );
}
