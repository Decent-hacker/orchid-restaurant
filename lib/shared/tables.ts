/** The dining room has twelve tables, each with its own QR code. */
export const TABLE_COUNT = 12;
/** The code follows a #, which browsers never send to a server, so it stays out of logs and other sites. */
/** `desk` marks a link opened by staff, who may seat a guest without a mobile number. It gives no access by itself. */
export const tableLink = (table: number, code: string, desk = false) => `/dine?table=${table}${desk ? "&desk=1" : ""}#${code}`;
export const TABLES = Array.from({ length: TABLE_COUNT }, (_, index) => index + 1);
