"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getPublicBaseUrlFromHeaders } from "@/lib/oauth/config";
import { OAuthError } from "@/lib/oauth/errors";
import {
  approveAuthorization,
  buildDeniedRedirect,
  validateAuthorizeRequest,
} from "@/lib/oauth/service";

/**
 * Consent form submission. Next.js server actions reject cross-origin posts
 * (Origin must match Host), which is our CSRF protection; on top of that the
 * full authorization request is re-validated here rather than trusted from the form.
 */
export async function submitConsent(formData: FormData) {
  const authorizeQuery = String(formData.get("authorize_query") || "");
  const params = new URLSearchParams(authorizeQuery);
  params.delete("consent_error");
  const consentPath = `/oauth/authorize?${params.toString()}`;

  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(consentPath)}`);
  }

  const baseUrl = getPublicBaseUrlFromHeaders(await headers());
  const validation = await validateAuthorizeRequest(params, baseUrl);
  if (!validation.ok) {
    redirect(validation.redirectTo ?? consentPath);
  }

  if (formData.get("decision") !== "approve") {
    redirect(buildDeniedRedirect(validation.request, baseUrl));
  }

  let target: string;
  try {
    target = await approveAuthorization({
      userId: session.user.id,
      request: validation.request,
      baseUrl,
      scopes: formData.getAll("scope").map(String),
      allProjects: formData.get("project_mode") === "all",
      projectIds: formData.getAll("project_id").map(String),
      createPersonalProject: formData.get("create_personal_project") === "on",
      label: String(formData.get("label") || ""),
    });
  } catch (err) {
    const message = err instanceof OAuthError ? err.description : "Something went wrong. Please try again.";
    params.set("consent_error", message);
    redirect(`/oauth/authorize?${params.toString()}`);
  }
  redirect(target);
}
