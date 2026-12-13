/**
 * What the reader chose in the page and wants to find again: the theme and
 * the font size. They are kept in cookies, not in local storage, because
 * every run of aun listens on another port: local storage belongs to one
 * port, a cookie to the host. The server reads the theme from its cookie
 * too, to send the page in the right colours.
 */

const prefix = 'aun-';
const lifetimeSeconds = 365 * 24 * 60 * 60;

export function readPreference(name: string): string | null {
  for (const pair of document.cookie.split('; ')) {
    const separator = pair.indexOf('=');
    if (separator > 0 && pair.slice(0, separator) === prefix + name) {
      return decodeURIComponent(pair.slice(separator + 1));
    }
  }
  return null;
}

/** Stores the value, or forgets the preference when the value is null. */
export function writePreference(name: string, value: string | null): void {
  const lifetime = value === null ? 0 : lifetimeSeconds;
  document.cookie = `${prefix}${name}=${encodeURIComponent(value ?? '')}; Path=/; Max-Age=${lifetime}; SameSite=Strict`;
}
