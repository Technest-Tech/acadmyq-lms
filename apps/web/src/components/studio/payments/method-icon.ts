import { Banknote, Landmark, Smartphone, Wallet, type LucideIcon } from "lucide-react";
import type { PaymentMethodType } from "@/lib/api";

export const METHOD_ICON: Record<PaymentMethodType, LucideIcon> = {
  INSTAPAY: Smartphone,
  VODAFONE_CASH: Wallet,
  BANK_TRANSFER: Landmark,
  OTHER: Banknote,
};
