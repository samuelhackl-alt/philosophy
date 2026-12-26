"use server";

import { type FormState, formText } from "@/lib/form-state";
import { aiEnabled, requestModerationReview } from "@/server/ai";
import { getViewer } from "@/server/auth/viewer";
import { createReport, type CreateReportInput, REPORT_DETAILS_RAW_MAX } from "@/server/moderation";

export type ReportField = "reason" | "details";

/**
 * Meldet einen Beitrag oder ein Profil an die Moderation. Formularfelder: `targetType`
 * (post | user), `targetId`, `reason` (einer aus REPORT_REASONS), `details` (Pflicht bei
 * „sonstiges“). Eine Meldung blendet nichts aus: darüber entscheidet ein Mensch.
 */
export async function reportAction(_previous: FormState<ReportField>, formData: FormData): Promise<FormState<ReportField>> {
  // Abschneiden, bevor irgendetwas mit dem Text geschieht: ein Feld kann sonst bis zu 2 MB groß sein.
  const values = { reason: formText(formData, "reason"), details: formText(formData, "details").slice(0, REPORT_DETAILS_RAW_MAX) };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: "Melde dich an, um etwas zu melden.", values };

  const targetType = formText(formData, "targetType");
  // Länge, Grund und Ziel prüft createReport selbst (zod); hier nur, was TypeScript verlangt.
  const result = createReport({
    reporterId: viewer.id,
    targetType: targetType as CreateReportInput["targetType"],
    targetId: formText(formData, "targetId"),
    reason: values.reason as CreateReportInput["reason"],
    details: values.details,
  });
  if (!result.ok) {
    if (values.reason === "") return { ok: false, errors: { reason: "Wähle einen Grund für die Meldung." }, values };
    return { ok: false, message: result.error, values };
  }

  // Die KI-Moderation gibt nur eine Empfehlung ab (Veto oder kein Veto). Schlägt das fehl,
  // bleibt die Meldung trotzdem bestehen.
  if (targetType === "post" && aiEnabled()) {
    try {
      requestModerationReview({ postId: formText(formData, "targetId"), reportId: result.id, trigger: "report" });
    } catch {
      /* die Meldung zählt auch ohne Empfehlung */
    }
  }

  return { ok: true, message: "Danke. Deine Meldung ist bei der Moderation angekommen." };
}
