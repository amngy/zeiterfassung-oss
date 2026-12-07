import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";

/** Centred card for the pages a person sees before signing in (forgot / set password). */
export function AuthShell({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-white px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <Logo size="lg" />
        </div>
        <h1 className="text-2xl font-medium tracking-tight text-ink">{title}</h1>
        {intro && <p className="mt-1.5 text-sm text-muted">{intro}</p>}
        <div className="mt-8">{children}</div>
      </div>
    </main>
  );
}
