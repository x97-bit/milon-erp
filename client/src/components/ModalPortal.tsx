/*
 * ModalPortal: Renders children into document.body via React Portal
 * This ensures modals always appear above everything and are positioned
 * relative to the viewport, not any parent container.
 */

import { createPortal } from "react-dom";

interface ModalPortalProps {
  children: React.ReactNode;
}

export function ModalPortal({ children }: ModalPortalProps) {
  return createPortal(children, document.body);
}
