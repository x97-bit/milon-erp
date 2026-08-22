/*
 * PageTransition: Instant page swap with ultra-subtle fade
 * No blocking animations - content appears immediately
 * Uses CSS opacity transition for a polished feel without delays
 */

import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";

interface PageTransitionProps {
  children: React.ReactNode;
}

export function PageTransition({ children }: PageTransitionProps) {
  const [location] = useLocation();
  const prevLocation = useRef(location);
  const [opacity, setOpacity] = useState(1);

  useEffect(() => {
    if (location !== prevLocation.current) {
      prevLocation.current = location;
      // Instant content swap with a micro-fade for polish
      setOpacity(0.92);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setOpacity(1);
        });
      });
    }
  }, [location]);

  return (
    <div
      style={{
        opacity,
        transition: "opacity 80ms ease-out",
        willChange: "opacity",
      }}
    >
      {children}
    </div>
  );
}
