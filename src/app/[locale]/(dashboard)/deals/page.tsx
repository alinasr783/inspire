import { setRequestLocale } from "next-intl/server";
import { DealsPage } from "@/components/deals/deals-page";

/** البيانات والصلاحيات في /api/deals/workspace — والـ layout يتحقق من الدخول. */
export default async function DealsPageServer({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DealsPage />;
}
