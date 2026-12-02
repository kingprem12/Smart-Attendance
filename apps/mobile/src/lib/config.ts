import { NativeModules, Platform } from 'react-native'
import { DEV_HOST } from '@/lib/devHost'

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The host serving the JavaScript is the host running the API.
 *
 * Each target reaches the developer machine differently, and getting it wrong
 * is a silent network failure rather than a useful error:
 *   - iOS simulator shares the host's network, so localhost works.
 *   - Android emulator is a VM; 10.0.2.2 is its alias for the host.
 *   - A physical device needs the host's LAN address, on the same Wi-Fi.
 *
 * `Platform.OS` cannot tell these apart — a real iPhone and the simulator are
 * both 'ios' — so the host is read from the Metro bundle URL instead. That is
 * correct on all four targets and survives the Wi-Fi handing out a new address.
 *
 * A debug build on a physical device may run the packaged bundle rather than
 * one served by Metro. Then the URL is a `file://` path with no host in it,
 * which is why DEV_HOST — written at build time by
 * scripts/write-dev-host.mjs — backs it up.
 *
 * Exported as a pure function so the rule can be tested without mocking the
 * React Native module registry.
 */
export const hostFromBundleUrl = (scriptUrl: string | undefined) =>
  // e.g. http://10.20.73.193:8081/index.bundle?platform=ios&dev=true
  scriptUrl?.match(/^https?:\/\/([^/:]+)/)?.[1]

/**
 * Last resort, for a release build where neither a Metro URL nor a generated
 * dev host exists. These reach a developer machine from a simulator only — on
 * real hardware `localhost` is the phone itself, which is the failure this
 * whole chain exists to avoid.
 */
export const FALLBACK_HOST = Platform.select({
  ios: 'localhost',
  android: '10.0.2.2',
  default: 'localhost',
})

/**
 * The deployed API. A release build packages its JavaScript rather than being
 * served it, so none of the development host detection above applies — there is
 * no Metro URL to read and the platform fallback would be the phone itself.
 *
 * HTTPS on the hostname rather than the EC2 address on purpose: the
 * certificate is issued for this name, and React Native rejects a name
 * mismatch. Using the raw IP would fail every request.
 */
export const PRODUCTION_API_BASE_URL = 'https://dendosuperadmin.in/api/v1'

const env = (globalThis as any)?.process?.env

const devHost =
  env?.API_HOST ??
  hostFromBundleUrl((NativeModules as any)?.SourceCode?.scriptURL) ??
  DEV_HOST ??
  FALLBACK_HOST

/**
 * An explicit `API_BASE_URL` wins everywhere, so a debug build can be pointed
 * at the deployed API — and a release build at a staging one — without editing
 * this file. Otherwise the build type decides: development talks to the
 * developer machine, release talks to AWS.
 */
export const resolveApiBaseUrl = (
  opts: { envBaseUrl?: string; isDev: boolean; devHost: string },
) =>
  opts.envBaseUrl ??
  (opts.isDev ? `http://${opts.devHost}:4000/api/v1` : PRODUCTION_API_BASE_URL)

export const config = {
  apiBaseUrl: resolveApiBaseUrl({
    envBaseUrl: env?.API_BASE_URL,
    isDev: __DEV__,
    devHost,
  }),
  organizationTimezone: 'Asia/Kolkata',
}
