// What a feature card is made of besides its text: one drawn picture built from the app's own shapes, and for a
// highlight the place "Try it" leads to. Plain data: the architecture check reads it.
const ART = {
  activityStrip: `<div class="trial-art" aria-hidden="true">
    <div class="trial-art-strip"><i></i><b></b></div>
    <span></span><span></span><span></span>
  </div>`,
  conversationSaving: `<div class="trial-art" aria-hidden="true"><svg viewBox="0 0 240 104" aria-hidden="true"><rect x="8" y="10" width="132" height="30" rx="15" fill="var(--surface)" stroke="var(--border)"/><rect x="22" y="21" width="84" height="8" rx="4" fill="var(--border)"/><rect x="52" y="48" width="132" height="30" rx="15" fill="var(--accent)"/><rect x="66" y="59" width="92" height="8" rx="4" fill="#fff" opacity=".85"/><g transform="translate(172 62)"><rect width="60" height="36" rx="10" fill="var(--surface)" stroke="var(--accent)" stroke-width="2"/><circle cx="18" cy="18" r="9" fill="none" stroke="var(--accent)" stroke-width="2.5"/><path d="M14 18l3 3 6-6" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round"/><rect x="32" y="15" width="18" height="6" rx="3" fill="var(--border)"/></g></svg></div>`,
  backup: `<div class="trial-art" aria-hidden="true"><svg viewBox="0 0 240 104" aria-hidden="true"><g transform="translate(30 14)" fill="var(--surface)" stroke="var(--border)" stroke-width="2"><path d="M0 10v56c0 7 16 12 36 12s36-5 36-12V10"/><ellipse cx="36" cy="10" rx="36" ry="10"/><path d="M0 38c0 7 16 12 36 12s36-5 36-12" fill="none"/></g><path d="M118 52h22m-8-8l8 8-8 8" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><g transform="translate(156 24)"><rect width="56" height="60" rx="12" fill="var(--surface)" stroke="var(--accent)" stroke-width="2"/><rect x="12" y="14" width="32" height="7" rx="3.5" fill="var(--accent)"/><rect x="12" y="28" width="32" height="7" rx="3.5" fill="var(--border)"/><rect x="12" y="42" width="20" height="7" rx="3.5" fill="var(--border)"/></g></svg></div>`,
  postgresql: `<div class="trial-art" aria-hidden="true"><svg viewBox="0 0 240 104" aria-hidden="true"><g transform="translate(20 22)"><rect width="66" height="60" rx="12" fill="var(--surface)" stroke="var(--border)" stroke-width="2"/><rect x="12" y="14" width="42" height="7" rx="3.5" fill="var(--border)"/><rect x="12" y="28" width="42" height="7" rx="3.5" fill="var(--border)"/><rect x="12" y="42" width="26" height="7" rx="3.5" fill="var(--border)"/></g><path d="M100 42h40m-8-7l8 7-8 7M140 66h-40m8-7l-8 7 8 7" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><g transform="translate(154 18)" fill="var(--surface)" stroke="var(--accent)" stroke-width="2"><path d="M0 10v48c0 7 15 12 33 12s33-5 33-12V10"/><ellipse cx="33" cy="10" rx="33" ry="10"/><path d="M0 34c0 7 15 12 33 12s33-5 33-12" fill="none"/></g></svg></div>`,
};

export const featureArtHtml = (id) => ART[id] ?? "";

/** Where "Try it" leads: the screen, the control to point at. */
export const HIGHLIGHT_TARGETS = {
  conversationSaving: { view: "dashboard", selector: "[data-autosave-on]" },
  backup: { view: "settings", selector: "#set-sec-backup" },
  postgresql: { view: "settings", selector: "#set-sec-database" },
};
