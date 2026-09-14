/**
 * Appends one `@keyframes` rule to the document, once.
 *
 * The de-duplication is batch 4's. This used to append a fresh `<style>` element on
 * every `Circles` construction, so the head accumulated two more every time a prompt
 * mounted -- harmless while the app mounted once, and immediately visible under
 * StrictMode, which mounts everything twice in development.
 */
const injected = new Set();

const injectStyle = (style) => {
  if (injected.has(style)) {
    return;
  }
  injected.add(style);

  const styleElement = document.createElement("style");
  document.head.appendChild(styleElement);

  const styleSheet = styleElement.sheet;
  styleSheet.insertRule(style, styleSheet.cssRules.length);
};

export default injectStyle;
