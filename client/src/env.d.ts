/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BOOSTHIS_INVITE_KEY?: string;
  readonly VITE_BOOSTHIS_INSTALL_ID?: string;
  readonly VITE_XM_WEB_BUILD_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
