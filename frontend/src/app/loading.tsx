export default function Loading() {
  return (
    <div
      data-testid="route-loading-skeleton"
      aria-busy="true"
      aria-label="Loading workspace"
      className="min-h-dvh bg-[#0F172A] px-4 py-6 sm:px-6 lg:px-8"
    >
      <div className="mx-auto max-w-7xl space-y-4">
        <div className="h-10 w-1/3 animate-pulse rounded-xl bg-[#1E293B]" />
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="h-[420px] animate-pulse rounded-2xl border border-[#334155]/60 bg-[#1E293B]/75 lg:col-span-5" />
          <div className="space-y-3 lg:col-span-7">
            <div className="h-28 animate-pulse rounded-2xl border border-[#334155]/60 bg-[#1E293B]/75" />
            <div className="h-28 animate-pulse rounded-2xl border border-[#334155]/60 bg-[#1E293B]/60" />
            <div className="h-32 animate-pulse rounded-2xl border border-[#334155]/60 bg-[#1E293B]/50" />
          </div>
        </div>
      </div>
    </div>
  );
}
