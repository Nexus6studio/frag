declare const __FRAG_BUILD__: string;

/** "on" registers /sw.js. "kill" drops workers and frag caches. "off" is the portal zip. */
declare const __FRAG_PWA__: "on" | "off" | "kill";

declare module "*.css";

interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly VITE_FRAG_PORTAL?: string;
  readonly VITE_FRAG_DISABLE_SW?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
