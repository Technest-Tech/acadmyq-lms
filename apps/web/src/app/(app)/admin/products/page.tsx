import { Suspense } from "react";
import { PlatformOnly } from "@/components/platform/only";
import { ProductsScreen } from "@/components/platform/products/products-screen";

/** Super Admin → المنتجات: academy management, course platforms and WhatsApp, and how each runs at each client. */
export default function AdminProductsPage() {
  return (
    <PlatformOnly permission="platform.manage">
      <Suspense fallback={null}>
        <ProductsScreen />
      </Suspense>
    </PlatformOnly>
  );
}
