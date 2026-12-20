import type { Metadata } from "next";
import { CrmScreen } from "./screen";

export const metadata: Metadata = {
  title: "Sales · Acadmyq",
  manifest: "/crm/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Acadmyq Sales" },
};

export default function CrmPage() {
  return <CrmScreen />;
}
