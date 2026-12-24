import { handleWebRequest } from "@/lib/api/kpp-web";
import { str } from "@/lib/mcp/tool-helpers";
import { getClock } from "@/lib/services/item-service";

/** POST { timezone }: save the browser's timezone if none is saved yet. Session only. */
export async function POST(req: Request) {
  return handleWebRequest(req, async ({ caller, body }) => {
    const { today } = await getClock(caller.userId, str(body, "timezone", true));
    return { today };
  });
}
