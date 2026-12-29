"use client";

import { useRouter } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { ImportScanModal } from "@/components/modals/ImportScanModal";

export default function ImportPage() {
  const router = useRouter();

  return (
    <AppShell
      section="studio"
      breadcrumb="Analysis Studio"
      subBreadcrumb="OTB OCR / PGN Import"
    >
      <div className="mx-auto max-w-4xl px-4 py-6 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6">
        <ImportScanModal
          open
          inline
          defaultPlayerName=""
          onClose={() => router.push("/studio")}
        />
      </div>
    </AppShell>
  );
}
