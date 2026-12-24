import React from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { auth } from "@/auth";
import { isLoopbackRedirectUri } from "@/lib/oauth/redirect-uris";
import { describeClientTrust } from "@/lib/oauth/clients";
import { getPublicBaseUrlFromHeaders, SCOPE_DESCRIPTIONS, ALL_AGENT_SCOPES } from "@/lib/oauth/config";
import { getConsentDefaults, validateAuthorizeRequest } from "@/lib/oauth/service";
import { submitConsent } from "./actions";
import { ConsentForm } from "./consent-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Connect an agent · KEYZOR" };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-white border border-slate-200/90 rounded-2xl p-8 shadow-xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold text-lg">
            K
          </div>
          <h1 className="text-lg font-bold text-slate-900">Connect an agent to your KEYZOR account</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

export default async function AuthorizePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await props.searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") params.set(k, v);
  }
  const consentError = params.get("consent_error");
  params.delete("consent_error");

  const baseUrl = getPublicBaseUrlFromHeaders(await headers());
  const validation = await validateAuthorizeRequest(params, baseUrl);

  if (!validation.ok) {
    if (validation.redirectTo) redirect(validation.redirectTo);
    return (
      <Shell>
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="w-4 h-4" /> This connection request can&rsquo;t be used
          </div>
          <p>{validation.description}</p>
          <p className="text-red-700">Go back to your agent and start the connection again.</p>
        </div>
      </Shell>
    );
  }

  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/oauth/authorize?${params.toString()}`)}`);
  }

  const { request } = validation;
  const defaults = await getConsentDefaults(session.user.id, request.client.id);
  const checkedScopes = new Set<string>(defaults.scopes ?? request.scopes);
  const trust = describeClientTrust(request.client);

  return (
    <Shell>
      <ConsentForm
        action={submitConsent}
        hidden={{ authorize_query: params.toString() }}
        clientName={request.client.clientName}
        trust={trust}
        destination={
          <>
            Sends you back to <code className="font-mono text-slate-700">{new URL(request.redirectUri).host}</code>
            {isLoopbackRedirectUri(request.redirectUri) && " (your own computer)"}.
          </>
        }
        userName={session.user.name || session.user.email || "you"}
        scopes={ALL_AGENT_SCOPES.map((id) => ({
          id,
          description: SCOPE_DESCRIPTIONS[id],
          checked: checkedScopes.has(id),
        }))}
        projects={defaults.projects}
        selectedProjectIds={defaults.selectedProjectIds}
        allProjects={defaults.allProjects}
        personalProject={defaults.personalProject}
        defaultLabel={defaults.label ?? request.client.clientName}
        isReconnect={defaults.isReconnect}
        error={consentError}
      />
    </Shell>
  );
}
