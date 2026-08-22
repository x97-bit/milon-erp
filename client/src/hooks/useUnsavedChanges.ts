import { useState, useCallback, useRef } from "react";

/**
 * Hook to track unsaved changes in forms and show confirmation dialog before closing.
 * 
 * Usage:
 * const { isDirty, markDirty, resetDirty, confirmClose, showDialog, handleConfirmClose, handleCancelClose } = useUnsavedChanges();
 * 
 * - Call markDirty() when user modifies any form field
 * - Call confirmClose(actualCloseFunction) when user tries to close the form
 * - If dirty, it shows dialog; if clean, it closes immediately
 * - resetDirty() after successful save
 */
export function useUnsavedChanges() {
  const [isDirty, setIsDirty] = useState(false);
  const [showDialog, setShowDialog] = useState(false);
  const closeCallbackRef = useRef<(() => void) | null>(null);

  const markDirty = useCallback(() => {
    setIsDirty(true);
  }, []);

  const resetDirty = useCallback(() => {
    setIsDirty(false);
  }, []);

  const confirmClose = useCallback((closeCallback: () => void) => {
    if (isDirty) {
      closeCallbackRef.current = closeCallback;
      setShowDialog(true);
    } else {
      closeCallback();
    }
  }, [isDirty]);

  const handleConfirmClose = useCallback(() => {
    setShowDialog(false);
    setIsDirty(false);
    if (closeCallbackRef.current) {
      closeCallbackRef.current();
      closeCallbackRef.current = null;
    }
  }, []);

  const handleCancelClose = useCallback(() => {
    setShowDialog(false);
    closeCallbackRef.current = null;
  }, []);

  return {
    isDirty,
    markDirty,
    resetDirty,
    confirmClose,
    showDialog,
    handleConfirmClose,
    handleCancelClose,
  };
}
