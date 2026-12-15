function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Converts an ISO/UTC timestamp into a `YYYY-MM-DDTHH:mm` value in the
 * browser's local timezone for `<input type="datetime-local">`.
 */
export function isoToLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Parses a local `<input type="datetime-local">` value (`YYYY-MM-DDTHH:mm`)
 * strictly in the browser's local timezone and returns a UTC ISO string
 * suitable for Zod `.datetime({ offset: true })`.
 */
export function localDateTimeInputToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);

  const d = new Date(year, month - 1, day, hours, minutes, 0, 0);
  if (
    !Number.isFinite(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day ||
    d.getHours() !== hours ||
    d.getMinutes() !== minutes
  ) {
    return null;
  }
  return d.toISOString();
}

export function formatDeadlineSummary(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return `${d.toLocaleString()} (UTC: ${d.toISOString().replace('T', ' ').slice(0, 16)}Z)`;
}
