/**
 * Roboto, the typeface MUI's default theme names in `typography.fontFamily`.
 *
 * `typeface-roboto` (unmaintained since 2019, last release 0.0.75) declared all twenty
 * faces -- 100/300/400/500/700/900, each with an italic -- in one stylesheet, so the
 * build emitted 24 font files whether or not anything rendered them. `@fontsource/roboto`
 * is its maintained successor and splits them one module per weight per subset, so what
 * ships is only what is asked for. Four weights are asked for, and they are the four the
 * default theme names: 300 (`fontWeightLight`, h1/h2), 400 (`fontWeightRegular`, body and
 * most variants), 500 (`fontWeightMedium`, h6/subtitle2/button) and 700
 * (`fontWeightBold`, `<b>` and `<strong>`). No italics -- nothing in this application
 * renders one.
 *
 * `latin-` rather than the bare `@fontsource/roboto/400.css` the MUI docs show, because
 * the bare module pulls in all eight subsets (cyrillic, greek, vietnamese and the -ext
 * variants), which is 64 font files instead of 8. Every face carries a `unicode-range`,
 * so those extra subsets would change nothing a browser downloads -- only what the build
 * emits. `typeface-roboto` was latin-only, so this is the same coverage as before: text
 * outside the latin range falls back to the next font in the stack, exactly as it did.
 * Add the `latin-ext-`/`cyrillic-` modules here if a target database ever needs them.
 */
import "@fontsource/roboto/latin-300.css";
import "@fontsource/roboto/latin-400.css";
import "@fontsource/roboto/latin-500.css";
import "@fontsource/roboto/latin-700.css";
import "../styles/index.css";

import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useState } from "react";

import { indigo, pink, red } from "@mui/material/colors";
import { ThemeProvider, createTheme } from "@mui/material/styles";

import { queryClient } from "../api/queries";
import { createAppRouter } from "../router";

/**
 * The application's MUI theme.
 *
 * Material-UI v4 had no theme here at all: no `MuiThemeProvider`, no `createMuiTheme`,
 * so every component read the library's built-in default and the only styling in the
 * tree was inline `style={{...}}` objects. This is the v5+ shape -- one place that owns
 * palette, typography and component defaults, which `@mui/x-data-grid` (batch 6) and
 * `@react-querybuilder/material` (batch 7) both read.
 *
 * It carries exactly one thing, and it is not a redesign: **the palette v4 defaulted
 * to.** MUI v5 changed the built-in default from indigo/pink to blue/purple, so an
 * upgrade with an empty theme repaints the app bar, the submit FAB, every Chip and
 * every focused text field. That is not a neutral change here, because this codebase
 * hardcodes the v4 defaults in its own components: `Navigation.js` paints the
 * feature-discovery overlays `indigo[500]` and `pink[500]`, and `DbSchema.tsx` paints
 * the selected table `indigo[100]` with an `indigo[400]` icon. Take v5's default and
 * those five call sites stop matching the chrome they were picked to match -- an indigo
 * overlay over a blue app bar, an indigo row highlight beside a purple FAB. Restoring
 * the palette keeps PostGUI looking like PostGUI and keeps that intent in one place,
 * where a later brand decision can change it once.
 *
 * The shade choices are v4's `createPalette` defaults, not eyeballed: primary from
 * `indigo` at 300/500/700, secondary from `pink` at A200/A400/A700, error from `red` at
 * 300/500/700.
 *
 * Hoisted to module scope deliberately: `createTheme()` inside `render` would build a
 * new theme object on every render and invalidate emotion's cache with it.
 */
