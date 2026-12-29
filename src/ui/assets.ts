// Static files of the web UI. Imported as text so bun build --compile embeds every one of them in gbrain-dock.exe;
// a new file under assets/ui must be added here.

import appJs from "../../assets/ui/app.js" with { type: "text" };
import coreJs from "../../assets/ui/core.js" with { type: "text" };
import i18nJs from "../../assets/ui/i18n.js" with { type: "text" };
import pretendardWoff2 from "../../assets/ui/fonts/PretendardVariable.woff2" with { type: "file" };
import pretendardLicense from "../../assets/ui/fonts/PretendardVariable.LICENSE.txt" with { type: "text" };
import iconsJs from "../../assets/ui/icons.js" with { type: "text" };
import loaderJs from "../../assets/ui/loader.js" with { type: "text" };
import motionJs from "../../assets/ui/motion.js" with { type: "text" };
import motionPickerJs from "../../assets/ui/views/motion-picker.js" with { type: "text" };
import readLimitJs from "../../assets/ui/read-limit.js" with { type: "text" };
import sessionJs from "../../assets/ui/session.js" with { type: "text" };
import favicon16 from "../../assets/ui/favicon-16.png" with { type: "file" };
import favicon32 from "../../assets/ui/favicon-32.png" with { type: "file" };
import whatsNewJson from "../../assets/ui/whats-new.json" with { type: "text" };
import viewsBrainRepairJs from "../../assets/ui/views/brain-repair.js" with { type: "text" };
import viewsWhatsNewJs from "../../assets/ui/views/whats-new.js" with { type: "text" };
import logoSvg from "../../assets/ui/logo.svg" with { type: "text" };
import stylesCss from "../../assets/ui/styles.css" with { type: "text" };
import firstSetupCss from "../../assets/ui/first-setup.css" with { type: "text" };
import installPanelCss from "../../assets/ui/install-panel.css" with { type: "text" };
import featuresCss from "../../assets/ui/features.css" with { type: "text" };
import featuresJs from "../../assets/ui/features.js" with { type: "text" };
import viewsActivityStripJs from "../../assets/ui/views/activity-strip.js" with { type: "text" };
import viewsFeatureTrialJs from "../../assets/ui/views/feature-trial.js" with { type: "text" };
import viewsFeatureArtJs from "../../assets/ui/views/feature-art.js" with { type: "text" };
import viewsFeatureSettingsJs from "../../assets/ui/views/feature-settings.js" with { type: "text" };
import viewsFeatureHighlightJs from "../../assets/ui/views/feature-highlight.js" with { type: "text" };
import viewsFeaturePanelJs from "../../assets/ui/views/feature-panel.js" with { type: "text" };
import guideCss from "../../assets/ui/guide.css" with { type: "text" };
import embeddingCss from "../../assets/ui/embedding.css" with { type: "text" };
import viewsEmbeddingChoiceJs from "../../assets/ui/views/embedding-choice.js" with { type: "text" };
import viewsSettingsEmbeddingJs from "../../assets/ui/views/settings-embedding.js" with { type: "text" };
import viewsGuideJs from "../../assets/ui/views/guide.js" with { type: "text" };
import viewsGuideFinishJs from "../../assets/ui/views/guide-finish.js" with { type: "text" };
import viewsGuideSlidesJs from "../../assets/ui/views/guide-slides.js" with { type: "text" };
import viewsGuideStepsJs from "../../assets/ui/views/guide-steps.js" with { type: "text" };
import viewsInviteDialogJs from "../../assets/ui/views/invite-dialog.js" with { type: "text" };
import updateBannerJs from "../../assets/ui/update-banner.js" with { type: "text" };
import updateSummaryJs from "../../assets/ui/update-summary.js" with { type: "text" };
import viewsExistingGbrainFoundJs from "../../assets/ui/views/existing-gbrain-found.js" with { type: "text" };
import viewsExistingGbrainJs from "../../assets/ui/views/existing-gbrain.js" with { type: "text" };
import viewsExistingGbrainNoticeJs from "../../assets/ui/views/existing-gbrain-notice.js" with { type: "text" };
import viewsFirstSetupArtJs from "../../assets/ui/views/first-setup-art.js" with { type: "text" };
import viewsFirstSetupExistingJs from "../../assets/ui/views/first-setup-existing.js" with { type: "text" };
import viewsFirstSetupHistoryJs from "../../assets/ui/views/first-setup-history.js" with { type: "text" };
import viewsFirstSetupJs from "../../assets/ui/views/first-setup.js" with { type: "text" };
import viewsFirstSetupToolsJs from "../../assets/ui/views/first-setup-tools.js" with { type: "text" };
import viewsFirstSetupWhereJs from "../../assets/ui/views/first-setup-where.js" with { type: "text" };
import viewsAiConnectionJs from "../../assets/ui/views/ai-connection.js" with { type: "text" };
import viewsBackfillJs from "../../assets/ui/views/backfill.js" with { type: "text" };
import viewsBrainsBrowseJs from "../../assets/ui/views/brains-browse.js" with { type: "text" };
import viewsBrainsKeysJs from "../../assets/ui/views/brains-keys.js" with { type: "text" };
import viewsBrainsSwitchJs from "../../assets/ui/views/brains-switch.js" with { type: "text" };
import viewsBrainsJs from "../../assets/ui/views/brains.js" with { type: "text" };
import viewsConceptsJs from "../../assets/ui/views/concepts.js" with { type: "text" };
import viewsDashboardActivityJs from "../../assets/ui/views/dashboard-activity.js" with { type: "text" };
import viewsPerformanceJs from "../../assets/ui/views/performance.js" with { type: "text" };
import viewsDashboardCardsJs from "../../assets/ui/views/dashboard-cards.js" with { type: "text" };
import viewsDashboardSessionCardsJs from "../../assets/ui/views/dashboard-session-cards.js" with { type: "text" };
import viewsDashboardStateJs from "../../assets/ui/views/dashboard-state.js" with { type: "text" };
import viewsDashboardWindowNoticeJs from "../../assets/ui/views/dashboard-window-notice.js" with { type: "text" };
import viewsDashboardKeptJs from "../../assets/ui/views/dashboard-kept.js" with { type: "text" };
import viewsDashboardJs from "../../assets/ui/views/dashboard.js" with { type: "text" };
import viewsFailureGroupJs from "../../assets/ui/views/failure-group.js" with { type: "text" };
import viewsFeedbackFormJs from "../../assets/ui/views/feedback-form.js" with { type: "text" };
import viewsFeedbackImagesJs from "../../assets/ui/views/feedback-images.js" with { type: "text" };
import viewsFeedbackJs from "../../assets/ui/views/feedback.js" with { type: "text" };
import viewsFirstRunDocsJs from "../../assets/ui/views/first-run-docs.js" with { type: "text" };
import viewsFirstRunSessionsJs from "../../assets/ui/views/first-run-sessions.js" with { type: "text" };
import viewsSessionStorageStateJs from "../../assets/ui/views/session-storage-state.js" with { type: "text" };
import viewsFirstRunJs from "../../assets/ui/views/first-run.js" with { type: "text" };
import viewsFlowJs from "../../assets/ui/views/flow.js" with { type: "text" };
import viewsLegacyNoticeJs from "../../assets/ui/views/legacy-notice.js" with { type: "text" };
import viewsWriterOwnerNoticeJs from "../../assets/ui/views/writer-owner-notice.js" with { type: "text" };
import viewsWaitingSavesNoticeJs from "../../assets/ui/views/waiting-saves-notice.js" with { type: "text" };
import viewsGbrainApplyJs from "../../assets/ui/views/gbrain-apply.js" with { type: "text" };
import viewsGbrainResultJs from "../../assets/ui/views/gbrain-result.js" with { type: "text" };
import viewsInstallPanelJs from "../../assets/ui/views/install-panel.js" with { type: "text" };
import viewsFoldersDiscoverViewJs from "../../assets/ui/views/folders-discover-view.js" with { type: "text" };
import viewsFoldersDiscoverJs from "../../assets/ui/views/folders-discover.js" with { type: "text" };
import viewsFoldersStatusJs from "../../assets/ui/views/folders-status.js" with { type: "text" };
import viewsFoldersJs from "../../assets/ui/views/folders.js" with { type: "text" };
import viewsBunPathJs from "../../assets/ui/views/bun-path.js" with { type: "text" };
import viewsHarnessJs from "../../assets/ui/views/harness.js" with { type: "text" };
import viewsHealthJs from "../../assets/ui/views/health.js" with { type: "text" };
import viewsLanguageJs from "../../assets/ui/views/language.js" with { type: "text" };
import viewsLlmJs from "../../assets/ui/views/llm.js" with { type: "text" };
import viewsDashboardRunJs from "../../assets/ui/views/dashboard-run.js" with { type: "text" };
import viewsLlmPullJs from "../../assets/ui/views/llm-pull.js" with { type: "text" };
import viewsLogFormatJs from "../../assets/ui/views/log-format.js" with { type: "text" };
import viewsLogPreviewJs from "../../assets/ui/views/log-preview.js" with { type: "text" };
import viewsLogsFilesJs from "../../assets/ui/views/logs-files.js" with { type: "text" };
import viewsLogsViewJs from "../../assets/ui/views/logs-view.js" with { type: "text" };
import viewsMaintenanceStateJs from "../../assets/ui/views/maintenance-state.js" with { type: "text" };
import viewsMemoryDetailJs from "../../assets/ui/views/memory-detail.js" with { type: "text" };
import viewsMemoryOrphansJs from "../../assets/ui/views/memory-orphans.js" with { type: "text" };
import viewsMemoryJs from "../../assets/ui/views/memory.js" with { type: "text" };
import viewsNavSectionsJs from "../../assets/ui/views/nav-sections.js" with { type: "text" };
import viewsNextRunJs from "../../assets/ui/views/next-run.js" with { type: "text" };
import viewsOnboardingJs from "../../assets/ui/views/onboarding.js" with { type: "text" };
import viewsRunAdviceJs from "../../assets/ui/views/run-advice.js" with { type: "text" };
import viewsRunHistoryJs from "../../assets/ui/views/run-history.js" with { type: "text" };
import viewsServerTokensJs from "../../assets/ui/views/server-tokens.js" with { type: "text" };
import viewsServerMembersJs from "../../assets/ui/views/server-members.js" with { type: "text" };
import viewsServerSharedJs from "../../assets/ui/views/server-shared.js" with { type: "text" };
import viewsServerTeamsJs from "../../assets/ui/views/server-teams.js" with { type: "text" };
import viewsServerJs from "../../assets/ui/views/server.js" with { type: "text" };
import viewsSessionsCleanupJs from "../../assets/ui/views/sessions-cleanup.js" with { type: "text" };
import viewsSessionsListJs from "../../assets/ui/views/sessions-list.js" with { type: "text" };
import viewsSessionsJs from "../../assets/ui/views/sessions.js" with { type: "text" };
import viewsSetRowsJs from "../../assets/ui/views/set-rows.js" with { type: "text" };
import viewsCustomSetupLockJs from "../../assets/ui/views/custom-setup-lock.js" with { type: "text" };
import viewsSettingsRecommendedJs from "../../assets/ui/views/settings-recommended.js" with { type: "text" };
import viewsSettingsBackupJs from "../../assets/ui/views/settings-backup.js" with { type: "text" };
import viewsSettingsImportUndoJs from "../../assets/ui/views/settings-import-undo.js" with { type: "text" };
import viewsFirstSetupStorageJs from "../../assets/ui/views/first-setup-storage.js" with { type: "text" };
import viewsSettingsDatabaseReturnJs from "../../assets/ui/views/settings-database-return.js" with { type: "text" };
import viewsPostgresChoiceJs from "../../assets/ui/views/postgres-choice.js" with { type: "text" };
import viewsSettingsDatabaseJs from "../../assets/ui/views/settings-database.js" with { type: "text" };
import viewsSettingsNetworkJs from "../../assets/ui/views/settings-network.js" with { type: "text" };
import viewsSettingsRecallJs from "../../assets/ui/views/settings-recall.js" with { type: "text" };
import viewsSettingsSectionsJs from "../../assets/ui/views/settings-sections.js" with { type: "text" };
import viewsSettingsSummaryJs from "../../assets/ui/views/settings-summary.js" with { type: "text" };
import viewsSettingsResetJs from "../../assets/ui/views/settings-reset.js" with { type: "text" };
import viewsSettingsUninstallJs from "../../assets/ui/views/settings-uninstall.js" with { type: "text" };
import viewsSettingsJs from "../../assets/ui/views/settings.js" with { type: "text" };
import viewsStatusRowsJs from "../../assets/ui/views/status-rows.js" with { type: "text" };
import viewsSummarizeProgressJs from "../../assets/ui/views/summarize-progress.js" with { type: "text" };
import viewsUpdateJs from "../../assets/ui/views/update.js" with { type: "text" };
import viewsWorklogModalJs from "../../assets/ui/views/worklog-modal.js" with { type: "text" };
import indexHtml from "../../assets/ui/index.html" with { type: "text" };
import { dictionaries } from "../core/locale-macro.ts" with { type: "macro" };

