'use strict';

/**
 * The date on the plant's clock, as YYYY-MM-DD. server.js sets TZ to the plant's time zone.
 * toISOString() gives the date in UTC: in Makassar that is still yesterday until 08:00.
 */
function localDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

module.exports = { localDate };
