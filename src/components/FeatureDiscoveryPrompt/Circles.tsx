import Typography from "@mui/material/Typography";
import React, { Component } from "react";

import injectStyle from "./injectStyle";

/**
 * The circles, the pulse and the caption of a feature-discovery prompt.
 *
 * Still a class. The parent reaches in and calls `open()` and `close()` through a ref,
 * this component polls its anchor's position on an interval, and it listens on three
 * window events -- three imperative jobs a function component would have to re-express
 * through `useImperativeHandle` for no gain in a component nothing else consumes. The
 * React Compiler skips it, as it skips every class; see report/batches/10-close-types.md.
 *
 * `propTypes` is gone rather than ported. React 19 removed `propTypes` checking from the
 * runtime entirely, so the block at the bottom of `Circles.js` was documentation that
 * looked like enforcement; the interface below is the enforcement.
 */

/** The part of a `DOMRect` this component measures. */
interface AnchorPosition {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
}

export interface CirclesProps {
  /** Ref to the DOM node being featured. Replaces a `findDOMNode` walk. */
  anchorRef: React.RefObject<Nullable<HTMLElement>>;
  /** Fired when the prompt is visible and something outside it is clicked. */
  onClose: () => void;
  title: string;
  description: string;
  /** Background colour of the outer circle. */
  backgroundColor?: string;
  /** Opacity of the outer circle when open. */
  opacity?: number;
  /** Offset of the central circle in the y-direction. */
  subtractFromTopPos?: number;
  /** Left padding multiplier for the textbox. */
  customPaddingLeft?: number;
}

interface CirclesState {
  pos: AnchorPosition;
  open: boolean;
  drawTextAboveCenter: boolean;
  minimalDistanceToViewport: number;
}

/** Distinguishes the `aria-labelledby` targets of the several prompts mounted at once. */
let nextPromptId = 0;

export default class Circles extends Component<CirclesProps, CirclesState> {
  /** The prompt's own root node, so a click inside it is not a click outside it. */
  private node: Nullable<HTMLDivElement> = null;
  /** Unique per instance; `aria-labelledby` and `aria-describedby` point at it. */
  private readonly promptId = `fdp-${String(nextPromptId++)}`;
  /** What had focus when this prompt opened, so closing can give it back. */
  private returnFocusTo: Nullable<HTMLElement> = null;
  /** The node being featured, read once from `props.anchorRef` on mount. */
  private content: Nullable<HTMLElement> = null;
  private updateInterval: Nullable<ReturnType<typeof setInterval>> = null;

  constructor(props: CirclesProps) {
    super(props);
    injectStyle(`
    @keyframes innerPulse {
      0%      { transform: scale(1.0); }
      100%    { transform: scale(1.1); }
    }`);

    injectStyle(`
    @keyframes outerPulse {
      0%      { transform: scale(1.0); opacity: 0.9 }
      100%    { transform: scale(2.0); opacity: 0.0 }
    }`);

    this.state = {
      pos: { top: 1, right: 1, bottom: 1, left: 1, width: 1 },
      /**
       * The three fields below were left undefined by the 2019 constructor and only
       * filled in by `onResize`, which first runs in `componentDidMount` -- so the very
       * first render computed `Math.min(undefined, ...)` and rendered a caption box of
       * `NaN` width, collapsed to 0 by the `textBoxWidth ? textBoxWidth : 0` below. That
       * render is invisible (`opacity: 0`, `pointerEvents: none`, because `open` was
       * also undefined), which is why it never showed. They are initialised here because
       * `strict` will not let them be optional for no reason.
       */
      open: false,
      drawTextAboveCenter: false,
      minimalDistanceToViewport: 0,
    };
  }

  private handleResize = (): void => {
    this.onResize();
  };

