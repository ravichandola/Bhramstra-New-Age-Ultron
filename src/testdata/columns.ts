/**
 * How a data table's header names its columns. Shared by the side panel's paste and the data file an exported spec
 * reads, so a table that works in one works in the other.
 */

/** Headers that name the row rather than a field. Matched against {@link columnKey}. */
export const ROW_NAME_HEADER = /^(row|row name|name of (the )?row|data ?set|scenario|case|test case)$/;

/** A header as it is matched: case and extra spaces do not matter. */
export const columnKey = (header: string): string => header.trim().replace(/\s+/g, ' ').toLowerCase();
