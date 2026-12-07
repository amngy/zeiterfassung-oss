"use server";

import { revalidatePath } from "next/cache";
import { AccessTokenError, createApiToken, revokeApiToken } from "@/lib/access-tokens";
import { requireActiveUser } from "@/lib/session";

export interface ApiTokenState {
  ok?: boolean;
  error?: string;
  /** The token itself: only returned right after creating it, never stored. */
  token?: string;
  label?: string;
}

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

export async function createApiTokenAction(
  _prev: ApiTokenState | undefined,
  formData: FormData,
): Promise<ApiTokenState> {
  const admin = await requireAdmin();
  try {
    const label = String(formData.get("label") ?? "");
    const { token } = await createApiToken(admin.id, label);
    revalidatePath("/admin/api-zugaenge");
    return { ok: true, token, label: label.trim() };
  } catch (e) {
    if (e instanceof AccessTokenError) return { error: e.message };
    throw e;
  }
}

export async function revokeApiTokenAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  try {
    await revokeApiToken(admin.id, String(formData.get("tokenId") ?? ""));
  } catch (e) {
    if (!(e instanceof AccessTokenError)) throw e;
  }
  revalidatePath("/admin/api-zugaenge");
}
