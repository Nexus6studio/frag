declare const __FRAG_BUILD__: string;

declare module "*.css";

interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly VITE_FRAG_PORTAL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
