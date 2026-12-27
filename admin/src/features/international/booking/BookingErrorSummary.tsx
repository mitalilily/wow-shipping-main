import { useEffect, useRef } from "react";
export type BookingErrorItem = {
  label: string;
  message: string;
  index?: number;
  onFix?: () => void;
};
export function BookingErrorSummary({
  issues,
}: {
  issues: BookingErrorItem[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!issues.length) return;
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    ref.current?.focus({ preventScroll: true });
  }, [issues]);
  if (!issues.length) return null;
  const fix = (issue: BookingErrorItem) => {
    if (issue.onFix) return issue.onFix();
    const labels = [
      ...document.querySelectorAll<HTMLElement>("[data-field-label]"),
    ].filter((e) => e.dataset.fieldLabel === issue.label);
    const target =
      labels[issue.index || 0] ||
      document.getElementById(
        `section-${issue.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      );
    if (!target) {
      if (issue.label === "International KYC")
        document
          .querySelector<HTMLAnchorElement>(
            'a[href^="/settings/kyc?type=international"]',
          )
          ?.focus();
      return;
    }
    let parent = target.parentElement;
    while (parent) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
      parent = parent.parentElement;
    }
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    const control = target.querySelector<HTMLElement>(
      "input,select,textarea,button",
    );
    control?.focus({ preventScroll: true });
    control?.setAttribute("aria-invalid", "true");
    control?.addEventListener(
      "input",
      () => control.removeAttribute("aria-invalid"),
      { once: true },
    );
  };
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="booking-errors">
      <h2>
        Please fix{" "}
        {issues.length === 1 ? "this item" : `these ${issues.length} items`}{" "}
        before continuing
      </h2>
      <ul>
        {issues.map((issue, i) => (
          <li key={`${issue.label}-${i}`}>
            <button type="button" onClick={() => fix(issue)}>
              {issue.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
