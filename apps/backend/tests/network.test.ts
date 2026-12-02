import { isOnAllowedNetwork } from '../src/attendance/network.js'

describe('isOnAllowedNetwork', () => {
  it('treats an empty list as not configured rather than deny-all', () => {
    // The opposite reading locks the whole office out the moment an admin
    // switches the check on before entering a range.
    expect(isOnAllowedNetwork('203.0.113.7', [])).toBe(true)
  })

  it('matches a single address and rejects its neighbour', () => {
    expect(isOnAllowedNetwork('203.0.113.7', ['203.0.113.7'])).toBe(true)
    expect(isOnAllowedNetwork('203.0.113.8', ['203.0.113.7'])).toBe(false)
  })

  it('matches inside a CIDR range and not outside it', () => {
    expect(isOnAllowedNetwork('203.0.113.55', ['203.0.113.0/24'])).toBe(true)
    expect(isOnAllowedNetwork('203.0.114.1', ['203.0.113.0/24'])).toBe(false)
  })

  it('unwraps the IPv4-mapped form a dual-stack proxy hands over', () => {
    // ::ffff:203.0.113.7 is the same host as 203.0.113.7. Comparing the text
    // would reject every employee on a v6-fronted proxy.
    expect(isOnAllowedNetwork('::ffff:203.0.113.7', ['203.0.113.7'])).toBe(true)
    expect(isOnAllowedNetwork('::ffff:203.0.113.55', ['203.0.113.0/24'])).toBe(true)
  })

  it('handles IPv6 ranges', () => {
    expect(isOnAllowedNetwork('2001:db8::1', ['2001:db8::/32'])).toBe(true)
    expect(isOnAllowedNetwork('2001:db9::1', ['2001:db8::/32'])).toBe(false)
  })

  it('does not match across families', () => {
    // ipaddr throws on a cross-family match; it must read as "no", not as an
    // error that takes the punch down.
    expect(isOnAllowedNetwork('203.0.113.7', ['2001:db8::/32'])).toBe(false)
    expect(isOnAllowedNetwork('2001:db8::1', ['203.0.113.0/24'])).toBe(false)
  })

  it('refuses an unknown or unparseable address when ranges are configured', () => {
    expect(isOnAllowedNetwork(undefined, ['203.0.113.0/24'])).toBe(false)
    expect(isOnAllowedNetwork('not-an-ip', ['203.0.113.0/24'])).toBe(false)
  })

  it('ignores a malformed entry without letting it veto or match the list', () => {
    // A typo saved in settings must not quietly allow everyone, nor block a
    // range that is correct.
    expect(isOnAllowedNetwork('203.0.113.7', ['oops', '203.0.113.0/24'])).toBe(true)
    expect(isOnAllowedNetwork('198.51.100.1', ['oops'])).toBe(false)
  })
})