  /**
   * Escape dismisses the prompt.
   *
   * Until batch 11 the only way past one of these overlays was a mouse click somewhere
   * outside it (`handleClick` below). A keyboard user had no dismissal at all: the prompt
   * paints a 900 px circle at 95% opacity over the control it is describing, and nothing
   * on the keyboard made it go away. Escape is the expected key for a dismissible overlay
   * and it is what `Dialog` uses everywhere else in this application.
   */
  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.state.open) {
      event.stopPropagation();
      this.props.onClose();
    }
  };

  private handleClick = (event: MouseEvent): void => {
    if (this.node === null) {
      return;
    }
    // `event.target` is an `EventTarget`, and `Node.contains` wants a `Node`. The
    // `instanceof` is the check the untyped version skipped: a click whose target is
    // not a node (which is what a synthetic or cross-document event gives) used to
    // reach `contains` and throw.
    if (!(event.target instanceof Node) || !this.node.contains(event.target)) {
      this.props.onClose();
    }
  };

  private onResize(): void {
    this.getComponentPosition();
    const vw = window.innerWidth * window.devicePixelRatio;
    const vh = window.innerHeight * window.devicePixelRatio;
    const drawTextAboveCenter = vh / 2 / this.state.pos.top < 1.0;
    //Todo: check the other side
    const minimalDistanceToViewport =
      vw - (this.state.pos.left + this.state.pos.width / 2);
    this.setState({
      drawTextAboveCenter,
      minimalDistanceToViewport,
    });
  }

  /**
   * `drawTextLeftOfCenter` was computed here, stored in state and read by nothing: the
   * one line that used it -- a `marginLeft` on the caption box -- has been commented out
   * since 2019. Dropped rather than carried, since `noUnusedLocals` and the linter both
   * object to computing a value nobody reads.
   */
  private getStyles(): Record<string, React.CSSProperties> {
    const { backgroundColor } = this.props;
    const { pos, open, drawTextAboveCenter, minimalDistanceToViewport } =
      this.state;
    const circleSize = pos.width + 40;
    const outerCircleSize = Math.min(window.innerWidth, 900);
    const textBoxHeight = 100;
    const textBoxPaddingAtCircle = 900 * (1 / outerCircleSize) * 50;
    const textBoxPadding = 20;
    const textBoxWidth =
      outerCircleSize / 2 +
      Math.min(minimalDistanceToViewport, outerCircleSize / 2) -
      (textBoxPaddingAtCircle + textBoxPadding);

    return {
      root: {
        zIndex: 1000,
        // `open()` focuses this node so that Escape reaches it and so that a keyboard
        // user's next action applies to what is on screen. It is a container, not a
        // control, so the focus ring would draw a rectangle round a region nobody can
        // interact with -- the visible indicator is the 900 px circle itself.
        outline: "none",
      },
      circles: {
        position: "absolute",
        top: pos.top - (this.props.subtractFromTopPos ?? 20),
        left: pos.left - 20,
        opacity: open ? 1 : 0,
        pointerEvents: open ? "inherit" : "none",
      },
      pulseInnerCircle: {
        position: "absolute",
        transformOrigin: "center center",
        height: `${String(circleSize)}px`,
        width: `${String(circleSize)}px`,
        borderRadius: "50%",
        backgroundColor: "white",
        animation: open
          ? "innerPulse 872ms 1.2s cubic-bezier(0.4, 0, 0.2, 1) alternate infinite"
          : undefined,
        transform: open ? "scale(1)" : "scale(0)",
        transition: "transform 225ms cubic-bezier(0.4, 0, 0.2, 1)",
      },
      pulseOuterCircle: {
        position: "absolute",
        transformOrigin: "center center",
        height: `${String(circleSize)}px`,
        width: `${String(circleSize)}px`,
        borderRadius: "50%",
        backgroundColor: "white",
        opacity: 0,
        animation: open
          ? "outerPulse 1744ms 1.2s cubic-bezier(0.4, 0, 0.2, 1) infinite"
          : undefined,
      },
      outerCircle: {
        position: "absolute",
        transformOrigin: "center center",
        transform: open ? "scale(1.0)" : "scale(0.8)",
        transition:
          "transform 225ms cubic-bezier(0.4, 0, 0.2, 1), opacity 225ms cubic-bezier(0.4, 0, 0.2, 1)",
        marginTop: `-${String(outerCircleSize / 2 - circleSize / 2)}px`,
        marginLeft: `-${String(outerCircleSize / 2 - circleSize / 2)}px`,
        height: `${String(outerCircleSize)}px`,
        width: `${String(outerCircleSize)}px`,
        borderRadius: "50%",
        backgroundColor,
        opacity: open ? this.props.opacity : 0,
      },
      textBox: {
        fontFamily: "Roboto",
        position: "relative",
        zIndex: 25000,
        paddingLeft:
          textBoxPaddingAtCircle * (this.props.customPaddingLeft ?? 1),
        paddingRight: textBoxPadding,
        width: textBoxWidth ? textBoxWidth : 0,
        height: textBoxHeight,
        marginTop: drawTextAboveCenter
          ? outerCircleSize / 2 - circleSize / 2 - textBoxHeight - 20
          : outerCircleSize / 2 + circleSize / 2 + 20,
        color: "white",
        fontSize: "16pt",
      },
    };
  }

  /**
   * ## Focus, and why this is a `role="dialog"` that does not trap
   *
   * Batch 10 handed this component to batch 11 as an accessibility problem: a large
   * overlay with no `role`, no name, and no focus management. Three things are wrong with
   * that and they have different answers.
   *
   * 1. **When closed, it is still read.** The caption is only `opacity: 0` and
   *    `pointerEvents: none`, both of which a screen reader ignores, so the three prompts
   *    `Navigation` mounts put "Welcome to PostGUI", "Search Tables and Columns" and
   *    "Private Database" permanently into the document -- they are three of the eight
   *    headings axe found on the landing route. `aria-hidden` when closed removes them.
   * 2. **When open, it is anonymous.** `role="dialog"` with `aria-labelledby` and
   *    `aria-describedby` pointing at the title and the description makes the overlay
   *    announce as what it is.
   * 3. **When open, focus stays behind it.** The prompt opens by itself, over the control
   *    it describes, and it covers that control. Focus moves to the overlay so that the
   *    next thing a keyboard user does applies to the thing on screen, and `close()` puts
   *    it back where it came from.
   *
   * **It is deliberately not `aria-modal` and there is no focus trap.** `Navigation`
   * mounts three of these and `RightPaneChips` two more; several can be open at once, and
   * `aria-modal="true"` on one of several concurrent overlays tells a screen reader the
   * rest of the page does not exist, which would be a lie. A trap would be worse: the
   * overlay has no focusable content and no close button, so trapping focus inside it
   * would leave a keyboard user with nowhere to go but Escape -- which works, but being
   * unable to Tab away from a hint is not an improvement on being unable to dismiss it.
   * Escape, a named region, and a returned focus are the honest set.
   */
  close(): void {
    if (this.content !== null) {
      this.setState({ pos: this.content.getBoundingClientRect(), open: false });
    }
    const returnTo = this.returnFocusTo;
    this.returnFocusTo = null;
    if (returnTo !== null && document.body.contains(returnTo)) {
      returnTo.focus();
    }
  }

  open(): void {
    if (this.content !== null) {
      this.handleResize();
      this.setState({ pos: this.content.getBoundingClientRect(), open: true });
    }
    this.returnFocusTo =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.node?.focus();
  }

  componentDidMount(): void {
    this.handleResize();
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("scroll", this.handleResize);
    window.addEventListener("mousedown", this.handleClick, false);
    window.addEventListener("keydown", this.handleKeyDown, false);
    // Was `findDOMNode(this.props.element)`, where `element` was the whole
    // FeatureDiscoveryPrompt instance. React 18 deprecates findDOMNode and reports it
    // twice over inside StrictMode; React 19 removed it outright. The parent hands down
    // a ref to the exact node findDOMNode used to walk to. See FeatureDiscoveryPrompt.tsx.
    this.content = this.props.anchorRef.current;
    if (this.content === null) {
      return;
    }
    this.setState({ pos: this.content.getBoundingClientRect() });
    this.updateInterval = setInterval(() => {
      this.getComponentPosition();
    }, 50);
  }

  private getComponentPosition(): void {
    if (this.state.open && this.content !== null) {
      const pos = this.content.getBoundingClientRect();
      if (pos.top !== this.state.pos.top || pos.left !== this.state.pos.left) {
        this.setState({ pos });
      }
    }
  }

  componentWillUnmount(): void {
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("scroll", this.handleResize);
    window.removeEventListener("mousedown", this.handleClick, false);
    window.removeEventListener("keydown", this.handleKeyDown, false);
    if (this.updateInterval !== null) {
      clearInterval(this.updateInterval);
      this.updateInterval = null;
    }
    this.content = null;
  }

  render(): React.ReactElement {
    const styles = this.getStyles();

    const { open } = this.state;
    const titleId = `${this.promptId}-title`;
    const descriptionId = `${this.promptId}-description`;

    return (
      <div
        ref={(node) => {
          // A block body, not `(node) => (this.node = node)`. React 19 treats a value
          // returned from a ref callback as the ref's *cleanup function*, so the old
          // spelling handed React an HTMLElement where it expects a function.
          this.node = node;
        }}
        style={styles.root}
        // See the note on open()/close() for all four of these.
        role={open ? "dialog" : undefined}
        aria-labelledby={open ? titleId : undefined}
        aria-describedby={open ? descriptionId : undefined}
        aria-hidden={open ? undefined : true}
        tabIndex={open ? -1 : undefined}
      >
        <div style={styles.circles}>
          <div style={styles.outerCircle}>
            <div style={styles.textBox}>
              <Typography
                id={titleId}
                variant="h6"
                component="h2"
                style={{ color: "white" }}
              >
                {this.props.title}
              </Typography>
              <br />
              <Typography
                id={descriptionId}
                variant="body1"
                style={{ color: "white" }}
              >
                {this.props.description}
              </Typography>
            </div>
          </div>
          <div style={styles.pulseInnerCircle} />
          <div style={styles.pulseOuterCircle} />
        </div>
      </div>
    );
  }
}
