import { useState } from "react";
import { BarChart3, CreditCard, Package, Users, Wrench } from "lucide-react";
import "@/styles/landing-rosette.css";

const rosetteIcons = [Wrench, Package, BarChart3, CreditCard, Users] as const;

/** Visual feedback only: no navigation, no form interaction, no scroll cancellation. */
export function RosetteArc() {
  const [pressed, setPressed] = useState<number | null>(null);
  const release = () => setPressed(null);

  return (
    <>
      <div className="xm-arc" aria-hidden="true" />
      {rosetteIcons.map((Icon, index) => (
        <span
          className="xm-petal"
          key={index}
          aria-hidden="true"
          data-pressed={pressed === index || undefined}
          onPointerDown={event => {
            if (event.isPrimary && event.pointerType !== "mouse") setPressed(index);
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onPointerLeave={release}
        >
          <i className="xm-face"><Icon /></i>
        </span>
      ))}
    </>
  );
}
