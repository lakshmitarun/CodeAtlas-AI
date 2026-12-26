import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { getWebConfig } from "../env";

// Writable clients are for Server Actions and Route Handlers only.
// Proxy refreshes cookies for read-only Server Components.
export async function createSupabaseServerClient(writable = false) {
  const config = getWebConfig();
  const store = await cookies();
  // Partial prefetches can resolve cookies while still prerendering. Supabase
  // reads the clock for session expiry, so defer SDK work to a real request.
  await io();
  return createServerClient(config.NEXT_PUBLIC_SUPABASE_URL, config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (updates) => {
        if (writable) for (const { name, value, options } of updates) store.set(name, value, options);
      },
    },
  });
}