import type { Language } from "../core/i18n.ts";
import { UI_ART_ASSETS } from "./assets-art.ts";

export interface UiAsset {
  body: string | Blob;
  contentType: string;
}

const JS = "application/javascript; charset=utf-8";
const text = (value: unknown) => value as string;

/** Web UI strings per language (assets/ui/locales/<lang>.json), put into index.html by the server. */
export const UI_LOCALES: Record<Language, Record<string, string>> = dictionaries("assets/ui");

/** index.html, kept apart because the server fills in the session token. */
export const INDEX_HTML = text(indexHtml);

/** Served path -> file, every path relative to assets/ui. */
export const UI_ASSETS: Record<string, UiAsset> = {
  ...UI_ART_ASSETS,
  "/app.js": { body: text(appJs), contentType: JS },
  "/core.js": { body: text(coreJs), contentType: JS },
  "/i18n.js": { body: text(i18nJs), contentType: JS },
  "/motion.js": { body: text(motionJs), contentType: JS },
  "/views/motion-picker.js": { body: text(motionPickerJs), contentType: JS },
  "/fonts/PretendardVariable.woff2": { body: Bun.file(pretendardWoff2), contentType: "font/woff2" },
  "/fonts/PretendardVariable.LICENSE.txt": { body: text(pretendardLicense), contentType: "text/plain; charset=utf-8" },
  "/icons.js": { body: text(iconsJs), contentType: JS },
  "/loader.js": { body: text(loaderJs), contentType: JS },
  "/read-limit.js": { body: text(readLimitJs), contentType: JS },
  "/session.js": { body: text(sessionJs), contentType: JS },
  "/favicon-16.png": { body: Bun.file(favicon16), contentType: "image/png" },
  "/favicon-32.png": { body: Bun.file(favicon32), contentType: "image/png" },
  "/whats-new.json": { body: text(whatsNewJson), contentType: "application/json; charset=utf-8" },
  "/views/brain-repair.js": { body: text(viewsBrainRepairJs), contentType: JS },
  "/views/whats-new.js": { body: text(viewsWhatsNewJs), contentType: JS },
  "/logo.svg": { body: text(logoSvg), contentType: "image/svg+xml; charset=utf-8" },
  "/styles.css": { body: text(stylesCss), contentType: "text/css; charset=utf-8" },
  "/first-setup.css": { body: text(firstSetupCss), contentType: "text/css; charset=utf-8" },
  "/install-panel.css": { body: text(installPanelCss), contentType: "text/css; charset=utf-8" },
  "/features.css": { body: text(featuresCss), contentType: "text/css; charset=utf-8" },
  "/features.js": { body: text(featuresJs), contentType: JS },
  "/views/activity-strip.js": { body: text(viewsActivityStripJs), contentType: JS },
  "/views/feature-trial.js": { body: text(viewsFeatureTrialJs), contentType: JS },
  "/views/feature-art.js": { body: text(viewsFeatureArtJs), contentType: JS },
  "/views/feature-settings.js": { body: text(viewsFeatureSettingsJs), contentType: JS },
  "/views/feature-highlight.js": { body: text(viewsFeatureHighlightJs), contentType: JS },
  "/views/feature-panel.js": { body: text(viewsFeaturePanelJs), contentType: JS },
  "/guide.css": { body: text(guideCss), contentType: "text/css; charset=utf-8" },
  "/embedding.css": { body: text(embeddingCss), contentType: "text/css; charset=utf-8" },
  "/views/embedding-choice.js": { body: text(viewsEmbeddingChoiceJs), contentType: JS },
  "/views/settings-embedding.js": { body: text(viewsSettingsEmbeddingJs), contentType: JS },
  "/update-banner.js": { body: text(updateBannerJs), contentType: JS },
  "/update-summary.js": { body: text(updateSummaryJs), contentType: JS },
  "/views/existing-gbrain-found.js": { body: text(viewsExistingGbrainFoundJs), contentType: JS },
  "/views/existing-gbrain-notice.js": { body: text(viewsExistingGbrainNoticeJs), contentType: JS },
  "/views/existing-gbrain.js": { body: text(viewsExistingGbrainJs), contentType: JS },
  "/views/first-setup-art.js": { body: text(viewsFirstSetupArtJs), contentType: JS },
  "/views/first-setup-existing.js": { body: text(viewsFirstSetupExistingJs), contentType: JS },
  "/views/first-setup-history.js": { body: text(viewsFirstSetupHistoryJs), contentType: JS },
  "/views/first-setup-tools.js": { body: text(viewsFirstSetupToolsJs), contentType: JS },
  "/views/first-setup-where.js": { body: text(viewsFirstSetupWhereJs), contentType: JS },
  "/views/first-setup.js": { body: text(viewsFirstSetupJs), contentType: JS },
  "/views/ai-connection.js": { body: text(viewsAiConnectionJs), contentType: JS },
  "/views/backfill.js": { body: text(viewsBackfillJs), contentType: JS },
  "/views/brains-browse.js": { body: text(viewsBrainsBrowseJs), contentType: JS },
  "/views/brains-keys.js": { body: text(viewsBrainsKeysJs), contentType: JS },
  "/views/brains-switch.js": { body: text(viewsBrainsSwitchJs), contentType: JS },
  "/views/brains.js": { body: text(viewsBrainsJs), contentType: JS },
  "/views/concepts.js": { body: text(viewsConceptsJs), contentType: JS },
  "/views/dashboard-activity.js": { body: text(viewsDashboardActivityJs), contentType: JS },
  "/views/performance.js": { body: text(viewsPerformanceJs), contentType: JS },
  "/views/dashboard-cards.js": { body: text(viewsDashboardCardsJs), contentType: JS },
  "/views/dashboard-session-cards.js": { body: text(viewsDashboardSessionCardsJs), contentType: JS },
  "/views/dashboard-state.js": { body: text(viewsDashboardStateJs), contentType: JS },
  "/views/dashboard-window-notice.js": { body: text(viewsDashboardWindowNoticeJs), contentType: JS },
  "/views/dashboard-kept.js": { body: text(viewsDashboardKeptJs), contentType: JS },
  "/views/dashboard.js": { body: text(viewsDashboardJs), contentType: JS },
  "/views/failure-group.js": { body: text(viewsFailureGroupJs), contentType: JS },
  "/views/feedback-form.js": { body: text(viewsFeedbackFormJs), contentType: JS },
  "/views/feedback-images.js": { body: text(viewsFeedbackImagesJs), contentType: JS },
  "/views/feedback.js": { body: text(viewsFeedbackJs), contentType: JS },
  "/views/first-run-docs.js": { body: text(viewsFirstRunDocsJs), contentType: JS },
  "/views/first-run-sessions.js": { body: text(viewsFirstRunSessionsJs), contentType: JS },
  "/views/session-storage-state.js": { body: text(viewsSessionStorageStateJs), contentType: JS },
  "/views/first-run.js": { body: text(viewsFirstRunJs), contentType: JS },
  "/views/flow.js": { body: text(viewsFlowJs), contentType: JS },
  "/views/legacy-notice.js": { body: text(viewsLegacyNoticeJs), contentType: JS },
  "/views/writer-owner-notice.js": { body: text(viewsWriterOwnerNoticeJs), contentType: JS },
  "/views/waiting-saves-notice.js": { body: text(viewsWaitingSavesNoticeJs), contentType: JS },
  "/views/gbrain-apply.js": { body: text(viewsGbrainApplyJs), contentType: JS },
  "/views/gbrain-result.js": { body: text(viewsGbrainResultJs), contentType: JS },
  "/views/install-panel.js": { body: text(viewsInstallPanelJs), contentType: JS },
  "/views/folders-discover-view.js": { body: text(viewsFoldersDiscoverViewJs), contentType: JS },
  "/views/folders-discover.js": { body: text(viewsFoldersDiscoverJs), contentType: JS },
  "/views/folders-status.js": { body: text(viewsFoldersStatusJs), contentType: JS },
  "/views/folders.js": { body: text(viewsFoldersJs), contentType: JS },
  "/views/guide.js": { body: text(viewsGuideJs), contentType: JS },
  "/views/guide-finish.js": { body: text(viewsGuideFinishJs), contentType: JS },
  "/views/guide-slides.js": { body: text(viewsGuideSlidesJs), contentType: JS },
  "/views/guide-steps.js": { body: text(viewsGuideStepsJs), contentType: JS },
  "/views/invite-dialog.js": { body: text(viewsInviteDialogJs), contentType: JS },
  "/views/bun-path.js": { body: text(viewsBunPathJs), contentType: JS },
  "/views/harness.js": { body: text(viewsHarnessJs), contentType: JS },
  "/views/health.js": { body: text(viewsHealthJs), contentType: JS },
  "/views/language.js": { body: text(viewsLanguageJs), contentType: JS },
  "/views/llm.js": { body: text(viewsLlmJs), contentType: JS },
  "/views/dashboard-run.js": { body: text(viewsDashboardRunJs), contentType: JS },
  "/views/llm-pull.js": { body: text(viewsLlmPullJs), contentType: JS },
  "/views/log-format.js": { body: text(viewsLogFormatJs), contentType: JS },
  "/views/log-preview.js": { body: text(viewsLogPreviewJs), contentType: JS },
  "/views/logs-files.js": { body: text(viewsLogsFilesJs), contentType: JS },
  "/views/logs-view.js": { body: text(viewsLogsViewJs), contentType: JS },
  "/views/maintenance-state.js": { body: text(viewsMaintenanceStateJs), contentType: JS },
  "/views/memory-detail.js": { body: text(viewsMemoryDetailJs), contentType: JS },
  "/views/memory-orphans.js": { body: text(viewsMemoryOrphansJs), contentType: JS },
  "/views/memory.js": { body: text(viewsMemoryJs), contentType: JS },
  "/views/nav-sections.js": { body: text(viewsNavSectionsJs), contentType: JS },
  "/views/next-run.js": { body: text(viewsNextRunJs), contentType: JS },
  "/views/onboarding.js": { body: text(viewsOnboardingJs), contentType: JS },
  "/views/run-advice.js": { body: text(viewsRunAdviceJs), contentType: JS },
  "/views/run-history.js": { body: text(viewsRunHistoryJs), contentType: JS },
  "/views/server-tokens.js": { body: text(viewsServerTokensJs), contentType: JS },
  "/views/server-members.js": { body: text(viewsServerMembersJs), contentType: JS },
  "/views/server-shared.js": { body: text(viewsServerSharedJs), contentType: JS },
  "/views/server-teams.js": { body: text(viewsServerTeamsJs), contentType: JS },
  "/views/server.js": { body: text(viewsServerJs), contentType: JS },
  "/views/sessions-cleanup.js": { body: text(viewsSessionsCleanupJs), contentType: JS },
  "/views/sessions-list.js": { body: text(viewsSessionsListJs), contentType: JS },
  "/views/sessions.js": { body: text(viewsSessionsJs), contentType: JS },
  "/views/set-rows.js": { body: text(viewsSetRowsJs), contentType: JS },
  "/views/custom-setup-lock.js": { body: text(viewsCustomSetupLockJs), contentType: JS },
  "/views/settings-recommended.js": { body: text(viewsSettingsRecommendedJs), contentType: JS },
  "/views/settings-backup.js": { body: text(viewsSettingsBackupJs), contentType: JS },
  "/views/settings-import-undo.js": { body: text(viewsSettingsImportUndoJs), contentType: JS },
  "/views/first-setup-storage.js": { body: text(viewsFirstSetupStorageJs), contentType: JS },
  "/views/settings-database-return.js": { body: text(viewsSettingsDatabaseReturnJs), contentType: JS },
  "/views/postgres-choice.js": { body: text(viewsPostgresChoiceJs), contentType: JS },
  "/views/settings-database.js": { body: text(viewsSettingsDatabaseJs), contentType: JS },
  "/views/settings-network.js": { body: text(viewsSettingsNetworkJs), contentType: JS },
  "/views/settings-recall.js": { body: text(viewsSettingsRecallJs), contentType: JS },
  "/views/settings-sections.js": { body: text(viewsSettingsSectionsJs), contentType: JS },
  "/views/settings-summary.js": { body: text(viewsSettingsSummaryJs), contentType: JS },
  "/views/settings-reset.js": { body: text(viewsSettingsResetJs), contentType: JS },
  "/views/settings-uninstall.js": { body: text(viewsSettingsUninstallJs), contentType: JS },
  "/views/settings.js": { body: text(viewsSettingsJs), contentType: JS },
  "/views/status-rows.js": { body: text(viewsStatusRowsJs), contentType: JS },
  "/views/summarize-progress.js": { body: text(viewsSummarizeProgressJs), contentType: JS },
  "/views/update.js": { body: text(viewsUpdateJs), contentType: JS },
  "/views/worklog-modal.js": { body: text(viewsWorklogModalJs), contentType: JS },
};
