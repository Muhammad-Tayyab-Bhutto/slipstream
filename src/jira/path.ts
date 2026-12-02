/** Builds Jira REST paths with every interpolated value URL-encoded. */
export function jiraPath(strings: TemplateStringsArray, ...values: (string | number)[]): string {
  let out = strings[0] ?? '';
  values.forEach((value, i) => {
    out += encodeURIComponent(String(value)) + (strings[i + 1] ?? '');
  });
  return out;
}

export function withQuery(
  path: string,
  params: Record<string, string | number | boolean | undefined | null | (string | number)[]>,
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const text = Array.isArray(value) ? value.join(',') : String(value);
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(text)}`);
  }
  if (parts.length === 0) return path;
  return path + (path.includes('?') ? '&' : '?') + parts.join('&');
}

/** Only Jira REST paths are allowed through the Forge adapter's trusted-route escape hatch. */
export function isSafeJiraPath(path: string): boolean {
  const [pathname = ''] = path.split('?');
  return (
    /^\/rest\/(api|agile)\//.test(pathname) && !pathname.includes('..') && !/[\s\\]/.test(pathname)
  );
}

/** Path without its query string, safe to log (queries can contain JQL or names). */
export function redactPath(path: string): string {
  return path.split('?')[0] ?? path;
}
