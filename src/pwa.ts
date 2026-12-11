// Service worker registration for the installed app.
// __FRAG_PWA__ is "off" for the portal zip, "kill" when VITE_FRAG_DISABLE_SW=1,
// and "on" otherwise. Dev does not register: vite serve has no sw.js.
// ?nosw=1 drops every registration and frag-v-* cache.

const CACHE_PREFIX = "frag-v-";

export function serviceWorkerDisabled(search: string, disableFlag: string | undefined): boolean {
  if (disableFlag === "1") return true;
  const query = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(query).get("nosw") === "1";
}

interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

interface RegistrationLike {
  unregister(): Promise<boolean>;
}

interface CacheStorageLike {
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

const STOP_MESSAGE = "frag-nosw";

/** Tell the controlling worker to stop opening caches, and wait until it has. */
function signalStop(worker: WorkerLike): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      channel.port1.close();
      resolve();
    };
    channel.port1.onmessage = () => finish();
    try {
      worker.postMessage(STOP_MESSAGE, [channel.port2]);
    } catch {
      finish();
    }
  });
}

export async function killFragServiceWorker(host: {
  serviceWorker: {
    controller?: WorkerLike | null;
    getRegistrations(): Promise<readonly RegistrationLike[]>;
  };
  caches?: CacheStorageLike;
}): Promise<void> {
  const container = host.serviceWorker;
  // The controlling worker can still open frag-v-* while this page loads.
  // Stop it before unregister, then drop caches so an in-flight open cannot linger.
  const stopping = container.controller ? signalStop(container.controller) : Promise.resolve();
  const regs = await container.getRegistrations();
  await stopping;
  await Promise.all(regs.map((reg) => reg.unregister()));
  const cacheStorage = host.caches;
  if (!cacheStorage) return;
  const keys = await cacheStorage.keys();
  await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => cacheStorage.delete(key)));
}

export function bootPwa(win: Window = window): void {
  if (__FRAG_PWA__ === "off") return;
  const disabled = __FRAG_PWA__ === "kill" || serviceWorkerDisabled(win.location.search, undefined);
  if (!("serviceWorker" in win.navigator)) return;
  if (disabled) {
    void killFragServiceWorker({ serviceWorker: win.navigator.serviceWorker, caches: win.caches }).catch(() => undefined);
    return;
  }
  if (!import.meta.env.PROD) return;
  void win.navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => undefined);
}
