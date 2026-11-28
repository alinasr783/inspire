"use server";

import { revalidatePath, unstable_cache, updateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";

export async function uploadCrmLogo(formData: FormData): Promise<{
  success: boolean;
  logoUrl?: string;
  error?: string;
}> {
  const file = formData.get("logo") as File | null;
  if (!file || file.size === 0) {
    return { success: false, error: "No file provided" };
  }

  const admin = createAdminClient();

  const { error: uploadError } = await admin.storage
    .from("crm")
    .upload("logo.png", file, {
      contentType: file.type,
      upsert: true,
    });

  if (uploadError) {
    return { success: false, error: "Upload failed" };
  }

  const {
    data: { publicUrl },
  } = admin.storage.from("crm").getPublicUrl("logo.png");

  updateTag(CRM_LOGO_TAG);
  revalidatePath("/", "layout");

  return { success: true, logoUrl: publicUrl };
}

const CRM_LOGO_TAG = "crm-logo";

// كان طلب HEAD لملف الشعار يُنفَّذ مع كل render للـ layout (كل تنقّل/refresh) — الآن مخزن مؤقتاً
const fetchCrmLogoUrl = unstable_cache(
  async (): Promise<string | null> => {
    const admin = createAdminClient();
    try {
      const {
        data: { publicUrl },
      } = admin.storage.from("crm").getPublicUrl("logo.png");

      const response = await fetch(publicUrl, { method: "HEAD", cache: "no-store" });
      if (response.ok) return publicUrl;
      return null;
    } catch {
      return null;
    }
  },
  ["crm-logo-url"],
  { revalidate: 600, tags: [CRM_LOGO_TAG] }
);

export async function getCrmLogoUrl(): Promise<string | null> {
  return fetchCrmLogoUrl();
}
