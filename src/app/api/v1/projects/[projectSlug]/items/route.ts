import { handleWebRequest, requireWebKpp } from "@/lib/api/kpp-web";
import { newItemFrom } from "@/lib/items/args";
import { addItem } from "@/lib/services/item-service";

/** POST: add an item to a KPP from its web page. Session only. */
export async function POST(req: Request, context: { params: Promise<{ projectSlug: string }> }) {
  const { projectSlug } = await context.params;
  return handleWebRequest(req, async ({ caller, actor, body }) => {
    const kpp = await requireWebKpp(caller, projectSlug);
    const { item, alreadyExisted, possibleDuplicates } = await addItem(kpp.id, newItemFrom(body), actor);
    return { item: { id: item.id, title: item.title }, alreadyExisted, similarTitles: possibleDuplicates.map((d) => d.title) };
  });
}
