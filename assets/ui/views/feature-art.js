// One drawn picture per trial feature, built from the app's own shapes.
const ART = {
  activityStrip: `<div class="trial-art" aria-hidden="true">
    <div class="trial-art-strip"><i></i><b></b></div>
    <span></span><span></span><span></span>
  </div>`,
};

export const featureArtHtml = (id) => ART[id] ?? "";
