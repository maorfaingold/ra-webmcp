const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

/** Whether `name` is a valid WebMCP tool name: 1 to 128 ASCII letters, digits, `_`, `-` or `.`. */
export function isValidToolName(name: string): boolean {
  return TOOL_NAME_PATTERN.test(name);
}

/** Throws a `TypeError` when `name` is not a valid WebMCP tool name. */
export function assertValidToolName(name: string): void {
  if (!isValidToolName(name)) {
    throw new TypeError(
      `Invalid WebMCP tool name ${JSON.stringify(name)}: use 1 to 128 ASCII letters, digits, "_", "-" or ".".`,
    );
  }
}

/**
 * Turns an arbitrary string (such as a react-admin resource name) into a tool
 * name segment made of `[a-z0-9_]`: camelCase and separators become `_`,
 * other characters are dropped, and repeated or edge underscores are trimmed.
 *
 * @example toolNameSegment('auditLogs') // 'audit_logs'
 * @example toolNameSegment('order-items') // 'order_items'
 */
export function toolNameSegment(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
