"use server";

import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { approveDeviceRequest, denyDeviceRequest, normalizeUserCode } from "@/lib/oauth/device";
import { OAuthError } from "@/lib/oauth/errors";

/** /device consent submission. Server actions reject cross-origin posts (CSRF). */
export async function submitDeviceConsent(formData: FormData) {
  const raw = String(formData.get("user_code") || "");
  const userCode = normalizeUserCode(raw);
  const back = userCode ? `/device?user_code=${userCode}` : "/device";

  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?callbackUrl=${encodeURIComponent(back)}`);
  }
  if (!userCode) redirect("/device?error=invalid");

  if (formData.get("decision") !== "approve") {
    await denyDeviceRequest(session.user.id, userCode);
    redirect("/device?done=denied");
  }

  try {
    await approveDeviceRequest({
      userId: session.user.id,
      userCode,
      choices: {
        scopes: formData.getAll("scope").map(String),
        allProjects: formData.get("project_mode") === "all",
        projectIds: formData.getAll("project_id").map(String),
        createPersonalProject: formData.get("create_personal_project") === "on",
        label: String(formData.get("label") || ""),
      },
    });
  } catch (err) {
    const message = err instanceof OAuthError ? err.description : "Something went wrong. Please try again.";
    redirect(`${back}&consent_error=${encodeURIComponent(message)}`);
  }
  redirect("/device?done=approved");
}
