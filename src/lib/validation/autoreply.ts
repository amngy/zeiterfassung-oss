import { z } from "zod";
import { PLACEHOLDERS } from "@/lib/autoreply/templates";
import { MAX_FORWARD_DOMAINS, MAX_LOOK_AHEAD_DAYS, MAX_TEMPLATE_LENGTH, normalizeDomain, type TemplateOverrides } from "@/lib/autoreply/policy";
import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";

// The admin form of the out-of-office policy (#93). The page posts plain
// strings; this turns them into the normalised policy and names the first
// problem in German.

const checkbox = z.boolean();

/** Every `{word}` in a template must be a known placeholder. */
export function unknownPlaceholders(text: string): string[] {
  const bad = new Set<string>();
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    if (!(PLACEHOLDERS as readonly string[]).includes(m[1]!)) bad.add(`{${m[1]}}`);
  }
  return [...bad];
}

/** Domains typed separated by spaces, commas, semicolons or lines: lower case, unique, each checked. */
export function parseDomainList(text: string): { domains: string[]; invalid: string[] } {
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const part of text.split(/[\s,;]+/).filter(Boolean)) {
    const d = normalizeDomain(part);
    if (!d) invalid.push(part);
    else if (!domains.includes(d)) domains.push(d);
  }
  return { domains, invalid };
}

const templateField = z
  .string()
  .max(MAX_TEMPLATE_LENGTH, `Ein Text darf höchstens ${MAX_TEMPLATE_LENGTH} Zeichen lang sein.`)
  .superRefine((t, ctx) => {
    const bad = unknownPlaceholders(t);
    if (bad.length) {
      ctx.addIssue({
        code: "custom",
        message: `Unbekannter Platzhalter ${bad.join(", ")}. Erlaubt: ${PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}.`,
      });
    }
  });

const templateSet = z.object({ internal: templateField, external: templateField });

export const autoReplyPolicySchema = z.object({
  mode: z.enum(["optIn", "optOut"], { message: "Bitte wählen, ob die Notiz freiwillig oder für alle gilt." }),
  types: z.array(z.enum(ABSENCE_KINDS)),
  vacationWording: checkbox,
  maxExternalAudience: z.enum(["none", "contactsOnly", "all"], { message: "Bitte die weiteste Empfängergruppe wählen." }),
  lookAheadDays: z.coerce
    .number({ message: "Bitte die Tage im Voraus als Zahl angeben." })
    .int("Bitte ganze Tage angeben.")
    .min(0, "Die Tage im Voraus dürfen nicht negativ sein.")
    .max(MAX_LOOK_AHEAD_DAYS, `Höchstens ${MAX_LOOK_AHEAD_DAYS} Tage im Voraus.`),
  defaultLanguage: z.enum(["de", "en", "both"], { message: "Bitte die Sprache wählen." }),
  forwardingAllowed: checkbox,
  allowedForwardDomains: z
    .string()
    .transform((text, ctx) => {
      const { domains, invalid } = parseDomainList(text);
      if (invalid.length) ctx.addIssue({ code: "custom", message: `Keine gültige Domain: ${invalid.slice(0, 3).join(", ")}.` });
      if (domains.length > MAX_FORWARD_DOMAINS) ctx.addIssue({ code: "custom", message: `Höchstens ${MAX_FORWARD_DOMAINS} Domains.` });
      return domains;
    }),
  templates: z.object({
    vacation: z.object({ de: templateSet, en: templateSet }),
    neutral: z.object({ de: templateSet, en: templateSet }),
  }),
});

export type AutoReplyPolicyInput = z.input<typeof autoReplyPolicySchema>;

/** The field names of the template textareas: `tpl_<name>_<lang>_<field>`. */
export function templateFieldName(name: "vacation" | "neutral", lang: "de" | "en", field: "internal" | "external"): string {
  return `tpl_${name}_${lang}_${field}`;
}

/**
 * The overrides to store from the posted texts: a text that is empty, or equal
 * to the built-in default, is not stored (it keeps following the default).
 */
export function templatesToOverrides(
  posted: z.output<typeof autoReplyPolicySchema>["templates"],
  defaults: Record<"vacation" | "neutral", Record<"de" | "en", { internal: string; external: string }>>,
): TemplateOverrides | null {
  const out: TemplateOverrides = {};
  for (const name of ["vacation", "neutral"] as const) {
    for (const lang of ["de", "en"] as const) {
      for (const field of ["internal", "external"] as const) {
        const text = posted[name][lang][field].replace(/\r\n?/g, "\n").trim();
        if (!text || text === defaults[name][lang][field]) continue;
        ((out[name] ??= {})[lang] ??= {})[field] = text;
      }
    }
  }
  return Object.keys(out).length ? out : null;
}
