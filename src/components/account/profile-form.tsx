"use client";

import { useActionState } from "react";

import { updateProfileAction } from "@/app/_actions/settings";
import { Input, Textarea } from "@/components/ui/field";
import { FormMessage } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { limits } from "@/config/site";
import type { FormState } from "@/lib/form-state";
import type { ProfileField } from "@/lib/validation/profile";

type ProfileValues = Record<ProfileField, string>;

/** Anzeigename, Kurzzeile, Biografie, Website. Nach einem Fehler bleibt die Eingabe stehen. */
export function ProfileForm({ initial }: { initial: ProfileValues }) {
  const [state, action] = useActionState<FormState<ProfileField>, FormData>(updateProfileAction, { ok: false, values: initial });
  const values = { ...initial, ...state.values };
  return (
    <form action={action} className="form" noValidate>
      <Input
        label="Anzeigename"
        name="displayName"
        autoComplete="name"
        required
        maxLength={limits.displayNameChars}
        defaultValue={values.displayName}
        error={state.errors?.displayName}
      />
      <Input
        label="Kurzzeile"
        name="tagline"
        optional
        maxLength={limits.taglineChars}
        defaultValue={values.tagline}
        help={`Ein Satz, der neben deinem Namen steht. Höchstens ${limits.taglineChars} Zeichen.`}
        error={state.errors?.tagline}
      />
      <Textarea
        label="Biografie"
        name="bio"
        optional
        rows={5}
        maxLength={limits.bioChars}
        defaultValue={values.bio}
        help={`Woran du denkst, woher du kommst. Höchstens ${limits.bioChars} Zeichen.`}
        error={state.errors?.bio}
      />
      <Input
        label="Website"
        name="website"
        type="url"
        inputMode="url"
        autoComplete="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        optional
        maxLength={limits.websiteChars}
        placeholder="https://beispiel.org"
        defaultValue={values.website}
        error={state.errors?.website}
      />
      <div className="form__actions">
        <SubmitButton>Profil speichern</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}
