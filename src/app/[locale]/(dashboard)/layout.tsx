import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { cookies } from "next/headers";
import { getCachedAuthUser } from "@/lib/auth-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { Sidebar } from "@/components/layout/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { ImpersonationBanner } from "@/components/admin/impersonation-banner";
import { BottomTabBar } from "@/components/layout/bottom-tab-bar";
import { CheckInReminder } from "@/components/attendance/check-in-reminder";
import { DashboardClientShell } from "@/components/providers/dashboard-client-shell";
import { ThemeColorProvider } from "@/components/providers/theme-color-provider";
import { getCrmLogoUrl } from "@/lib/crm-actions";
import { getActiveBan } from "@/lib/ban-actions";
import { IMPERSONATE_COOKIE } from "@/lib/impersonation-constants";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [locale, user] = await Promise.all([getLocale(), getCachedAuthUser()]);

  if (!user) {
    redirect(`/${locale}/auth/login`);
  }

  const admin = createAdminClient();

  // الاستعلامات المستقلة بالتوازي بدلاً من التتابع (كانت 5-6 رحلات متتالية قبل عرض أي صفحة)
  const banPromise = getActiveBan(user.id);
  const logoPromise = getCrmLogoUrl();
  const cookiesPromise = cookies();
  // تجنّب unhandled rejection لو حدث redirect قبل انتظارها
  banPromise.catch(() => {});
  logoPromise.catch(() => {});

  let profile: {
    approval_status: string;
    role: string;
    first_name: string;
    second_name: string;
    avatar_url: string | null;
    primary_color: string | null;
  } | null = null;

  try {
    const { data } = await admin
      .from("profiles")
      .select("approval_status, role, first_name, second_name, avatar_url, primary_color")
      .eq("id", user.id)
      .single();
    profile = data;
  } catch {
    const { data } = await admin
      .from("profiles")
      .select("approval_status, role, first_name, second_name")
      .eq("id", user.id)
      .single();
    profile = data ? { ...data, avatar_url: null, primary_color: null } : null;
  }

  if (!profile || profile.approval_status !== "approved") {
    redirect(`/${locale}/auth/pending`);
  }

  const banInfo = await banPromise;
  if (banInfo.is_banned) {
    redirect(`/${locale}/auth/banned`);
  }

  const cookieStore = await cookiesPromise;
  const isImpersonating = !!cookieStore.get(IMPERSONATE_COOKIE);

  const shellUser = {
    id: user.id,
    firstName: profile.first_name,
    secondName: profile.second_name,
    email: user.email,
    role: profile.role,
    avatarUrl: profile.avatar_url,
  };

  const [initialPending, logoUrl] = await Promise.all([
    profile.role === "admin"
      ? admin
          .from("profiles")
          .select("id", { count: "exact", head: true })
          .eq("approval_status", "pending")
          .then(({ count }) => count ?? 0)
      : Promise.resolve(0),
    logoPromise,
  ]);

  return (
    <DashboardClientShell user={shellUser} initialPending={initialPending}>
      <ThemeColorProvider initialColor={profile.primary_color}>
        <div className="h-screen overflow-hidden">
          <Sidebar role={profile.role} logoUrl={logoUrl} />
          <div className="flex h-full min-w-0 flex-col md:ps-[232px]">
            <Topbar />
            {isImpersonating && <ImpersonationBanner />}
            <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 md:p-8" style={{ paddingBottom: "calc(5rem + env(safe-area-inset-bottom, 0px))" }}>{children}</main>
          </div>
        </div>
        <BottomTabBar role={profile.role} />
        <CheckInReminder />
      </ThemeColorProvider>
    </DashboardClientShell>
  );
}
