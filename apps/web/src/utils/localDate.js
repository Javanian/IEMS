/**
 * The date on this computer's clock, as YYYY-MM-DD. toISOString() gives the date in UTC: in
 * Makassar that is still yesterday until 08:00.
 */
export function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
