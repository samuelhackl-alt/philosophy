import "server-only";

/**
 * Meldungen und Moderation. Jede Funktion, die etwas entscheidet oder Vertrauliches zeigt, nimmt
 * die Kennung des handelnden Mitglieds der Moderation entgegen und prüft dessen Rolle selbst in
 * der Datenbank – unabhängig davon, was die aufrufende Seite schon geprüft hat.
 */
export { type AccountFilter, type AccountView, listAccounts, reinstateAccount, suspendAccount } from "./accounts";
export { isActiveAdmin, type PersonRef } from "./guard";
export {
  countOpenReports,
  createReport,
  type CreateReportInput,
  dismissReport,
  hidePostAsAdmin,
  type HiddenPostView,
  listHiddenPosts,
  listReports,
  REPORT_DETAILS_RAW_MAX,
  type ReportStatusFilter,
  type ReportTarget,
  type ReportView,
  resolveReport,
  type ReviewView,
  unhidePostAsAdmin,
} from "./reports";
export { createTopic, deleteTopic, listTopicsForAdmin, TOPIC_DESCRIPTION_MAX, TOPIC_NAME_MAX, type TopicInput, type TopicPatch, updateTopic } from "./topics";
