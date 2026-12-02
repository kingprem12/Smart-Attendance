import * as Keychain from 'react-native-keychain'

/**
 * Tokens live in the device Keychain / Android Keystore, not AsyncStorage.
 *
 * AsyncStorage is plain text on disk and readable on a rooted or jailbroken
 * device; the tech stack calls for secure storage precisely because these are
 * credentials. AsyncStorage remains fine for non-sensitive preferences.
 */
const SERVICE = 'com.dendo.people.tokens'

interface Tokens {
  accessToken: string
  refreshToken: string
}

let cached: Tokens | null = null

/**
 * Notified whenever the signed-in state changes.
 *
 * The navigator used to read the Keychain once at startup and hold the answer
 * in React state, so a session ending *after* startup never reached it: on a
 * failed refresh the API layer cleared the tokens and the app stayed on the
 * tab bar, every query returning 401 and the dashboard rendering with no name
 * on it. Clearing has to be something the navigator can hear, not just
 * something that happens.
 */
type SignedInListener = (signedIn: boolean) => void
const listeners = new Set<SignedInListener>()

const notify = (signedIn: boolean) => {
  for (const listener of listeners) listener(signedIn)
}

export const tokenStore = {
  /** Returns an unsubscribe function, so a caller can clean up on unmount. */
  subscribe(listener: SignedInListener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },

  /** Read once at startup; kept in memory so every request is not a Keychain call. */
  async load(): Promise<Tokens | null> {
    if (cached) return cached
    const stored = await Keychain.getGenericPassword({ service: SERVICE })
    if (!stored) return null
    try {
      cached = JSON.parse(stored.password) as Tokens
      return cached
    } catch {
      return null
    }
  },

  get(): Tokens | null {
    return cached
  },

  async save(tokens: Tokens) {
    cached = tokens
    await Keychain.setGenericPassword('dendo', JSON.stringify(tokens), { service: SERVICE })
    // Also fires on a successful token refresh, where the app is already
    // signed in; setting the same value again is a no-op for the navigator.
    notify(true)
  },

  async clear() {
    cached = null
    await Keychain.resetGenericPassword({ service: SERVICE })
    notify(false)
  },
}
