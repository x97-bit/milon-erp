declare const preflight: {
  inspectPackage(root: string, webBuildId: unknown): {
    shellVersion: string;
    webBuildId: string;
    protocolVersion: number;
    minimumShellVersion: string;
    requiredCapabilities: string[];
    packageFiles: Array<{ path: string; bytes: number; sha256: string }>;
    applicationId: string;
    packageGate: 'source-files-only';
    updateMode: 'manual';
    signedReleaseVerified: false;
    nativeAcceptanceVerified: false;
    hostedBuildEnvironment: { VITE_XM_WEB_BUILD_ID: string };
    fullRestoreEnabled: false;
  };
};
export = preflight;
