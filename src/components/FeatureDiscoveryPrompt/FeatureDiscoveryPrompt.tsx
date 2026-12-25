import type React from "react";
import { Children, cloneElement, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import Circles from "./Circles";

/**
 * Adapted from https://github.com/TeamWertarbyte/material-ui-feature-discovery-prompt.
 * Modifications made to allow for multiple FDP components in a single page application.
 *
 * Batch 4 rewrote how this reaches the DOM. It used to run a *second* React renderer
 * inside itself: `componentDidMount` appended a bare `<div>` to `document.body` and
 * `renderCircle()` called `ReactDOM.render(<Circles/>, thatDiv)`, with
 * `unmountComponentAtNode` on the way out. React 18 deprecates both calls -- the console
 * carried four "ReactDOM.render is no longer supported in React 18" errors and one for
 * `unmountComponentAtNode`, one per mounted prompt. React 19 removed them outright, so
 * this file would not run at all today.
 *
 * `createPortal` is the supported way to do the same thing, and it is strictly better
 * here: the circles are part of this component's own tree, so they share its context and
 * unmount with it automatically.
 *
 * Two real bugs fell out of the rewrite:
 *
 * 1. **The portal `<div>` was never removed.** `componentWillUnmount` unmounted the React
 *    tree inside it and then set `this.portal = null` without ever calling
 *    `document.body.removeChild`. Every mount leaked one empty fixed-position div. That
 *    was invisible while the app mounted once and never unmounted; StrictMode's
 *    mount/unmount/mount made it eight divs where four were expected, which is how it was
 *    found.
 * 2. **`Circles` was rendered once and never again.** `renderCircle()` was guarded by
 *    `if (this.circles == null)`, so the child was frozen at its first props. It happened
 *    not to matter because every prop passed to it is a constant at each call site, but
 *    it meant `componentDidUpdate` re-entered a function that did nothing.
 *
 * Batch 10 typed it and dropped `propTypes`. React 19 removed `propTypes` checking from
 * the runtime, so the block that used to sit at the bottom of this file documented a
 * contract nothing enforced; `FeatureDiscoveryPromptProps` enforces it.
 *
 * Batch 16 made it a function component. The class held a ref to the `Circles` instance
 * and called `open()` and `close()` on it from `componentDidUpdate`. `open` is an
 * ordinary prop of `Circles` now, and `Circles` decides what a change of it means.
 */

/**
 * The element being featured.
 *
 * `ref` is part of the prop type because `cloneElement` is how this component attaches
 * one. Every child it is ever given -- `IconButton`, `Button`, `TextField`, `Chip` -- is
 * a MUI component that forwards its ref to the root DOM node `findDOMNode` used to walk
 * to.
 */
type FeaturedChild = React.ReactElement<{
  style?: React.CSSProperties;
  ref?: React.Ref<HTMLElement>;
}>;

export interface FeatureDiscoveryPromptProps {
  /**
   * Defines if the prompt is visible. Only a *change* opens it: a prompt mounted with
   * `open` already true stays closed. See `Circles`.
   */
  open: boolean;
  /** Fired on Escape while the prompt is open, and on any mousedown outside it. */
  onClose: () => void;
  /** The node which will be featured. */
  children: FeaturedChild;
  title: string;
  description: string;
  /** Background colour of the outer circle. */
  backgroundColor?: string;
  /** Opacity of the circle. */
  opacity?: number;
  /** Offset of the central circle in the y-direction. */
  subtractFromTopPos?: number;
  /** Left padding for the textbox. */
  customPaddingLeft?: number;
}

/** The container a prompt's portal renders into, not yet in the document. */
function createPortalContainer(): HTMLDivElement {
  const portal = document.createElement("div");
  portal.style.position = "fixed";
  portal.style.zIndex = "1";
  portal.style.top = "0";
  portal.style.left = "0";
  return portal;
}

export default function FeatureDiscoveryPrompt(
  props: FeatureDiscoveryPromptProps
): React.ReactElement {
  const {
    backgroundColor,
    children,
    customPaddingLeft,
    description,
    onClose,
    opacity,
    open,
    subtractFromTopPos,
    title,
  } = props;

  /**
   * The DOM node of the child being featured; `Circles` measures it.
   *
   * State, and the setter is the callback ref. A ref object cannot be handed to
   * `cloneElement` from a render body: `react-hooks/refs` reports that the call may read
   * it, and it reports a callback that writes one the same way. It is a fair complaint,
   * because nothing would render again when the node arrived.
   */
  const [anchor, setAnchor] = useState<Nullable<HTMLElement>>(null);

  /**
   * Created once, and attached by the effect. StrictMode calls the initialiser twice and
   * discards one result, which costs nothing because neither is in the document yet; the
   * effect's cleanup is what keeps StrictMode's second mount from leaving a second one.
   */
  const [portalContainer] = useState(createPortalContainer);
  useLayoutEffect(() => {
    document.body.appendChild(portalContainer);
    return () => {
      portalContainer.remove();
    };
  }, [portalContainer]);

  const child = Children.only(children);
  const childStyle = child.props.style;

  const featured = cloneElement(child, {
    ref: setAnchor,
    style: {
      ...childStyle,
      position:
        childStyle?.position != null && childStyle.position !== "static"
          ? childStyle.position
          : "relative",
      zIndex: open ? 2 : 1,
    },
  });

  return (
    <>
      {featured}
      {createPortal(
        <Circles
          anchor={anchor}
          backgroundColor={backgroundColor}
          customPaddingLeft={customPaddingLeft}
          description={description}
          onClose={onClose}
          opacity={opacity}
          open={open}
          subtractFromTopPos={subtractFromTopPos}
          title={title}
        />,
        portalContainer
      )}
    </>
  );
}
