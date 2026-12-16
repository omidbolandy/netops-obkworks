const MAC_ADDRESS_PATTERNS = [
  /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i,
  /^(?:[0-9a-f]{2}-){5}[0-9a-f]{2}$/i,
  /^[0-9a-f]{6}[:-][0-9a-f]{6}$/i,
  /^(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}$/i,
  /^(?:[0-9a-f]{4}-){2}[0-9a-f]{4}$/i,
  /^[0-9a-f]{12}$/i,
]

export function isValidMacAddress(value) {
  return typeof value === 'string'
    && MAC_ADDRESS_PATTERNS.some((pattern) => pattern.test(value))
}
