import { enabledProviders } from "@/lib/sso";
import { Button } from "@/components/ui/button";
import { startSsoSignInAction } from "./actions";

/** One button per configured identity provider (#25). Renders nothing without SSO. */
export function SsoButtons({ next }: { next: string | null }) {
  if (enabledProviders.length === 0) return null;
  return (
    <div className="mt-8 space-y-3">
      {enabledProviders.map((p) => (
        <form key={p.id} action={startSsoSignInAction}>
          <input type="hidden" name="provider" value={p.id} />
          {next && <input type="hidden" name="next" value={next} />}
          <Button type="submit" variant="outline" size="lg" className="w-full">
            Mit {p.label} anmelden
          </Button>
        </form>
      ))}
      <div className="flex items-center gap-3 pt-2 text-xs text-muted" role="separator">
        <span className="h-px flex-1 bg-black/10" />
        oder mit Passwort
        <span className="h-px flex-1 bg-black/10" />
      </div>
    </div>
  );
}