const theme = createTheme({
  palette: {
    primary: { light: indigo[300], main: indigo[500], dark: indigo[700] },
    secondary: { light: pink.A200, main: pink.A400, dark: pink.A700 },
    error: { light: red[300], main: red[500], dark: red[700] },
  },
  /**
   * The other default v5 changed: selection controls. `Checkbox`, `Radio` and `Switch`
   * all defaulted to `color="secondary"` in v4 and to `color="primary"` in v5+, so an
   * upgrade silently turns every unmarked one from pink to indigo -- the file-format
   * radios and "Include table headers" in the download card, and the "Enable table edit
   * feature" switch. The two call sites that *do* name a colour (`RightPane`'s exact-row-
   * count checkbox asks for `primary`, `Downloads`' column picker for `secondary`) were
   * written against the v4 default and still mean what they say; an explicit prop beats
   * `defaultProps`, so they are unaffected either way.
   */
  components: {
    MuiCheckbox: { defaultProps: { color: "secondary" } },
    MuiRadio: { defaultProps: { color: "secondary" } },
    MuiSwitch: { defaultProps: { color: "secondary" } },
    /**
     * `Button`'s default colour was `"default"` in v4 -- near-black text, or a grey[300]
     * background when contained -- and is `"primary"` in v5+. v5 also deleted the value
     * `"default"`, and its replacement is `"inherit"`, which MUI renders identically
     * (Button's `containedInherit` variant is literally `grey[300]` with contrast text).
     *
     * Seven Buttons in this tree never named a colour and so were relying on that v4
     * default: RESET in the download card, REMOVE ALL in the edit card, Cancel and Reset
     * in the New Row dialog, and the two amber contained buttons in the history pane
     * (whose inline `background` would have stayed amber while the label turned white).
     * Every other Button says `color="primary"`, `"secondary"` or `"inherit"` out loud,
     * and an explicit prop wins over `defaultProps`, so none of them move.
     *
     * This is a compatibility default, not a design choice: whichever batch restyles the
     * UI deliberately should delete it and let the seven sites pick colours on purpose.
     */
    /**
     * Contrast, and the one place the v4 palette does not survive WCAG.
     *
     * `secondary.main` is `pink.A400` (#f50057), which is 4.18:1 against white -- fine as
     * a *surface* (the Submit FAB, where the pink is the background and the icon only has
     * to clear 3:1 as a graphic) and a fail as *text*. Batch 11's axe run flagged exactly
     * two places where it is text on white: the outlined row-count Chip in
     * `RightPaneChips` and the secondary text Buttons, of which the login dialog's is the
     * one a user meets first.
     *
     * The fix is `secondary.dark` -- `pink.A700`, #c51162, 5.79:1 -- which is a shade the
     * theme already declares rather than a new colour, so the two stay recognisably the
     * same pink. Changing `secondary.main` itself was the alternative and is rejected:
     * it would repaint the FAB and stop matching `Navigation.tsx`'s hardcoded `pink[500]`
     * overlays, which is the exact trap the comment above this block is about.
     *
     * Both used to be one key each, `outlinedSecondary` and `textSecondary`. MUI 9 removed
     * those. A `styleOverrides` key it does not know is a type error and nothing more: the
     * build passes and the text goes back to 4.18:1. `root.variants` matches the same two
     * props, and `src/App.test.tsx` reads the resulting colours back.
     */
    MuiChip: {
      styleOverrides: {
        root: {
          variants: [
            {
              props: { variant: "outlined", color: "secondary" },
              style: ({ theme: t }) => ({ color: t.palette.secondary.dark }),
            },
          ],
        },
      },
    },
    MuiButton: {
      defaultProps: { color: "inherit" },
      styleOverrides: {
        root: {
          variants: [
            {
              props: { variant: "text", color: "secondary" },
              style: ({ theme: t }) => ({ color: t.palette.secondary.dark }),
            },
          ],
        },
      },
    },
    /**
     * The icon column of the schema tree. MUI 9 narrowed `ListItemIcon` from 56px, which it
     * had been since v4, to 36px, and that moves every row of the left pane 20px sideways.
     * Pinned for the same reason as the rest of this object: a dependency upgrade should
     * not be what restyles the application. Delete it when somebody means to.
     */
    MuiListItemIcon: { styleOverrides: { root: { minWidth: 56 } } },
  },
});

/**
 * The application: a theme, a query cache, and a router.
 *
 * Everything that used to be here is somewhere better. The 432-line `Layout` class is
 * `Screen.tsx`; its constructor's `parseURL` -- five regular expressions run over
 * `window.location.href` before `this.state` existed -- is `src/router.tsx` and
 * `src/utils/appSearch.ts`.
 *
 * The router is built per mount rather than once at module scope. A module-scope router
 * is TanStack's documented default and it is right for an application mounted once; it
 * is wrong here, because `src/App.test.tsx` renders `<App/>` three times in one file and
 * a shared router would carry one test's location, and its subscription to `popstate`,
 * into the next.
 */
export default function App(): React.ReactElement {
  const [router] = useState(createAppRouter);

  return (
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
