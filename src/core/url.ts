/**
 * An https URL, or undefined.
 *
 * GJS has no `URL` global, and core code cannot import GLib, so this is a
 * strict parser rather than `new URL()`. Only `https` with a host is kept;
 * `file:`, `http:`, `javascript:` and the other schemes that
 * `launch_default_for_uri` would hand to a desktop handler are dropped.
 * The scheme and host are lowercased.
 */
const MAX_LENGTH = 2048;
const HTTPS_URL = /^https:\/\/((?:[^@/?#\s\\]+@)?(?:\[[0-9a-f:.]+\]|[^@/?#\s[\]:\\]+))(?::(\d+))?(\/[^\s?#\\]*)?(\?[^\s#\\]*)?(#[^\s\\]*)?$/i;

export function httpsUrl(value: unknown): string | undefined {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.length > MAX_LENGTH)
        return undefined;
    const match = HTTPS_URL.exec(trimmed);
    if (!match)
        return undefined;
    const authority = match[1] ?? '';
    const at = authority.lastIndexOf('@');
    const userinfo = at >= 0 ? authority.slice(0, at + 1) : '';
    const host = authority.slice(at + 1);
    if (host === '' || host === '[]')
        return undefined;
    const port = match[2] !== undefined ? `:${match[2]}` : '';
    return `https://${userinfo}${host.toLowerCase()}${port}${match[3] ?? ''}${match[4] ?? ''}${match[5] ?? ''}`;
}
