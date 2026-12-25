import Typography from "@mui/material/Typography";
import type React from "react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useInsertionEffect,
  useLayoutEffect,
  useReducer,
  useRef,
} from "react";

import injectStyle from "./injectStyle";

/**
 * The circles, the pulse and the caption of a feature-discovery prompt.
 *
 * A class until batch 16, because the parent called `open()` and `close()` on it through a
 * ref. `open` is a prop now, and the layout effect below turns a change of it into the
 * same two transitions. What is left is measuring: this component draws around a node it
 * does not own, so it reads that node's position from the DOM and keeps it in state. Each
 * measurement is a `dispatch`, three of them from effects. `react-hooks/set-state-in-effect`
 * does not recognise a reducer's `dispatch`, so a clean lint says nothing about these;
 * reading layout from outside React is what the rule's own documentation allows.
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
  /** The DOM node being featured, or `null` until it has mounted. */
  anchor: Nullable<HTMLElement>;
  /**
   * Whether the prompt should be open. **Only a change acts**: mounted with `open` already
   * true, the prompt stays closed until `open` goes false and true again. `Navigation`
   * depends on it: its login prompt asks to be open from the first render, and must not
   * greet every visitor.
   */
  open: boolean;
  /** Fired on Escape while the prompt is open, and on any mousedown outside it. */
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
  /**
   * `window.innerWidth` at the last measurement. The class read it off `window` while
   * rendering. A compiled component re-reads nothing until its props or state change, so
   * the width has to be one of those.
   */
  viewportWidth: number;
}

/** What the window looked like when something was measured. */
interface Viewport {
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
}

type CirclesAction =
  /** The featured node has mounted. */
  | { type: "anchored"; anchor: AnchorPosition }
  /** The window was resized or scrolled. `anchor` is `null` while closed. */
  | {
      type: "resized";
      viewport: Viewport;
      anchor: Nullable<AnchorPosition>;
    }
  /** The 50 ms poll that follows the anchor while the prompt is open. */
  | { type: "polled"; anchor: AnchorPosition }
  | { type: "opened"; viewport: Viewport; anchor: AnchorPosition }
  | { type: "closed"; anchor: AnchorPosition };

function currentViewport(): Viewport {
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
  };
}

/**
 * Where the caption goes, given the window.
 *
 * Both answers come from `state.pos`, which is the position *before* the measurement being
 * taken, so they lag the anchor by one. The class did the same by accident: it read
 * `this.state.pos` just after queueing a `setState({ pos })` that had not been applied.
 * `FeatureDiscoveryPrompt.test.tsx` pins it, because using the new position would move the
 * captions.
 */
function placed(state: CirclesState, viewport: Viewport): CirclesState {
  const vw = viewport.innerWidth * viewport.devicePixelRatio;
  const vh = viewport.innerHeight * viewport.devicePixelRatio;
  return {
    ...state,
    drawTextAboveCenter: vh / 2 / state.pos.top < 1.0,
    //Todo: check the other side
    minimalDistanceToViewport: vw - (state.pos.left + state.pos.width / 2),
    viewportWidth: viewport.innerWidth,
  };
}

/** Follows the anchor, only while open and only if it has moved. */
function followed(
  state: CirclesState,
  anchor: Nullable<AnchorPosition>
): CirclesState {
  if (
    !state.open ||
    anchor === null ||
    (anchor.top === state.pos.top && anchor.left === state.pos.left)
  ) {
    return state;
  }
  return { ...state, pos: anchor };
}

function circlesReducer(
  state: CirclesState,
  action: CirclesAction
): CirclesState {
  switch (action.type) {
    case "anchored":
      return { ...state, pos: action.anchor };
    case "resized":
      return {
        ...placed(state, action.viewport),
        pos: followed(state, action.anchor).pos,
      };
    case "polled":
      return followed(state, action.anchor);
    case "opened":
      return {
        ...placed(state, action.viewport),
        pos: action.anchor,
        open: true,
      };
    case "closed":
      return { ...state, pos: action.anchor, open: false };
  }
}

