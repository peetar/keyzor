import React from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AlertCircle, CheckCircle2, ShieldAlert, Terminal } from "lucide-react";
import { auth } from "@/auth";
import { ConsentForm } from "@/app/oauth/authorize/consent-form";
import { describeClientTrust } from "@/lib/oauth/clients";
import { ALL_AGENT_SCOPES, DEFAULT_AGENT_SCOPES, SCOPE_DESCRIPTIONS } from "@/lib/oauth/config";
import { defaultDeviceLabel, formatUserCode, lookupDeviceRequest, normalizeUserCode } from "@/lib/oauth/device";
import { RATE_LIMITS, getClientIp, hitRateLimit } from "@/lib/oauth/rate-limit";
import { getConsentDefaults } from "@/lib/oauth/service";
import { submitDeviceConsent } from "./actions";

export const dynamic = "force-dynamic";

export const metadata = { title: "Connect a device · KEYZOR" };

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
      <div className="max-w-lg w-full bg-white border border-slate-200/90 rounded-2xl p-8 shadow-xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 font-bold text-lg">
            K
          </div>
          <h1 className="text-lg font-bold text-slate-900">Connect a device to your KEYZOR account</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

function PhishingWarning() {
  return (
    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex gap-2">
      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
      <p>
        <strong>Only enter a code you just got in your own terminal.</strong> KEYZOR will never ask you to enter a code
        sent by someone else, by email, or in a chat. Anyone whose code you approve can act as you.
      </p>
    </div>
  );
}

function CodeEntry({ error, initial }: { error?: string | null; initial?: string }) {
  return (
    <>
      <PhishingWarning />
      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-1.5">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}
      <form method="get" action="/device" className="space-y-3">
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-slate-800">Code shown in your terminal</span>
          <input
            type="text"
            name="user_code"
            defaultValue={initial}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX"
            maxLength={12}
            className="w-full bg-white border border-slate-300 rounded-lg px-3 py-3 text-xl tracking-[0.3em] font-mono text-center uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </label>
        <button
          type="submit"
          className="w-full px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-xs font-semibold text-white"
        >
          Continue
        </button>
      </form>
      <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
        <Terminal className="w-3.5 h-3.5" /> Get a code by running <code className="font-mono">npx @keyzor/cli login</code>.
      </p>
    </>
  );
}

const LOOKUP_ERRORS = {
  invalid: "That code isn't valid. Check it against your terminal and try again.",
  expired: "That code has expired. Run the login command again to get a new one.",
  used: "That code was already used. Run the login command again if you need a new connection.",
} as const;

function minutesAgo(date: Date): string {
  const mins = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  return mins === 0 ? "just now" : mins === 1 ? "1 minute ago" : `${mins} minutes ago`;
}

export default async function DevicePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await props.searchParams;
  const get = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : null);
  const rawCode = get("user_code");
  const done = get("done");

  const session = await auth();
  if (!session?.user?.id) {
    const back = rawCode ? `/device?user_code=${encodeURIComponent(rawCode)}` : "/device";
    redirect(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }

  if (done === "approved") {
    return (
      <Shell>
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex gap-2">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <div>
            <div className="font-semibold">Device connected</div>
            <p className="text-xs mt-1">Go back to your terminal; it will finish signing in within a few seconds. You can manage or revoke this connection from the Agents button on any project.</p>
          </div>
        </div>
      </Shell>
    );
  }
  if (done === "denied") {
    return (
      <Shell>
        <p className="text-sm text-slate-700">Connection cancelled. Nothing was connected to your account.</p>
      </Shell>
    );
  }

  if (!rawCode) {
    return (
      <Shell>
        <CodeEntry error={get("error") === "invalid" ? LOOKUP_ERRORS.invalid : null} />
      </Shell>
    );
  }

  // Code lookups are rate-limited per user and per IP so pending codes can't be brute-forced.
  const h = await headers();
  const [byUser, byIp] = await Promise.all([
    hitRateLimit(RATE_LIMITS.deviceEntryUser, session.user.id),
    hitRateLimit(RATE_LIMITS.deviceEntryIp, getClientIp(h)),
  ]);
  if (!byUser.ok || !byIp.ok) {
    return (
      <Shell>
        <CodeEntry error={`Too many attempts. Wait ${Math.max(byUser.retryAfterS, byIp.retryAfterS)} seconds and try again.`} />
      </Shell>
    );
  }

  const lookup = await lookupDeviceRequest(rawCode);
  if (!lookup.ok) {
    return (
      <Shell>
        <CodeEntry error={LOOKUP_ERRORS[lookup.reason]} initial={rawCode} />
      </Shell>
    );
  }

  const { pending, client, userCode } = lookup;
  const defaults = await getConsentDefaults(session.user.id, client.id, { reconnect: false });
  const checked = new Set<string>(DEFAULT_AGENT_SCOPES);

  return (
    <Shell>
      <PhishingWarning />
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center space-y-1">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Confirm this matches your terminal</div>
        <div className="text-2xl font-mono font-bold tracking-[0.25em] text-slate-900">{formatUserCode(userCode)}</div>
        <div className="text-[11px] text-slate-500">
          Requested {minutesAgo(pending.createdAt)}
          {pending.deviceName && <> by <span className="font-medium text-slate-700">{pending.deviceName}</span></>}
          {pending.requestLocation && <> from {pending.requestLocation}</>}
        </div>
      </div>
      <ConsentForm
        action={submitDeviceConsent}
        hidden={{ user_code: normalizeUserCode(userCode) ?? "" }}
        clientName={client.clientName}
        trust={describeClientTrust(client)}
        destination="Runs in a terminal on the device that requested this code. It stores its credentials on that device."
        userName={session.user.name || session.user.email || "you"}
        scopes={ALL_AGENT_SCOPES.map((id) => ({ id, description: SCOPE_DESCRIPTIONS[id], checked: checked.has(id) }))}
        projects={defaults.projects}
        selectedProjectIds={defaults.selectedProjectIds}
        allProjects={false}
        personalProject={defaults.personalProject}
        defaultLabel={defaultDeviceLabel(client, pending.deviceName)}
        isReconnect={false}
        error={get("consent_error")}
      />
    </Shell>
  );
}
