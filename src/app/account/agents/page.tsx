import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Bot } from "lucide-react";
import { auth } from "@/auth";
import { listProjects } from "@/lib/services/lifecycle-service";
import { listConnectedAgents } from "@/lib/oauth/service";
import { SCOPE_DESCRIPTIONS, ALL_AGENT_SCOPES } from "@/lib/oauth/config";
import { ConnectedAgentsManager } from "./connected-agents-manager";

export const dynamic = "force-dynamic";

export const metadata = { title: "Connected agents · KEYZOR" };

export default async function ConnectedAgentsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent("/account/agents")}`);
  }

  const [agents, projects] = await Promise.all([
    listConnectedAgents(session.user.id),
    listProjects(session.user.id),
  ]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="max-w-4xl mx-auto px-6 py-10 space-y-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to dashboard
        </Link>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Connected agents</h1>
            <p className="text-xs text-slate-500">
              Agents you&rsquo;ve approved to act as you. Revoking one stops it immediately.
            </p>
          </div>
        </div>

        <ConnectedAgentsManager
          initialAgents={agents}
          projects={projects.map((p) => ({ id: p.id, name: p.name, slug: p.slug }))}
          scopeOptions={ALL_AGENT_SCOPES.map((id) => ({ id, description: SCOPE_DESCRIPTIONS[id] }))}
        />
      </div>
    </div>
  );
}
