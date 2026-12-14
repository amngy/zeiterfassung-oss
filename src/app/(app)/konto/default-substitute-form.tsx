"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { SubstituteOptions, type SubstituteOptionView } from "@/components/substitute-change-form";
import { saveDefaultSubstituteAction, type AccountState } from "./actions";

/** The standard substitute: pre-selected on leave requests, entered on sick leave. */
export function DefaultSubstituteForm({
  substitutes,
  defaultSubstituteId,
}: {
  substitutes: SubstituteOptionView[];
  defaultSubstituteId: string | null;
}) {
  const [state, action, pending] = useActionState<AccountState, FormData>(saveDefaultSubstituteAction, {});
  // Controlled, so the chosen value survives React's form reset after submit.
  const [value, setValue] = React.useState(defaultSubstituteId ?? "");
  return (
    <form action={action} className="max-w-md space-y-4">
      <Field label="Standard-Vertretung" htmlFor="default-substitute" hint="optional">
        <Select
          id="default-substitute"
          name="substituteUserId"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        >
          <SubstituteOptions required={false} substitutes={substitutes} />
        </Select>
      </Field>
      <p className="text-xs text-muted">
        Wird bei Urlaubsanträgen vorausgewählt und bei Krankmeldungen eingetragen.
      </p>
      {state.ok && (
        <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
          <Check className="h-4 w-4" /> {state.message}
        </p>
      )}
      {state.error && (
        <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Speichern
        </Button>
      </div>
    </form>
  );
}
