import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import "./shipping-journey.css";
const chapters = [
  ["Packed with care", "Every great journey starts with a parcel."],
  ["On the road", "Collected and moving through the city."],
  ["Across the ocean", "Connecting businesses beyond borders."],
  ["Above and beyond", "Taking your parcel to its next destination."],
  ["Right at your doorstep", "A small parcel. A promise delivered."],
];
export function ShippingScene({ compact = false }: { compact?: boolean }) {
  const host = useRef<HTMLDivElement>(null),
    stage = useRef(0);
  const [index, setIndex] = useState(0),
    [paused, setPaused] = useState(false),
    [fallback, setFallback] = useState(false);
  stage.current = index;
  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % chapters.length);
    }, 5400);
    return () => clearInterval(timer);
  }, [paused]);
  useEffect(() => {
    let disposed = false,
      cleanup = () => {};
    void import("./shippingJourneyScene").then(async (module) => {
      if (disposed || !host.current) return;
      try {
        const stop = await module.mountShippingJourney(
          host.current,
          () => stage.current,
        );
        if (disposed) stop();
        else cleanup = stop;
      } catch {
        if (!disposed) setFallback(true);
      }
    });
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);
  return (
    <div
      className={`wow-shipping-scene shipping-journey journey-stage-${index} ${compact ? "wow-scene-compact" : ""}`}
      aria-label="An animated shipping journey, from parcel to doorstep"
    >
      <div className="journey-atmosphere" aria-hidden="true" />
      <div className="journey-canvas" ref={host} aria-hidden="true" />
      {fallback && (
        <div className="journey-static" aria-hidden="true">
          {["▣", "↗", "≈", "✈", "✓"][index]}
        </div>
      )}
      {!compact && (
        <>
          <div className="journey-caption">
            <span>THE WOW JOURNEY · 0{index + 1} / 05</span>
            <strong>{chapters[index][0]}</strong>
            <p>{chapters[index][1]}</p>
          </div>
          <div className="journey-controls">
            <div className="journey-chapters">
              {chapters.map((chapter, i) => (
                <button
                  key={chapter[0]}
                  type="button"
                  aria-label={`Show ${chapter[0]}`}
                  aria-pressed={index === i}
                  onClick={() => {
                    setIndex(i);
                    setPaused(true);
                  }}
                  className={index === i ? "active" : ""}
                >
                  <span />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="journey-play"
              aria-label={
                paused ? "Play shipping journey" : "Pause shipping journey"
              }
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
          </div>
        </>
      )}
      {compact && (
        <span className="journey-mini-caption">{chapters[index][0]}</span>
      )}
    </div>
  );
}
