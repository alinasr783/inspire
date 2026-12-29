import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { VisitForm } from "@/components/visits/visit-form";

export default async function NewVisitPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ client?: string | string[]; unit?: string | string[] }>;
}) {
  const { locale } = await params;
  const { client: presetClient, unit: presetUnit } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("Visits");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);

  const admin = createAdminClient();
  const { data: currentProfile } = await admin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  const isAdmin = currentProfile?.role === "admin";

  const { data: clients } = await admin
    .from("clients")
    .select("id, customer_name, phone")
    .or(`assigned_employee.eq.${user.id},created_by.eq.${user.id}`)
    .order("customer_name", { ascending: true });

  const { data: units } = await admin
    .from("units")
    .select("id, customer_name, phone, compound_name, building_number, unit_type")
    .order("customer_name", { ascending: true });

  // تعبئة مسبقة من صفحة الصفقات (?client=&unit=) — العميل/الوحدة قد لا يكونا في القوائم أعلاه
  const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
  const clientList = (clients ?? []) as { id: string; customer_name: string; phone: string }[];
  const unitList = (units ?? []) as { id: string; customer_name: string; phone: string; compound_name: string; building_number: string; unit_type: string }[];
  if (isId(presetClient) && !clientList.some((c) => c.id === presetClient)) {
    let q = admin.from("clients").select("id, customer_name, phone").eq("id", presetClient);
    if (!isAdmin) q = q.eq("backup_employee", user.id);
    const { data } = await q.maybeSingle();
    if (data) clientList.push(data as (typeof clientList)[number]);
  }
  if (isId(presetUnit) && !unitList.some((u) => u.id === presetUnit)) {
    const { data } = await admin.from("units").select("id, customer_name, phone, compound_name, building_number, unit_type").eq("id", presetUnit).maybeSingle();
    if (data) unitList.push(data as (typeof unitList)[number]);
  }
  const clientPreset = clientList.find((c) => c.id === presetClient);
  const unitPreset = unitList.find((u) => u.id === presetUnit);

  let employees: { id: string; first_name: string; second_name: string }[] = [];
  if (isAdmin) {
    const { data: emps } = await admin
      .from("profiles")
      .select("id, first_name, second_name")
      .eq("approval_status", "approved")
      .order("first_name", { ascending: true });
    employees = (emps ?? []) as { id: string; first_name: string; second_name: string }[];
  }

  return (
    <div className="space-y-6 pb-32">
      <h1 className="text-2xl font-bold tracking-tight">{t("addVisit")}</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("addVisit")}</CardTitle>
        </CardHeader>
        <CardContent>
          <VisitForm
            mode="create"
            locale={locale}
            isAdmin={isAdmin}
            clients={clientList}
            units={unitList}
            defaultValues={{
              ...(clientPreset ? { client_id: clientPreset.id } : {}),
              ...(unitPreset
                ? {
                    properties: [{
                      unit_id: unitPreset.id,
                      compound_name: unitPreset.compound_name ?? "",
                      building_number: unitPreset.building_number ?? "",
                      apartment_number: "",
                      is_external_property: false,
                      property_broker_phone: "",
                    }],
                  }
                : {}),
            }}
            employees={employees}
          />
        </CardContent>
      </Card>
    </div>
  );
}
