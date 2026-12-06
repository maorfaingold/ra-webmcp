import type { WebMCP } from 'webmcp-types';

export type ToolAnnotations = WebMCP.ToolAnnotations;

/**
 * What a tool does, which decides its risk hints:
 * - `read`: reads data, changes nothing (`readOnlyHint`).
 * - `navigate`: changes only what's on screen, such as opening a page or
 *   filtering the visible list (`readOnlyHint`).
 * - `fill`: changes form fields on screen but saves nothing; the user still
 *   clicks Save (no hint).
 * - `write`: changes data. Set `consequential` for creates, deletes and
 *   anything irreversible; leave it off for undoable edits.
 */
export type ToolKind = 'read' | 'navigate' | 'fill' | 'write';

export type AnnotationOptions =
  | { kind: 'read' | 'navigate' | 'fill'; untrustedContent?: boolean }
  | { kind: 'write'; consequential: boolean; untrustedContent?: boolean };

/**
 * Builds a tool's annotations from what it does.
 *
 * Set `untrustedContent` when the tool returns text that users or third
 * parties wrote (notes, comments, names), so agents treat it as data and not
 * instructions.
 */
export function toolAnnotations(options: AnnotationOptions): ToolAnnotations {
  const annotations: ToolAnnotations = {};
  if (options.kind === 'read' || options.kind === 'navigate') {
    annotations.readOnlyHint = true;
  }
  if (options.kind === 'write' && options.consequential) {
    annotations.consequentialHint = true;
  }
  if (options.untrustedContent) {
    annotations.untrustedContentHint = true;
  }
  return annotations;
}
