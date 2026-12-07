"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireActiveUser } from "@/lib/session";
import { markAllRead, openItem } from "@/lib/notify/inbox";

/** Mark one of the caller's own items read and go where it leads. */
export async function openNotificationAction(formData: FormData): Promise<void> {
  const user = await requireActiveUser();
  const id = String(formData.get("id") ?? "");
  const href = id ? await openItem(user.id, user.role, id) : null;
  revalidatePath("/benachrichtigungen");
  redirect(href ?? "/benachrichtigungen");
}

export async function markAllReadAction(): Promise<void> {
  const user = await requireActiveUser();
  await markAllRead(user.id, user.role);
  revalidatePath("/benachrichtigungen");
}
