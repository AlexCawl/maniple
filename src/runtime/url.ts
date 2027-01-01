import { isIPv4 } from "node:net";

export function isSafeUrl(value: unknown): value is string {
  // URL.parse normalizes malformed prefixes, backslashes and whitespace.
  if (
    typeof value !== "string" ||
    !/^https?:\/\/[^/@:]/i.test(value) ||
    /[\\\s\p{Cc}]/u.test(value)
  )
    return false;
  const url = URL.parse(value);
  if (!url || url.username || url.password) return false;
  const { protocol, hostname } = url;
  return (
    protocol === "https:" ||
    hostname === "localhost" ||
    hostname === "[::1]" ||
    (isIPv4(hostname) && hostname.startsWith("127."))
  );
}
