import React, { Component, createRef } from "react";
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
 * contract nothing enforced; `FeatureDiscoveryPromptProps` enforces it. Still a class:
 * it owns a portal container, two refs and an imperative call into a child, and the
 * `componentDidUpdate` below is a side effect on a child instance rather than derived
 * state.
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
  /** Defines if the prompt is visible. */
  open: boolean;
  /** Fired when the prompt is visible and clicked. */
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

interface FeatureDiscoveryPromptState {
  /**
   * `null` until the portal container exists. The container can only be created in
   * `componentDidMount`, and `createPortal` needs it at render time, so the first
   * render draws the child alone and the second adds the circles.
   */
  portalContainer: Nullable<HTMLDivElement>;
}

export default class FeatureDiscoveryPrompt extends Component<
  FeatureDiscoveryPromptProps,
  FeatureDiscoveryPromptState
> {
  /** The DOM node of the child being featured; `Circles` measures it. */
  private anchorRef = createRef<HTMLElement>();
  /** The `Circles` instance, for the imperative open()/close() below. */
  private circlesRef = createRef<Circles>();
  /** The detached container this component's portal renders into. */
  private portal: Nullable<HTMLDivElement> = null;

  state: FeatureDiscoveryPromptState = { portalContainer: null };

  componentDidMount(): void {
    const portal = document.createElement("div");
    portal.style.position = "fixed";
    portal.style.zIndex = "1";
    portal.style.top = "0";
    portal.style.left = "0";
    document.body.appendChild(portal);
    this.portal = portal;
    this.setState({ portalContainer: portal });
  }

  componentWillUnmount(): void {
    if (this.portal !== null) {
      this.portal.remove();
      this.portal = null;
    }
  }

  /**
   * Was `componentWillReceiveProps`. The work here is a side effect on a child instance,
   * not derived state, so `componentDidUpdate` is the correct home for it: React's own
   * migration guidance sends `getDerivedStateFromProps` only the cases that compute
   * state, and this computes none.
   *
   * `prevProps.open` replaces the old `this.props.open`, and `this.props.open` replaces
   * `nextProps.open` -- the same comparison read from the other side of the render.
   */
  componentDidUpdate(prevProps: FeatureDiscoveryPromptProps): void {
    const circles = this.circlesRef.current;
    if (circles === null) {
      return;
    }
    if (this.props.open && !prevProps.open) {
      circles.open();
    } else if (!this.props.open && prevProps.open) {
      circles.close();
    }
  }

  render(): React.ReactElement {
    const child = React.Children.only(this.props.children);
    const { portalContainer } = this.state;
    const childStyle = child.props.style;

    const featured = React.cloneElement(child, {
      // Replaces `findDOMNode(this.props.element)` inside Circles, which React 18
      // reported twice over and React 19 removed altogether.
      ref: this.anchorRef,
      style: {
        ...childStyle,
        position:
          childStyle?.position != null && childStyle.position !== "static"
            ? childStyle.position
            : "relative",
        zIndex: this.props.open ? 2 : 1,
      },
    });

    return (
      <>
        {featured}
        {portalContainer !== null &&
          createPortal(
            <Circles
              anchorRef={this.anchorRef}
              backgroundColor={this.props.backgroundColor}
              customPaddingLeft={this.props.customPaddingLeft}
              description={this.props.description}
              onClose={this.props.onClose}
              opacity={this.props.opacity}
              ref={this.circlesRef}
              subtractFromTopPos={this.props.subtractFromTopPos}
              title={this.props.title}
            />,
            portalContainer
          )}
      </>
    );
  }
}
