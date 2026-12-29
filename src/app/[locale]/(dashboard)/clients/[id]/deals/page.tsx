import { setRequestLocale } from "next-intl/server";
import { DealsPage } from "@/components/deals/deals-page";

export default async function ClientDealsPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <DealsPage clientId={id} />;
}
