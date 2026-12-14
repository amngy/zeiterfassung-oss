"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";

/** The shape both change actions (employee and admin) return. */
export interface SubstituteActionState {
  ok?: boolean;
  message?: string;
  error?: string;
}

export interface SubstituteOptionView {
  id: string;
  name: string;
}

/** The options of a substitute select: "Keine Vertretung", or a placeholder when required. */
export function SubstituteOptions({ required, substitutes }: { required: boolean; substitutes: SubstituteOptionView[] }) {
  return (
    <>
      {required ? (
        <option value="" disabled>
          Bitte wählen
        </option>
      ) : (
        <option value="">Keine Vertretung</option>
      )}
      {substitutes.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </>
  );
}

/**
 * Sets, changes or clears the substitute of one open or approved absence that
 * has not ended. `required` means the absence needs a substitute (VACATION
 * under the "required" policy), so there is no "Keine" choice.
 *
 * Give the component a `key` built from the stored substitute: after the
 * server saves a different one, the form starts again from the stored value.
 */
export function SubstituteChangeForm({
  absenceId,
  currentId,
  substitutes,
  required,
  action,
  idPrefix,
}: {
  absenceId: string;
  currentId: string | null;
  substitutes: SubstituteOptionView[];
  required: boolean;
  action: (prev: SubstituteActionState | undefined, formData: FormData) => Promise<SubstituteActionState>;
  idPrefix: string;
}) {
  const [state, formAction, pending] = useActionState<SubstituteActionState, FormData>(action, {});
  // Controlled, so the chosen value survives React's form reset after submit.
  const [value, setValue] = React.useState(currentId ?? "");
  const selectId = `${idPrefix}-substitute-${absenceId}`;

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="absenceId" value={absenceId} />
      <label htmlFor={selectId} className="sr-only">
        Vertretung ändern
      </label>
      <Select
        id={selectId}
        name="substituteUserId"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        required={required}
        className="h-8 w-auto min-w-48 text-xs"
      >
        <SubstituteOptions required={required} substitutes={substitutes} />
      </Select>
      <Button type="submit" variant="secondary" disabled={pending} className="h-8 px-3 text-xs">
        Ändern
      </Button>
      {state.error && <span className="text-xs font-medium text-danger">{state.error}</span>}
      {state.ok && state.message && <span className="text-xs font-medium text-lime-dark">{state.message}</span>}
    </form>
  );
}
