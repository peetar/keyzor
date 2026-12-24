import React from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { buildAgentSetupSnippets } from "@/lib/mcp/setup";
import { getPublicBaseUrlFromHeaders } from "@/lib/oauth/config";
import { StartGuide } from "./start-guide";

export const metadata: Metadata = {
  title: "Get started with KEYZOR",
  description: "Connect Claude, Antigravity, or another AI app to a shared to-do list in three steps.",
};

/** Public: the link to send someone new. Connecting an app is also how they get an account. */
export default async function StartPage() {
  const apps = buildAgentSetupSnippets(getPublicBaseUrlFromHeaders(await headers()));
  // Most newcomers use a chat app, not a terminal.
  const order = ["claude_app", "claude", "antigravity"];
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const sorted = [...apps].sort((a, b) => rank(a.id) - rank(b.id));

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 px-4 py-8 sm:py-14">
      <div className="max-w-xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold text-lg">
            K
          </div>
          <h1 className="text-2xl font-bold tracking-tight">One to-do list for all your AI apps</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Tell any of them to remind you of something, then ask any other what to work on today. Setup takes a few
            minutes and there&rsquo;s nothing to install in most apps.
          </p>
        </header>
        <StartGuide apps={sorted} />
        <footer className="border-t border-slate-200 pt-4 text-xs text-slate-600">
          Already connected?{" "}
          <Link href="/" className="font-semibold text-indigo-600 hover:text-indigo-800">
            Open Keyzor
          </Link>
        </footer>
      </div>
    </main>
  );
}
