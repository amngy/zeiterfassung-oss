// CSV field escaping shared by the monthly CSV and the payroll export. Kept free of
// any database import so it can be used from pure, unit-tested modules.

/**
 * Escape one field for delimiter-separated CSV (semicolon unless told otherwise).
 *
 * Also neutralises spreadsheet formula injection. Excel and LibreOffice evaluate
 * a leading `=`, `+`, `-` or `@` on import, even inside quotes, so a free-text
 * note or an employee name is an injection vector into the payroll file that an
 * admin opens. Prefixing a single quote makes the cell inert and is the standard
 * OWASP mitigation; the visible text is unchanged in the spreadsheet.
 */
export function field(value: string | number, delimiter: string = ";"): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes(delimiter) || /["\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
