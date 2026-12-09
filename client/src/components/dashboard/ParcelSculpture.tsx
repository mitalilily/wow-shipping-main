import { useEffect, useRef, useState } from "react";
import { Pause, Play, Move3D, MapPin, Check } from "lucide-react";

/** A progressive 3D illustration. The CSS parcel remains when WebGL is unavailable. */
export function ParcelSculpture() {
  const host = useRef<HTMLDivElement>(null);
  const paused = useRef(false);
  const [isPaused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let disposed = false;
    let stop = () => {};
    void import("./parcelScene").then(async ({ mountParcelScene }) => {
      if (disposed || !host.current) return;
      try {
        const cleanup = mountParcelScene(host.current, () => paused.current);
        if (disposed) cleanup();
        else { stop = cleanup; setReady(true); }
      } catch { /* The dimensional CSS illustration is the static fallback. */ }
    }).catch(() => {});
    return () => { disposed = true; stop(); };
  }, []);
  return <div className="studio-sculpture">
    <div className="studio-sculpture-orbit" aria-hidden="true" />
    <div className={`studio-parcel-fallback ${ready ? "is-hidden" : ""}`} aria-hidden="true"><div className="studio-css-parcel"><span className="parcel-face parcel-front"><i /><b>WOW</b></span><span className="parcel-face parcel-side"/><span className="parcel-face parcel-top"/></div><div className="studio-parcel-pedestal"/></div>
    <div className="studio-parcel-canvas" ref={host} aria-hidden="true" />
    <div className="studio-parcel-chip studio-parcel-chip-location"><span><MapPin size={17}/></span><div>From you.<strong>To anywhere.</strong></div></div>
    <div className="studio-parcel-chip studio-parcel-chip-promise"><span><Check size={16}/></span><div>Small parcel.<strong>Big possibilities.</strong></div></div>
    <div className="studio-sculpture-controls"><span><Move3D size={13}/>{ready ? "Move your cursor to explore" : "A little perspective"}</span>{ready && <button type="button" aria-label={isPaused ? "Play 3D parcel animation" : "Pause 3D parcel animation"} aria-pressed={isPaused} onClick={()=>{paused.current=!isPaused;setPaused(!isPaused);}}>{isPaused ? <Play size={13}/> : <Pause size={13}/>}</button>}</div>
  </div>;
}
