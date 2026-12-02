import { config, hostFromBundleUrl, resolveApiBaseUrl, PRODUCTION_API_BASE_URL } from '@/lib/config'

/**
 * `Platform.OS` cannot tell a real iPhone from the simulator — both are 'ios' —
 * so the API host is read from the Metro bundle URL, which is the machine that
 * actually served the app. Getting this wrong is silent: the app on a phone
 * would call localhost and reach itself.
 */
describe('hostFromBundleUrl', () => {
  it('reads the LAN address a physical device was served from', () => {
    expect(hostFromBundleUrl('http://10.20.73.193:8081/index.bundle?platform=ios&dev=true'))
      .toBe('10.20.73.193')
  })

  it('reads localhost on the iOS simulator', () => {
    expect(hostFromBundleUrl('http://localhost:8081/index.bundle?platform=ios')).toBe('localhost')
  })

  it('reads the host alias on the Android emulator', () => {
    expect(hostFromBundleUrl('http://10.0.2.2:8081/index.bundle?platform=android')).toBe('10.0.2.2')
  })

  it('does not mistake the port for the host', () => {
    expect(hostFromBundleUrl('http://192.168.1.50:8081/index.bundle')).toBe('192.168.1.50')
  })

  it('handles a bundle served over https', () => {
    expect(hostFromBundleUrl('https://10.20.73.193:8081/index.bundle')).toBe('10.20.73.193')
  })

  it('handles a hostname rather than an address', () => {
    expect(hostFromBundleUrl('http://macbook.local:8081/index.bundle')).toBe('macbook.local')
  })

  // A release build packages the JavaScript rather than serving it, so the
  // caller falls back to a platform default.
  it('returns undefined when there is no bundle URL', () => {
    expect(hostFromBundleUrl(undefined)).toBeUndefined()
  })

  it('returns undefined rather than guessing at an unrecognised URL', () => {
    expect(hostFromBundleUrl('file:///var/containers/main.jsbundle')).toBeUndefined()
  })
})

it('points the API at that host on the standard port', () => {
  expect(config.apiBaseUrl).toMatch(/^http:\/\/[^/:]+:4000\/api\/v1$/)
})

/**
 * A debug build on a physical device may run the packaged bundle rather than
 * one Metro served. `scriptURL` is then a `file://` path with no host, and
 * before DEV_HOST existed the chain fell through to `localhost` — which on a
 * phone is the phone. Sign-in failed with a connection error and nothing said
 * why. This is the order that prevents it.
 */
describe('host resolution order', () => {
  const resolve = (opts: {
    envHost?: string
    scriptUrl?: string
    devHost?: string | null
    fallback: string
  }) => opts.envHost ?? hostFromBundleUrl(opts.scriptUrl) ?? opts.devHost ?? opts.fallback

  it('prefers an explicitly injected API_HOST above everything', () => {
    expect(resolve({
      envHost: '192.168.0.9',
      scriptUrl: 'http://10.20.73.193:8081/index.bundle',
      devHost: '10.0.0.5',
      fallback: 'localhost',
    })).toBe('192.168.0.9')
  })

  it('uses the Metro host when the bundle was served over http', () => {
    expect(resolve({
      scriptUrl: 'http://10.20.73.193:8081/index.bundle',
      devHost: '10.0.0.5',
      fallback: 'localhost',
    })).toBe('10.20.73.193')
  })

  // The case that broke on real hardware.
  it('falls back to the build-time host when running a packaged bundle', () => {
    expect(resolve({
      scriptUrl: 'file:///var/containers/Bundle/Application/x/DendoPeople.app/main.jsbundle',
      devHost: '10.20.73.193',
      fallback: 'localhost',
    })).toBe('10.20.73.193')
  })

  it('reaches the platform fallback only when nothing else is known', () => {
    expect(resolve({
      scriptUrl: 'file:///var/containers/main.jsbundle',
      devHost: null,
      fallback: 'localhost',
    })).toBe('localhost')
  })
})

/**
 * A release build has no Metro URL and no generated dev host, so before this
 * split it fell through to `localhost` — the phone itself. The build type, not
 * host detection, is what decides which API a shipped app talks to.
 */
describe('resolveApiBaseUrl', () => {
  it('talks to the developer machine in a debug build', () => {
    expect(resolveApiBaseUrl({ isDev: true, devHost: '10.20.73.193' }))
      .toBe('http://10.20.73.193:4000/api/v1')
  })

  it('talks to the deployed API in a release build', () => {
    expect(resolveApiBaseUrl({ isDev: false, devHost: '10.20.73.193' }))
      .toBe(PRODUCTION_API_BASE_URL)
  })

  // The certificate is issued for the hostname; the raw EC2 address would fail
  // TLS name validation on every request.
  it('reaches the deployed API over https by hostname', () => {
    expect(PRODUCTION_API_BASE_URL).toBe('https://dendosuperadmin.in/api/v1')
  })

  it('lets an explicit base URL override either build type', () => {
    const envBaseUrl = 'https://staging.example.com/api/v1'
    expect(resolveApiBaseUrl({ envBaseUrl, isDev: true, devHost: 'localhost' })).toBe(envBaseUrl)
    expect(resolveApiBaseUrl({ envBaseUrl, isDev: false, devHost: 'localhost' })).toBe(envBaseUrl)
  })
})
