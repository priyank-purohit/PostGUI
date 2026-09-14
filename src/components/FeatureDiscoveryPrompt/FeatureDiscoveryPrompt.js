import React, { Component, createRef } from "react";
import PropTypes from "prop-types";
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
 * `unmountComponentAtNode`, one per mounted prompt.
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
 */
export default class FeatureDiscoveryPrompt extends Component {
  constructor(props) {
    super(props);

    /** The DOM node of the child being featured; `Circles` measures it. */
    this.anchorRef = createRef();
    /** The `Circles` instance, for the imperative open()/close() below. */
    this.circlesRef = createRef();
    /** The detached container this component's portal renders into. */
    this.portal = null;

    this.state = {
      /**
       * `null` until the portal container exists. The container can only be created in
       * `componentDidMount`, and `createPortal` needs it at render time, so the first
       * render draws the child alone and the second adds the circles.
       */
      portalContainer: null,
    };
  }

  componentDidMount() {
    const portal = document.createElement("div");
    portal.style.position = "fixed";
    portal.style.zIndex = 1;
    portal.style.top = 0;
    portal.style.left = 0;
    document.body.appendChild(portal);
    this.portal = portal;
    this.setState({ portalContainer: portal });
  }

  componentWillUnmount() {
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
  componentDidUpdate(prevProps) {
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

  render() {
    const child = React.Children.only(this.props.children);
    const { portalContainer } = this.state;

    const featured = React.cloneElement(child, {
      // Replaces `findDOMNode(this.props.element)` inside Circles, which React 18
      // reports twice: once as a plain deprecation and once as
      // "findDOMNode was passed an instance of FeatureDiscoveryPrompt which is inside
      // StrictMode". Every child this component is ever given -- IconButton, Button,
      // TextField, Chip -- is a Material-UI v4 component that forwards its ref to the
      // same root node findDOMNode used to walk to.
      ref: this.anchorRef,
      style: {
        ...child.props.style,
        position:
          child.props.style != null &&
          child.props.style.position != null &&
          child.props.style.position !== "static"
            ? child.props.style.position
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
              {...this.props}
              anchorRef={this.anchorRef}
              backgroundColor={this.props.backgroundColor}
              description={this.props.description}
              onClose={this.props.onClose}
              ref={this.circlesRef}
              title={this.props.title}
            />,
            portalContainer
          )}
      </>
    );
  }
}

FeatureDiscoveryPrompt.propTypes = {
  /** Defines if the prompt is visible. */
  open: PropTypes.bool.isRequired,
  /** Defines opacity of the circle. */
  opacity: PropTypes.number,
  /** Defines offset of the central circle in the y-direction. */
  subtractFromTopPos: PropTypes.number,
  /** Defines left padding for the textbox. */
  customPaddingLeft: PropTypes.number,
  /** Fired when the the prompt is visible and clicked. */
  onClose: PropTypes.func.isRequired,
  /** The node which will be featured. */
  children: PropTypes.node.isRequired,
  /** Override the inline-styles of the circles element. */
  style: PropTypes.object,
  /** Defines the title text **/
  title: PropTypes.string.isRequired,
  /** Defines the description text **/
  description: PropTypes.string.isRequired,
  /** Background colour of the outer circle. */
  backgroundColor: PropTypes.string,
};
