import { NextResponse } from "next/server";
import {
  getProjectByIdOrSlug,
  updateProjectShareSettings,
  updateProjectDetails,
  deleteProject,
  getProjectPermission,
} from "@/lib/services/lifecycle-service";
import { respondInstructional } from "@/lib/api/instructional-envelope";
import { resolveCaller } from "@/lib/api/auth-helper";
import { authorizeProjectRequest, toAgentProjectView } from "@/lib/api/project-access";

function getBaseUrl(req: Request): string {
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  return `${proto}://${host}`;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ projectSlug: string }> }
) {
  const caller = await resolveCaller(req, { agentTokens: true });
  if (!caller) {
    return NextResponse.json(
      { ok: false, error: "Authentication required. Sign in, or connect your agent under Agents in KEYZOR (no API keys)." },
      { status: 401 }
    );
  }

  const { projectSlug } = await context.params;
  const access = await authorizeProjectRequest(caller, projectSlug, "projects:read");
  if (access.response) return access.response;
  const project = await getProjectByIdOrSlug(access.project.id, caller.userId);

  if (!project) {
    return NextResponse.json(
      { ok: false, error: `Project '${projectSlug}' not found or access denied.` },
      { status: 404 }
    );
  }

  const baseUrl = getBaseUrl(req);
  return respondInstructional(
    req,
    { project: caller.authType === "agent_token" ? toAgentProjectView({ ...project }) : project },
    {
      protocol: "KEYZOR-Instructional-API/1.0",
      headline: `Project '${project.name}' has ${project.features.length} feature(s).`,
      proactive_milestone_prompt_rule:
        "Ask the user if they want to update any feature's stage, owner, or expected completion date when a milestone is reached.",
      next_recommended_api_calls: [
        {
          when_to_call: "To create a new feature flowchart in this project",
          method: "POST",
          endpoint: `${baseUrl}/api/v1/projects/${project.id}/features`,
          example_body: {
            title: "Feature Title",
            summary: "Feature description",
            currentOwner: "Architect",
            targetDate: "2026-11-20",
            expectedDate: "2026-11-20",
          },
        },
      ],
    }
  );
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ projectSlug: string }> }
) {
  try {
    const caller = await resolveCaller(req);
    if (!caller) {
      return NextResponse.json(
        { ok: false, error: "Authentication required. Sign in, or connect your agent under Agents in KEYZOR (no API keys)." },
        { status: 401 }
      );
    }

    const { projectSlug } = await context.params;
    const body = await req.json();

    // Name, short name, and description (Owner only)
    if ([body.name, body.slug, body.description].some((v) => typeof v === "string")) {
      const text = (v: unknown) => (typeof v === "string" ? v : undefined);
      const updated = await updateProjectDetails(
        projectSlug,
        { name: text(body.name), slug: text(body.slug), description: text(body.description) },
        caller.userId
      );
      return NextResponse.json({ ok: true, data: { project: updated } });
    }

    // Share settings update (Owner only)
    const perm = await getProjectPermission(projectSlug, caller.userId);
    if (!perm.project) {
      return NextResponse.json(
        { ok: false, error: `Project '${projectSlug}' not found.` },
        { status: 404 }
      );
    }
    if (perm.role !== "owner") {
      return NextResponse.json(
        { ok: false, error: "Only the project owner can update project settings." },
        { status: 403 }
      );
    }

    // Use the authorized project's id: a slug alone can match another user's project.
    const updated = await updateProjectShareSettings(perm.project.id, {
      shareEnabled: body.shareEnabled,
      rotateToken: body.rotateToken,
    });

    if (!updated) {
      return NextResponse.json(
        { ok: false, error: `Project '${projectSlug}' not found.` },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, data: { project: updated } });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: (err as Error).message },
      { status: 403 }
    );
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ projectSlug: string }> }
) {
  try {
    const caller = await resolveCaller(req);
    if (!caller) {
      return NextResponse.json(
        { ok: false, error: "Authentication required. Sign in, or connect your agent under Agents in KEYZOR (no API keys)." },
        { status: 401 }
      );
    }

    const { projectSlug } = await context.params;
    const result = await deleteProject(projectSlug, caller.userId);
    return NextResponse.json({ ok: true, data: result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: (err as Error).message },
      { status: 403 }
    );
  }
}
