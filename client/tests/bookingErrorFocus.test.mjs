import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

test("typing in a field keeps focus while the same validation errors rerender", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLDetailsElement: dom.window.HTMLDetailsElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { act } = React;
  const { BookingErrorSummary } = await import("../src/components/common/BookingErrorSummary.tsx");
  const root = createRoot(document.getElementById("root"));
  const issue = { label: "ZIP", message: "Enter a valid ZIP" };
  const render = async (value, errors) => act(async () => {
    root.render(React.createElement(React.Fragment, null,
      React.createElement(BookingErrorSummary, { issues: errors }),
      React.createElement("input", { "aria-label": "ZIP", value, readOnly: true }),
    ));
  });
  try {
    await render("", [issue]);
    const input = document.querySelector("input");
    input.focus();
    for (const value of ["2", "20", "200", "2000"]) {
      await render(value, [{ ...issue }]);
      assert.equal(document.activeElement, input, `focus moved after ${value}`);
    }
    await render("2000", [{ label: "City", message: "Enter a city" }]);
    assert.equal(document.activeElement?.className, "booking-errors", "new error content should receive focus");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
