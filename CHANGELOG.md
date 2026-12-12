# Changelog

`ra-webmcp` and `@ra-webmcp/core` are released together, with the same version.

## 0.1.0

The first release: a react-admin app becomes agent-ready with one component in its layout.

### Resource tools (`AgentTools`)

- `records_search`, `records_get` and `records_open` for the resources listed in the config that
  the user may access, with a `resource` argument. `toolLayout: 'per-resource'` registers
  `{resource}_search`, `{resource}_get` and `{resource}_open` instead.
- Field types, filters and sort fields are inferred from a sample of records. Per resource,
  `fields` and `filters` narrow or extend them, and `description` and `label` describe the
  resource to the agent.
- `records_open` can filter and sort a list, or fill a form, right after opening it, through
  that page's own tools. An agent may only see a page's tools on its next turn, so without this
  it couldn't fill a form it had just opened.

### Page tools

- `AgentListTools`: `list_filter`, `list_sort`, `list_page` and `list_select` drive the list on
  screen with its own filter inputs, and return the visible page.
- `AgentFormTools`: `form_fill` fills the form on screen (resources with `write: 'fill'`). It
  returns validation errors, missing required inputs and filled inputs the user can't see, and
  it never saves. Navigation refuses to discard a form's unsaved changes.
- `useAgentTool` registers custom tools. Tools that change data must be listed in the resource's
  `actions`.

### Safety

- `authProvider.canAccess` is checked before a tool registers and on every call, with the record
  for record-level checks.
- Input is validated against each tool's JSON Schema. Results are capped (25 rows and 16 KB by
  default), and sensitive fields are redacted by name.
- Risk hints: `readOnlyHint`, `consequentialHint` and `untrustedContentHint`.
- `onToolCall` reports every call with a hash of the input, never the input.
- `@w3c/webmcp-polyfill` loads when the browser has no WebMCP (`polyfill: false` turns it off).
  No cross-origin exposure unless `exposedTo` is set.

Known limits are in the README and in `docs/design.md`.
