import { NextResponse } from "next/server";
import { AmbiguousRefError, findFeatureForUser } from "@/lib/services/lifecycle-service";
import { authorizeProjectRequest } from "@/lib/api/project-access";
import {
  buildFeatureGuidance,
  formatFeatureMarkdownForAgent,
  respondInstructional,
} from "@/lib/api/instructional-envelope";
import { resolveCaller } from "@/lib/api/auth-helper";
import {
  PATCH as patchFeatureStatus,
  POST as postFeatureStatus,
} from "./status/route";

function getBaseUrl(req: Request): string {
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  return `${proto}://${host}`;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ featureId: string }> }
) {
  const caller = await resolveCaller(req, { agentTokens: true });
  if (!caller) {
    return NextResponse.json(
      { ok: false, error: "Authentication required. Sign in, or connect your agent under Agents in KEYZOR (no API keys)." },
      { status: 401 }
    );
  }

  const { featureId } = await context.params;
  let feature;
  try {
    feature = await findFeatureForUser(featureId, caller.userId);
  } catch (e) {
    if (e instanceof AmbiguousRefError) return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    throw e;
  }

  if (!feature) {
    return NextResponse.json(
      { ok: false, error: `Feature '${featureId}' not found.` },
      { status: 404 }
    );
  }

  const access = await authorizeProjectRequest(caller, feature.projectId, "features:read");
  if (access.response) return access.response;

  const baseUrl = getBaseUrl(req);
  const guidance = buildFeatureGuidance(
    feature,
    baseUrl,
    `Loaded feature '${feature.title}' — currently in '${feature.fourQuestions.where.stageName}'.`
  );
  const md = formatFeatureMarkdownForAgent(feature, guidance);

  return respondInstructional(req, { feature }, guidance, md);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ featureId: string }> }
) {
  return patchFeatureStatus(req, context);
}

export async function POST(
  req: Request,
  context: { params: Promise<{ featureId: string }> }
) {
  return postFeatureStatus(req, context);
}

