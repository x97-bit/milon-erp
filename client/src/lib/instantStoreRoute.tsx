import { useEffect, useState, type ComponentType } from "react";
import { lazyRoute } from "./lazyRoute";

/** Use the existing route registry, but avoid a Suspense reveal delay on cold
 * navigation. Only the authorized route mounts this component. The fallback
 * contains no old page, business fields or actionable controls. */
export function createStoreRoute(Pending: ComponentType) {
  type PageModule = { default: ComponentType };
  return (loader: () => Promise<PageModule>, paths: readonly string[]) => {
    let ready: PageModule | undefined;
    const route = lazyRoute(async () => {
      const module = await loader();
      ready = module;
      return module;
    }, paths);

    function InstantStorePage() {
      const [page, setPage] = useState(() => ready);
      const [failure, setFailure] = useState<{ error: unknown }>();
      useEffect(() => {
        if (page) return;
        let live = true;
        void route.preload().then(
          module => { if (live) setPage(module); },
          error => { if (live) setFailure({ error }); },
        );
        return () => { live = false; };
      }, [page]);
      if (failure) throw failure.error;
      if (!page) return <Pending />;
      const Page = page.default;
      return <Page />;
    }
    return InstantStorePage;
  };
}