function initialState(): CirclesState {
  const viewport = currentViewport();
  return placed(
    {
      pos: { top: 1, right: 1, bottom: 1, left: 1, width: 1 },
      open: false,
      drawTextAboveCenter: false,
      minimalDistanceToViewport: 0,
      viewportWidth: viewport.innerWidth,
    },
    viewport
  );
}

const KEYFRAMES = [
  `
    @keyframes innerPulse {
      0%      { transform: scale(1.0); }
      100%    { transform: scale(1.1); }
    }`,
  `
    @keyframes outerPulse {
      0%      { transform: scale(1.0); opacity: 0.9 }
      100%    { transform: scale(2.0); opacity: 0.0 }
    }`,
];

/** How often an open prompt checks whether the node it features has moved. */
const FOLLOW_MS = 50;

function stylesFor(
  props: CirclesProps,
  state: CirclesState
): Record<string, React.CSSProperties> {
  const { backgroundColor } = props;
  const { pos, open, drawTextAboveCenter, minimalDistanceToViewport } = state;
  const circleSize = pos.width + 40;
  const outerCircleSize = Math.min(state.viewportWidth, 900);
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
      // `tabIndex={-1}` makes this node focusable while the prompt is open, so a click
      // on the circle focuses it. It is a container, not a control, and the focus ring
      // would draw a rectangle round a region nobody can interact with.
      outline: "none",
    },
    circles: {
      position: "absolute",
      top: pos.top - (props.subtractFromTopPos ?? 20),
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
      opacity: open ? props.opacity : 0,
    },
    textBox: {
      fontFamily: "Roboto",
      position: "relative",
      zIndex: 25000,
      paddingLeft: textBoxPaddingAtCircle * (props.customPaddingLeft ?? 1),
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
 * Batch 10 handed this component to batch 11 as an accessibility problem: a large overlay
 * with no `role`, no name, and no focus management. What each of those turned into:
 *
 * 1. **When closed, it is not read.** The caption is only `opacity: 0` and
 *    `pointerEvents: none`, both of which a screen reader ignores, so the three prompts
 *    `Navigation` mounts used to put "Welcome to PostGUI", "Search Tables and Columns" and
 *    "Private Database" permanently into the document -- three of the eight headings axe
 *    found on the landing route. `aria-hidden` when closed removes them.
 * 2. **When open, it has a name.** `role="dialog"` with `aria-labelledby` and
 *    `aria-describedby` pointing at the title and the description makes the overlay
 *    announce as what it is.
 * 3. **Opening does not move focus. Closing gives focus back** to whatever had it when the
 *    prompt opened, if that is still in the document.
 *
 * Batch 11 wrote here that opening moves focus into the overlay, and the class did call
 * `focus()` on this node. It never worked: the call ran in the commit that *asked* for
 * `tabIndex={-1}`, before the node had it, and focusing a node that is not focusable does
 * nothing. Batch 16 measured that on the class, in jsdom and in Chromium, kept what
 * happens and dropped the call. Making it work would be a regression for the search
 * prompt, which opens from the search field's own debounced handler: 350 ms into typing,
 * the rest of the word would go nowhere.
 *
 * **It is deliberately not `aria-modal` and there is no focus trap.** `Navigation` mounts
 * three of these and `RightPaneChips` two more; several can be open at once, and
 * `aria-modal="true"` on one of several concurrent overlays tells a screen reader the rest
 * of the page does not exist, which would be a lie. A trap would be worse: the overlay has
 * no focusable content and no close button, so a keyboard user would have nowhere to go
 * but Escape.
 */
export default function Circles(props: CirclesProps): React.ReactElement {
  const { anchor, description, onClose, title } = props;
  /** What the parent asks for. `state.open` is what is on screen. */
  const wanted = props.open;

  const [state, dispatch] = useReducer(circlesReducer, undefined, initialState);
  const { open } = state;

  /** The prompt's own root node, so a click inside it is not a click outside it. */
  const nodeRef = useRef<HTMLDivElement>(null);
  /** What had focus when this prompt opened, so closing can give it back. */
  const returnFocusTo = useRef<Nullable<HTMLElement>>(null);
  /** The `open` prop last acted on. Seeded with the first one, which does not act. */
  const handledOpen = useRef(wanted);

  /** Distinguishes the `aria-labelledby` targets of the several prompts mounted at once. */
  const promptId = useId();
  const titleId = `${promptId}-title`;
  const descriptionId = `${promptId}-description`;

  useInsertionEffect(() => {
    for (const rule of KEYFRAMES) {
      injectStyle(rule);
    }
  }, []);

  useLayoutEffect(() => {
    if (anchor !== null) {
      dispatch({ type: "anchored", anchor: anchor.getBoundingClientRect() });
    }
  }, [anchor]);

  useLayoutEffect(() => {
    if (wanted === handledOpen.current) {
      return;
    }
    handledOpen.current = wanted;

    if (wanted) {
      if (anchor !== null) {
        dispatch({
          type: "opened",
          viewport: currentViewport(),
          anchor: anchor.getBoundingClientRect(),
        });
      }
      returnFocusTo.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      return;
    }

    if (anchor !== null) {
      dispatch({ type: "closed", anchor: anchor.getBoundingClientRect() });
    }
    const returnTo = returnFocusTo.current;
    returnFocusTo.current = null;
    if (returnTo !== null && document.body.contains(returnTo)) {
      returnTo.focus();
    }
  }, [wanted, anchor]);

  const onResize = useEffectEvent((): void => {
    dispatch({
      type: "resized",
      viewport: currentViewport(),
      anchor: open && anchor !== null ? anchor.getBoundingClientRect() : null,
    });
  });

  /**
   * Escape dismisses the prompt.
   *
   * Until batch 11 the only way past one of these overlays was a mouse click somewhere
   * outside it (`onMouseDown` below). A keyboard user had no dismissal at all: the prompt
   * paints a 900 px circle at 95% opacity over the control it is describing, and nothing
   * on the keyboard made it go away. Escape is the expected key for a dismissible overlay
   * and it is what `Dialog` uses everywhere else in this application.
   */
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      onClose();
    }
  });

  /**
   * A mousedown outside asks to close, **whether or not the prompt is open**. The login
   * prompt relies on it: it is wanted from the first render and does not show, and the
   * first click anywhere is what records it as dismissed.
   */
  const onMouseDown = useEffectEvent((event: MouseEvent): void => {
    const node = nodeRef.current;
    if (node === null) {
      return;
    }
    // `event.target` is an `EventTarget`, and `Node.contains` wants a `Node`. The
    // `instanceof` is the check the untyped version skipped: a click whose target is
    // not a node (which is what a synthetic or cross-document event gives) used to
    // reach `contains` and throw.
    if (!(event.target instanceof Node) || !node.contains(event.target)) {
      onClose();
    }
  });

  // Subscribed once. The three handlers are effect events, so each call reads the props
  // and state of the latest commit, as the class read `this.props` and `this.state`.
  useEffect(() => {
    const handleResize = (): void => {
      onResize();
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      onKeyDown(event);
    };
    const handleMouseDown = (event: MouseEvent): void => {
      onMouseDown(event);
    };
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleResize);
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleResize);
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!open || anchor === null) {
      return;
    }
    const interval = setInterval(() => {
      dispatch({ type: "polled", anchor: anchor.getBoundingClientRect() });
    }, FOLLOW_MS);
    return () => {
      clearInterval(interval);
    };
  }, [open, anchor]);

  const styles = stylesFor(props, state);

  return (
    <div
      ref={nodeRef}
      style={styles.root}
      // See the note above the component for all five of these.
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
              {title}
            </Typography>
            <br />
            <Typography
              id={descriptionId}
              variant="body1"
              style={{ color: "white" }}
            >
              {description}
            </Typography>
          </div>
        </div>
        <div style={styles.pulseInnerCircle} />
        <div style={styles.pulseOuterCircle} />
      </div>
    </div>
  );
}
