/*
 * DESIGN: Milon - Apple-Inspired Elegant Theme
 * Business settings hook for invoice customization
 * Uses tRPC to persist settings in the cloud database
 */

import { useState, useEffect, useCallback } from "react";
import { trpc } from "@/lib/trpc";

export interface BusinessSettings {
  storeNameArabic: string;
  storeNameEnglish: string;
  businessName: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  logoUrl: string;
  storeNumber: string;
}

const defaultSettings: BusinessSettings = {
  storeNameArabic: "",
  storeNameEnglish: "",
  businessName: "",
  tagline: "Track your phone sales",
  address: "",
  phone: "",
  email: "",
  website: "",
  logoUrl: "",
  storeNumber: "",
};

export function useBusinessSettings() {
  const [settings, setSettings] = useState<BusinessSettings>(defaultSettings);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const utils = trpc.useUtils();

  // Fetch settings from database
  const { data: dbSettings, isLoading, isError, isFetching, refetch } = trpc.settings.getStoreSettings.useQuery(undefined, {
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  // Mutation to save settings
  const saveSettingsMutation = trpc.settings.setMultiple.useMutation({
    onSuccess: () => {
      utils.settings.getStoreSettings.invalidate();
    },
  });

  // Update local state when database settings are loaded
  useEffect(() => {
    if (dbSettings && !isLoading && !isError) {
      setSettings({
        ...defaultSettings,
        storeNameArabic: dbSettings.storeNameArabic || defaultSettings.storeNameArabic,
        storeNameEnglish: dbSettings.storeNameEnglish || defaultSettings.storeNameEnglish,
        phone: dbSettings.storePhone || defaultSettings.phone,
        email: dbSettings.storeEmail || defaultSettings.email,
        address: dbSettings.storeAddress || defaultSettings.address,
        tagline: dbSettings.storeTagline || defaultSettings.tagline,
        // Keep the stored value in the editable draft; resolve only at display/export boundaries.
        logoUrl: dbSettings.storeLogoUrl || "",
        businessName: dbSettings.storeNameEnglish || defaultSettings.businessName,
        storeNumber: dbSettings.storeNumber || defaultSettings.storeNumber,
      });
      setIsLoaded(true);
    }
  }, [dbSettings, isLoading, isError]);

  // Save settings to database
  const saveSettings = useCallback(async (newSettings: BusinessSettings) => {
    // Loading completion is not evidence that the full invoice was read.
    if (!isLoaded) return false;
    try {
      setIsSaving(true);
      await saveSettingsMutation.mutateAsync({
        storeNameArabic: newSettings.storeNameArabic,
        storeNameEnglish: newSettings.storeNameEnglish,
        storePhone: newSettings.phone,
        storeEmail: newSettings.email,
        storeAddress: newSettings.address,
        storeTagline: newSettings.tagline,
        storeLogoUrl: newSettings.logoUrl,
        storeNumber: newSettings.storeNumber,
      });
      setSettings(newSettings);
      setIsSaving(false);
      return true;
    } catch (error) {
      console.error("Failed to save business settings:", error);
      setIsSaving(false);
      return false;
    }
  }, [saveSettingsMutation, isLoaded]);

  // Update a single field
  const updateField = useCallback(
    async (field: keyof BusinessSettings, value: string) => {
      const newSettings = { ...settings, [field]: value };
      await saveSettings(newSettings);
    },
    [settings, saveSettings]
  );

  // Reset to defaults
  const resetSettings = useCallback(async () => {
    await saveSettings(defaultSettings);
  }, [saveSettings]);

  return {
    settings,
    isLoaded,
    isError,
    isFetching,
    refetch,
    isSaving,
    saveSettings,
    updateField,
    resetSettings,
  };
}
