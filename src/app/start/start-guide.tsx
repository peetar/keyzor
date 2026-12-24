"use client";

import React, { useState } from "react";
import { Check, Copy } from "lucide-react";
import type { AgentClientId, AgentSetupSnippet } from "@/lib/mcp/setup";

const TRY_THESE = [
  "Remind me to change the oil some time this month.",
  "I have an hour free. What should I work on?",
  "Put “fix the back gate” on my backlog.",
];

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="w-7 h-7 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-3 pt-0.5">
        <h2 className="text-base font-bold">{title}</h2>
        {children}
      </div>
    </li>
  );
}

export function StartGuide({ apps }: { apps: AgentSetupSnippet[] }) {
  const [selected, setSelected] = useState<AgentClientId>(apps[0].id);
  const [copied, setCopied] = useState(false);
  const app = apps.find((a) => a.id === selected) ?? apps[0];

  async function copy() {
    try {
      await navigator.clipboard.writeText(app.snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <ol className="space-y-8">
      <Step n={1} title="Add Keyzor to your app">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Your app">
          {apps.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={a.id === app.id}
              onClick={() => {
                setSelected(a.id);
                setCopied(false);
              }}
              className={`px-3 py-2 rounded-lg border text-xs font-semibold ${
                a.id === app.id ? "bg-indigo-600 border-indigo-600 text-white" : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <pre className="text-xs font-mono whitespace-pre-wrap break-all bg-white p-3 pr-24 rounded-lg border border-slate-200 min-h-[46px]">
            {app.snippet}
          </pre>
          <button
            type="button"
            onClick={copy}
            className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-white border border-slate-300 text-[11px] font-medium text-slate-700"
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <ol className="list-decimal pl-5 space-y-1.5 text-sm text-slate-700">
          {app.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        {app.note && <p className="text-xs text-slate-600 leading-relaxed break-words">{app.note}</p>}
      </Step>

      <Step n={2} title="Sign in and approve">
        <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-700">
          <li>Sign in with Google or GitHub. That creates your Keyzor account.</li>
          <li>
            Leave <strong>Create a personal project for me</strong> ticked, then click <strong>Connect agent</strong>.
          </li>
        </ul>
        <p className="text-xs text-slate-600">
          Your list is private. You choose what each app can see and can disconnect it any time.
        </p>
      </Step>

      <Step n={3} title="Try it">
        <p className="text-sm text-slate-700">Back in your app, say something like:</p>
        <ul className="space-y-2">
          {TRY_THESE.map((t) => (
            <li key={t} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm">
              {t}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-600">
          Repeat step 1 in your other apps. In step 2, tick your <strong>Personal</strong> project instead.
        </p>
      </Step>
    </ol>
  );
}
