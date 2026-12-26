import { COUNTRIES, type Country } from "#shared";

// The switch that opens a compiled year production keeps closed (shared/rules/index.ts, OPEN), on a local or test stack
// only, so that a year's builds are tested end to end, in the browser too, before the year opens for people:
// TAXI_TEST_OPEN_YEARS=us:2027, a country and a year, several separated by commas (every compiled year is open today). /e2e-test sets it on its stack
// (startDev's `appVars`, .github/hosting/gateway/scripts/dev.mjs), and `npm run dev` takes it from the environment.
// A year that isn't compiled stays closed (openForTests).
//
// Production ignores it by construction. The switch counts only on a local stack (onLocalStack): the dev server, or a
// build behind a local gateway, which a production Worker never is. The deploy builds Taxi with `npm run build`
// (import.meta.env.DEV false) and gives its Worker the gateway's addresses on https://<SITE_DOMAIN>, a Cloudflare zone,
// never *.localhost (deploy-apps.mjs: buildAppConfig, gatewayUrls), and no variable of its own but the secrets
// package.json declares (insulin.secrets), which the switch isn't; set on it by hand, it still changes nothing there.

/** What the switch, and whether it counts, are read from: the Worker's environment. */
export type TestYearsEnv = { TAXI_TEST_OPEN_YEARS?: string; SUGER_MAIL_URL?: string; SUGER_METRICS_URL?: string };

/** Whether an address is on this machine: localhost, 127.0.0.1 or a *.localhost host (the gateway's test domain). */
function onLoopback(address: string | undefined): boolean {
  try {
    const { hostname } = new URL(address?.trim() ?? "");
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost");
  } catch {
    return false;
  }
}

/**
 * Whether Taxi runs on a local or test stack, never the production deploy: the dev server (`npm run dev`, the tests;
 * import.meta.env.DEV is false in `npm run build`'s Worker), or a build behind a local gateway (/e2e-test's `wrangler dev`), whose
 * addresses for the mail relay and the usage report are both on *.localhost. That is the line the repository already
 * draws between local and production: the gateway's own test mode counts only on a .localhost domain (SITE_ENV=test,
 * the gateway's config.ts), and Taxi sends mail and its usage report over plain http only to a loopback address
 * (sharing.ts mailConfig, usage-metrics.ts metricsConfig).
 */
export function onLocalStack(env: TestYearsEnv, dev: boolean = import.meta.env.DEV): boolean {
  return dev || (onLoopback(env.SUGER_MAIL_URL) && onLoopback(env.SUGER_METRICS_URL));
}

/** The years the switch names, on a local stack; none anywhere else, whatever it is set to. What isn't `<country>:<year>` is left out. */
export function testYearsOf(env: TestYearsEnv, dev: boolean = import.meta.env.DEV): { country: Country; year: number }[] {
  if (!onLocalStack(env, dev)) return [];
  const years: { country: Country; year: number }[] = [];
  for (const entry of (env.TAXI_TEST_OPEN_YEARS ?? "").split(/[\s,]+/)) {
    const match = /^([a-z]{2}):(\d{4})$/.exec(entry);
    const country = COUNTRIES.find((each) => each === match?.[1]);
    if (!match || !country) continue;
    const year = Number(match[2]);
    if (!years.some((each) => each.country === country && each.year === year)) years.push({ country, year });
  }
  return years;
}
