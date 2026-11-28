import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/**
 * معرّف المستخدم الحالي بأقل تكلفة ممكنة:
 * - getClaims يتحقق من الـ JWT محلياً (مفاتيح غير متماثلة) بدون رحلة شبكة لخادم Auth،
 *   ويرجع تلقائياً إلى getUser إن لم يكن ذلك ممكناً.
 * - مغلّف بـ React cache حتى لا يتكرر داخل نفس الطلب (layout + page + الاستعلامات).
 */
export const getAuthUserId = cache(async (): Promise<string | null> => {
  const supabase = await createClient();
  const auth = supabase.auth as typeof supabase.auth & {
    getClaims?: () => Promise<{ data: { claims?: { sub?: string } } | null; error: unknown }>;
  };
  if (typeof auth.getClaims === "function") {
    try {
      const { data, error } = await auth.getClaims();
      const sub = data?.claims?.sub;
      if (!error && sub) return sub;
    } catch {
      // fallback أدناه
    }
  }
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user.id;
});

/** المستخدم الكامل (مع البريد) — مرة واحدة لكل طلب حتى لو طلبه الـ layout والصفحة معاً */
export const getCachedAuthUser = cache(async () => {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
});
