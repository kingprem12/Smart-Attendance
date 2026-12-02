import ipaddr from 'ipaddr.js'

/**
 * Whether a punch arrived from an address the organisation allows.
 *
 * The office network is the one attendance control that does not depend on
 * anything the phone says. Coordinates are supplied by the client and can be
 * edited in transit; the source address of the TCP connection cannot be,
 * short of actually being on that network. It is not proof of identity — it
 * proves the request came from the office link, which is what "was this person
 * in the building" needs.
 *
 * `ipaddr.js` rather than string or regex comparison: it is the same library
 * Express resolves `req.ip` with, so a range that validates in settings and
 * the address compared here agree by construction. It also normalises the
 * IPv4-mapped IPv6 form (`::ffff:203.0.113.7`) that a dual-stack proxy hands
 * over, which a textual comparison would silently fail to match.
 */
export const isOnAllowedNetwork = (address: string | undefined, ranges: readonly string[]) => {
  // An empty list is "not configured", never "allow nothing" — the opposite
  // would lock every employee out of the building the moment an admin enabled
  // the check before filling it in.
  if (ranges.length === 0) return true
  if (!address) return false

  let client: ipaddr.IPv4 | ipaddr.IPv6
  try {
    client = ipaddr.parse(address)
  } catch {
    return false
  }
  // A v4 address behind a dual-stack proxy arrives as ::ffff:a.b.c.d, which
  // matches no v4 range until it is unwrapped.
  if (client.kind() === 'ipv6' && (client as ipaddr.IPv6).isIPv4MappedAddress()) {
    client = (client as ipaddr.IPv6).toIPv4Address()
  }

  return ranges.some((range) => {
    try {
      if (range.includes('/')) {
        const parsed = ipaddr.parseCIDR(range)
        // Comparing across families always throws rather than returning false,
        // so the families are reconciled before matching. Narrowed by hand
        // because `match` is overloaded per family and TypeScript will not
        // pair the two unions up on its own.
        if (parsed[0].kind() !== client.kind()) return false
        return client.kind() === 'ipv4'
          ? (client as ipaddr.IPv4).match(parsed as [ipaddr.IPv4, number])
          : (client as ipaddr.IPv6).match(parsed as [ipaddr.IPv6, number])
      }
      const single = ipaddr.parse(range)
      if (single.kind() !== client.kind()) return false
      return single.toNormalizedString() === client.toNormalizedString()
    } catch {
      // A malformed range must not veto the rest of the list, and must never
      // be read as a match.
      return false
    }
  })
}
