import { AuditDoor } from "@/components/platform/operations/audit-door";
import { AuditLogScreen } from "./screen";

export default function AuditPage() {
  return (
    <AuditDoor>
      <AuditLogScreen />
    </AuditDoor>
  );
}
