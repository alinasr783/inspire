"use client";

import dynamic from "next/dynamic";
import { CardsSkeleton } from "@/components/ui/loading-skeletons";

/** الإعدادات محفوظة في المتصفح، فالمساحة تُرسم في المتصفح فقط لتجنب الحساب مرتين */
export const DealsPage = dynamic(() => import("./deals-workspace").then((m) => m.DealsWorkspaceView), {
  ssr: false,
  loading: () => <CardsSkeleton count={6} />,
});
