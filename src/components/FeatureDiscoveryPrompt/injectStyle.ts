/**
 * Appends one `@keyframes` rule to the document, once.
 *
 * The de-duplication is batch 4's. This used to append a fresh `<style>` element on
 * every `Circles` construction, so the head accumulated two more every time a prompt
 * mounted -- harmless while the app mounted once, and immediately visible under
 * StrictMode, which mounts everything twice in development.
 */
const injected = new Set<string>();

const injectStyle = (style: string): void => {
  if (injected.has(style)) {
    return;
  }
  injected.add(style);

  const styleElement = document.createElement("style");
  document.head.appendChild(styleElement);

  // `HTMLStyleElement.sheet` is null until the element is in a document, which the
  // append above guarantees. It is still typed `CSSStyleSheet | null`, and the untyped
  // version of this file would have thrown a TypeError rather than doing nothing if that
  // ever stopped holding -- so the check is a real one, not a cast in disguise.
  const styleSheet = styleElement.sheet;
  if (styleSheet === null) {
    return;
  }
  styleSheet.insertRule(style, styleSheet.cssRules.length);
};

export default injectStyle;
