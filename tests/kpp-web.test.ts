/** The KPP page's item endpoints: session only, same rules as the agent tools, exact undo. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/auth", () => ({
  auth: async () => (session.userId ? { user: { id: session.userId, name: "Alice", email: "alice@keyzor.test" } } : null),
}));

import { db, ensureDatabaseReady } from "@/db";
import * as schema from "@/db/schema";
import { addDays, dateIn } from "@/lib/items/rules";
import { getItem, getItems, updateItem } from "@/lib/services/item-service";
import { createProject } from "@/lib/services/lifecycle-service";
import { POST as addRoute } from "@/app/api/v1/projects/[projectSlug]/items/route";
import { PATCH as editRoute } from "@/app/api/v1/items/[itemId]/route";
import { POST as completeRoute } from "@/app/api/v1/items/[itemId]/complete/route";
import { POST as undoRoute } from "@/app/api/v1/items/[itemId]/undo/route";
import { POST as timezoneRoute } from "@/app/api/v1/user/timezone/route";

const TODAY = dateIn("UTC", new Date());
const agent = { actorName: "Alice via Laptop", actorType: "agent" as const, actorUserId: "usr_alice", grantId: null };
let kpp: { id: string };
let software: { id: string };

const request = (body: unknown, headers = {}) =>
  new Request("https://keyzor.test/api", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
async function read(res: Response) {
  return { status: res.status, ...(await res.json()) };
}
const add = async (body: unknown, project = kpp.id) =>
  read(await addRoute(request(body), { params: Promise.resolve({ projectSlug: project }) }));
const onItem = async (route: typeof editRoute, id: string, body: unknown = {}, headers = {}) =>
  read(await route(request(body, headers), { params: Promise.resolve({ itemId: id }) }));

beforeAll(async () => {
  await ensureDatabaseReady();
  await db.insert(schema.users).values([
    { id: "usr_alice", email: "alice@keyzor.test", name: "Alice", username: "alice", provider: "github" },
    { id: "usr_bob", email: "bob@keyzor.test", name: "Bob", username: "bob", provider: "github" },
  ]);
  kpp = await createProject({ name: "Errands", ownerId: "usr_alice", type: "kpp" });
  software = await createProject({ name: "App", ownerId: "usr_alice" });
});
beforeEach(() => {
  session.userId = "usr_alice";
});

describe("KPP page endpoints", () => {
  it("adds, edits, and logs the person who did it", async () => {
    const added = await add({ title: "Change the oil", area: "Car", estimate_minutes: 45, due_on: addDays(TODAY, 20) });
    expect(added).toMatchObject({ status: 200, data: { alreadyExisted: false } });
    const id = added.data.item.id;
    expect((await add({ title: "change the oil" })).data).toMatchObject({ alreadyExisted: true, item: { id } });

    expect((await onItem(editRoute, id, { area: null, status: "active" })).status).toBe(200);
    expect(await getItem(id)).toMatchObject({ area: null, status: "active", estimateMinutes: 45, createdBy: "Alice" });
    const [log] = await db.select().from(schema.activityLogs).where(eq(schema.activityLogs.itemId, id));
    expect(log).toMatchObject({ actorType: "human", actorName: "Alice", grantId: null });
  });

  it("explains bad input and saves nothing", async () => {
    const before = (await getItems(kpp.id)).length;
    for (const body of [{}, { title: "x", due_on: "someday" }, { title: "x", kind: "epic" }, { title: "x", links: [{ label: "a", url: "javascript:alert(1)" }] }]) {
      expect(await add(body)).toMatchObject({ status: 400, ok: false, error: expect.any(String) });
    }
    expect(await getItems(kpp.id)).toHaveLength(before);
    expect((await add({ title: "x" }, software.id)).status).toBe(400);
  });

  it("refuses strangers, signed-out visitors, and agent tokens", async () => {
    const { id } = (await add({ title: "Private thing" })).data.item;
    const bearer = { Authorization: "Bearer kzat_whatever" };
    for (const route of [editRoute, completeRoute, undoRoute]) {
      expect((await onItem(route, id, { priority: "high" }, bearer)).status).toBe(401);
      session.userId = "usr_bob";
      const denied = await onItem(route, id, { priority: "high" });
      expect(denied).toEqual(await onItem(route, "item_missing", { priority: "high" }));
      expect(denied.status).toBe(404);
      session.userId = null;
      expect((await onItem(route, id, { priority: "high" })).status).toBe(401);
      session.userId = "usr_alice";
    }
    session.userId = "usr_bob";
    expect((await add({ title: "Hi" })).status).toBe(403);
    expect(await getItem(id)).toMatchObject({ status: "open", priority: "normal" });
  });

  it("won't overwrite a note an agent added while the form was open", async () => {
    const { id } = (await add({ title: "Garage", notes: "Measure" })).data.item;
    const loaded = (await getItem(id))!;
    await updateItem(loaded, { addNote: "Got a quote" }, agent, { today: TODAY, timezone: "UTC", timezoneKnown: true });
    const loaded_at = loaded.updatedAt.toISOString();
    expect((await onItem(editRoute, id, { notes: "Mine", loaded_at })).status).toBe(409);
    expect((await getItem(id))!.notes).toContain("Got a quote");
    // Other fields don't conflict, and a fresh form can replace the notes.
    expect((await onItem(editRoute, id, { priority: "high", loaded_at })).status).toBe(200);
    const fresh = (await getItem(id))!.updatedAt.toISOString();
    expect((await onItem(editRoute, id, { notes: "Mine", loaded_at: fresh })).status).toBe(200);
  });

  it("undoes finishing, back to the exact dates and status", async () => {
    // Clamped to a short month but aiming for the 31st: undo must not lose that.
    const repeat = { every: 1, unit: "month" as const, from: "due" as const, day: 31 };
    const { id } = (await add({ title: "Pay rent", status: "active" })).data.item;
    await db.update(schema.items).set({ repeat, surfaceOn: "2027-02-20", dueOn: "2027-02-28" }).where(eq(schema.items.id, id));

    const done = await onItem(completeRoute, id);
    expect(done.data).toMatchObject({ outcome: "rolled_forward", title: "Pay rent" });
    expect((await getItem(id))!.dueOn).not.toBe("2027-02-28");
    expect((await onItem(undoRoute, id, done.data.undo)).status).toBe(200);
    expect(await getItem(id)).toMatchObject({ status: "active", surfaceOn: "2027-02-20", dueOn: "2027-02-28", repeat, lastCompletedAt: null });
  });

  it("won't undo once someone has changed the item", async () => {
    const { id } = (await add({ title: "Library books" })).data.item;
    const done = await onItem(completeRoute, id);
    expect((await onItem(completeRoute, id)).data).toMatchObject({ outcome: "already_done", undo: null });
    await new Promise((r) => setTimeout(r, 5));
    await onItem(editRoute, id, { title: "Return library books" });
    expect((await onItem(undoRoute, id, done.data.undo)).status).toBe(400);
    expect((await getItem(id))!.status).toBe("done");
    // Putting it back is always possible.
    expect((await onItem(editRoute, id, { status: "open" })).status).toBe(200);
  });

  it("saves the browser's timezone once", async () => {
    const set = async (timezone: string) => read(await timezoneRoute(request({ timezone })));
    expect((await set("Mars/Base")).status).toBe(400);
    expect((await set("America/Chicago")).status).toBe(200);
    await set("Asia/Tokyo");
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, "usr_alice"));
    expect(user.timezone).toBe("America/Chicago");
  });
});
