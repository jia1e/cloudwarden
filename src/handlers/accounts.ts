import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { parseJson } from "../lib/validation";
import { getDb } from "../services/db";
import { isTwoFactorEnabled } from "../services/twofactor";
import { toProfileJson, updateUserName } from "../services/users";

const profileSchema = z.object({
  name: z.string().max(50),
});

export async function getProfile(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  const twoFactorEnabled = await isTwoFactorEnabled(getDb(c), user.uuid);
  return c.json(toProfileJson(user, twoFactorEnabled));
}

export async function updateProfile(c: Context<AppEnv>): Promise<Response> {
  const body = await parseJson(c, profileSchema);
  const user = c.get("userRecord");
  const db = getDb(c);
  const updated = await updateUserName(db, user.uuid, body.name);
  const twoFactorEnabled = await isTwoFactorEnabled(db, user.uuid);
  return c.json(toProfileJson(updated, twoFactorEnabled));
}

export async function getRevisionDate(c: Context<AppEnv>): Promise<Response> {
  const user = c.get("userRecord");
  return c.json(Date.parse(user.updated_at));
}
