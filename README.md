# ra-webmcp

Make react-admin apps agent-ready.

ra-webmcp reads your react-admin app's resources, lists and forms and registers matching
[WebMCP](https://developer.chrome.com/docs/ai/webmcp) tools in the browser. A user's browser agent
can then search, filter, open and fill records through your app's own data provider and
permission checks. It can never do more than the logged-in user, and by default it can't write
data: the agent fills a form, and the human clicks Save.

> **Status:** early development (v0.1 in progress). Not published to npm yet.

## Packages

| Package                                        | npm               | What it is                                                                                |
| ---------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| [`packages/react-admin`](packages/react-admin) | `ra-webmcp`       | The react-admin adapter: `AgentTools`, `AgentListTools`, `AgentFormTools`, `useAgentTool` |
| [`packages/core`](packages/core)               | `@ra-webmcp/core` | Framework-agnostic tool registry and safety helpers                                       |
| [`examples/demo`](examples/demo)               | (private)         | react-admin's e-commerce demo (MIT, Marmelab), wired with ra-webmcp                       |

## Usage

Add `AgentTools` to your layout, inside react-admin's contexts, and list the resources agents may
use:

```tsx
import { Layout } from 'react-admin';
import { AgentTools, type AgentToolsConfig } from 'ra-webmcp';

const agentConfig: AgentToolsConfig = {
  resources: {
    customers: { description: 'B2B customers and their billing details' },
    orders: { description: 'Orders placed by customers' },
    audit_logs: false, // never exposed (unlisted resources aren't either)
  },
  onToolCall: (event) => audit.log(event),
};

export const AppLayout = ({ children }) => (
  <Layout>
    <AgentTools config={agentConfig} />
    {children}
  </Layout>
);
```

It registers three tools for the listed resources the user may access: `records_search` (filter,
sort and page records), `records_get` (one record by id) and `records_open` (navigate to a list,
show, edit or create page, and optionally filter that list or fill that form through the page's
own tools), each with a `resource` argument. Field types and filters are inferred
from a sample of records. With `toolLayout: 'per-resource'` you get `{resource}_search`,
`{resource}_get` and `{resource}_open` for each resource instead: stricter schemas, but a longer
tool list. In our evals both layouts were equally reliable, and the generic one used about half the
agent's input tokens.

To let agents drive a list on screen, put `AgentListTools` inside it and pass the list's filter
inputs:

```tsx
import { List } from 'react-admin';
import { AgentListTools } from 'ra-webmcp';

export const OrderList = () => (
  <List filters={orderFilters}>
    <AgentListTools filters={orderFilters} />
    {/* DataTable, … */}
  </List>
);
```

While the list is mounted, it registers `list_filter` (apply the list's own filters), `list_sort`,
`list_page` and `list_select` (select rows for a bulk action the user runs). The user sees each
change, and each tool returns the visible page. The `AgentTools` config applies: the resource must
be listed, and its `fields`, `filters`, `maxRows` and `onToolCall` are used. If the list has
`filterDefaultValues` (such as a status set by tabs), pass the same object to `AgentListTools` too,
so `list_filter`'s `clear` restores it instead of removing every filter.

To let agents fill a form, set `write: 'fill'` on the resource and put `AgentFormTools` in the
form:

```tsx
import { Edit, SimpleForm, TextInput } from 'react-admin';
import { AgentFormTools } from 'ra-webmcp';

export const CustomerEdit = () => (
  <Edit>
    <SimpleForm>
      <AgentFormTools />
      <TextInput source="name" required />
    </SimpleForm>
  </Edit>
);
```

It registers `form_fill`, which fills the form's inputs on screen and returns validation errors,
required inputs still empty, and filled inputs the user can't see (another tab), so the agent can
point the user to them. It never saves: the user reviews the form and clicks Save. While the form has unsaved changes, the open tool refuses to navigate away. Password
and other sensitive inputs can't be filled. Page tools only register while an `AgentTools` is
mounted.

For app actions, register a custom tool with `useAgentTool`. A tool that changes data must be named
in the resource's `actions`:

```tsx
import { ToolError, useAgentTool } from 'ra-webmcp';

// agentConfig: invoices: { actions: ['invoices_send_reminder'] }
useAgentTool<{ invoiceId: string }>({
  name: 'invoices_send_reminder',
  description: 'Email a payment reminder for an overdue invoice',
  inputSchema: {
    type: 'object',
    properties: { invoiceId: { type: 'string' } },
    required: ['invoiceId'],
    additionalProperties: false,
  },
  kind: 'write', // 'read' | 'navigate' | 'fill' | 'write'
  consequential: true, // the browser may ask the user to confirm
  access: { action: 'remind', resource: 'invoices' }, // canAccess, before registering and every call
  execute: ({ invoiceId }) => api.sendReminder(invoiceId),
});
```

## Safety defaults

- Tools are registered only for resources the logged-in user may access, and permissions are
  checked again on every call.
- Read-only by default: saving, deleting and custom write tools need an explicit opt-in.
- Results are capped (25 rows, 16 KB by default), and fields such as passwords, tokens, API keys
  and card numbers are never returned.
- Tool input is validated against its schema before it runs. A schema keyword the validator can't
  check is refused when the tool registers, never skipped.
- Record data reaches tool descriptions only in safe shapes (identifier field names, one-word
  examples, short choice lists), and results that carry record text are marked as untrusted content.
- Navigation tools refuse to throw away a form's unsaved changes.
- An `onToolCall` hook receives one event per call with a hash of the input, never the input.

Known limits (autosaving forms, `kind` declared by the developer, redaction by key name) are listed in
[the design doc](docs/design.md#safety-model).

## Development

Requires Node 22+ and pnpm.

```sh
pnpm install
pnpm dev        # run the demo
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

The design is in [docs/design.md](docs/design.md).

## License

[MIT](LICENSE)
