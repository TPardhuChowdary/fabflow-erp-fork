import { useMemo } from "react";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { updateCompanySettingsRemote } from "../lib/companySettingsApi";
import {
  buildTermsLibrary,
  dedupeTerms,
  parseTerms,
} from "../lib/termsConditions";
import { hasPermission } from "../permissions";
import { COMPANY_PROFILE_SETTINGS_KEYS, useStore } from "../store";

/** Company T&C library for document forms. Adding to it writes the Company
 * Profile (Supabase first, store second — same order as Settings.tsx) and is
 * gated by settings.edit. Never touches any document's own snapshot. */
export function useTermsLibrary() {
  const { settings, updateSettings } = useStore();
  const { currentUser } = useAuth();
  const library = useMemo(() => buildTermsLibrary(settings), [settings]);
  const canEditLibrary = hasPermission(currentUser, "settings.edit");

  async function addToLibrary(text: string): Promise<boolean> {
    if (!canEditLibrary) return false;
    const next = dedupeTerms([...parseTerms(settings.termsLibrary), text]).join(
      "\n",
    );
    // Whole-profile upsert: send only the company-profile subset (never the
    // Twilio/Gmail secrets that live in the same settings object).
    const profile = Object.fromEntries(
      COMPANY_PROFILE_SETTINGS_KEYS.map((k) => [k, settings[k] ?? ""]),
    ) as Pick<typeof settings, (typeof COMPANY_PROFILE_SETTINGS_KEYS)[number]>;
    const res = await updateCompanySettingsRemote({
      ...profile,
      termsLibrary: next,
    });
    if (res.status !== "success") {
      toast.error(res.error ?? "Could not save to the company library.");
      return false;
    }
    updateSettings({ ...settings, termsLibrary: next });
    return true;
  }

  return { library, canEditLibrary, addToLibrary };
}
