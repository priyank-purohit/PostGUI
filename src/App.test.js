import { render, screen } from "@testing-library/react";
import React from "react";

// Was `import App from "./App"` -- a path that has never existed. The file is
// `src/components/App.tsx`, so this test threw "Cannot find module" on every run
// since it was written, and nothing noticed because nothing ran it.
import App from "./components/App";

it("renders without crashing", () => {
  render(<App />);
});

it("renders the three-pane shell", () => {
  const { container } = render(<App />);

  // Navigation, LeftPane and RightPane all mounted.
  expect(container.querySelector(".bodyDiv")).not.toBeNull();
  expect(screen.getAllByText("Query Builder").length).toBeGreaterThan(0);
});
