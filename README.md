# ra-webmcp

[![npm](https://img.shields.io/npm/v/ra-webmcp)](https://www.npmjs.com/package/ra-webmcp)
[![CI](https://github.com/maorfaingold/ra-webmcp/actions/workflows/ci.yml/badge.svg)](https://github.com/maorfaingold/ra-webmcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Make react-admin apps agent-ready.

ra-webmcp turns your react-admin app's resources, lists and forms into
[WebMCP](https://developer.chrome.com/docs/ai/webmcp) tools in the browser. A user's browser
agent can then search records, filter the list on screen, open pages and fill forms. It works
through your app's own data provider and permission checks, so it can never do more than the
logged-in user. It can't save: the agent fills the form, and the user clicks Save.

**[Try the live demo](https://maorfaingold.github.io/ra-webmcp/)**: react-admin's e-commerce
demo with ra-webmcp. Sign in with demo / demo. No agent? The robot icon in the top bar lists the
page's tools and runs them.

<!-- Video: the 90-second demo goes here. -->

> **Status:** v0.1, an early release. The API may change before 1.0, and WebMCP itself is still
> a draft in a Chrome origin trial.

## Why

Internal tools, back offices and B2B apps sit behind a login, where crawlers and edge proxies
can't generate agent tools for them. A react-admin app already declares what an agent needs:
resources and their list, edit and create views, a data provider with a fixed contract, and
`authProvider.canAccess` for permissions. ra-webmcp reads that structure, so making an app
agent-ready is one component in the layout instead of a separate MCP server or agent API.

## How it works

```
Browser agent ──► document.modelContext (WebMCP) ──► ra-webmcp tools
                                                        │
                       authProvider.canAccess ◄─────────┤  checked before registering
                                                        │  and again on every call
                 dataProvider (getList, getOne) ◄───────┤  reads go through your provider
         the list on screen, the form on screen ◄───────┘  the user sees every change
```

| Tool                                                   | When it exists                                                                  | What it does                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `records_search`                                       | The resource has a list view                                                    | Search records by filter, sort and page; compact rows and a total                                                  |
| `records_get`                                          | The resource has a show or edit view                                            | One record by id                                                                                                   |
| `records_open`                                         | The user may open a page of the resource                                        | Open a list, show, edit or create page; optionally filter that list or fill that form through the page's own tools |
| `list_filter`, `list_sort`, `list_page`, `list_select` | A list with `AgentListTools` is on screen                                       | Filter, sort, page or select rows of the visible list                                                              |
| `form_fill`                                            | A form with `AgentFormTools` is on screen, and the resource has `write: 'fill'` | Fill the form; reports validation errors, missing required inputs, and inputs the user can't see                   |
| Your own                                               | Where you call `useAgentTool`                                                   | Any app action, such as sending a reminder                                                                         |

Resource tools take a `resource` argument, so the agent sees three tools whatever the number
of resources. `toolLayout: 'per-resource'` registers `orders_search`, `customers_search` and so
on instead. Page tools exist only while their list or form is on screen, so the agent's options
match what the user sees. Field types and filters are inferred from a sample of records.

## Quick start

```sh
npm install ra-webmcp
```

ra-webmcp needs react-admin 5.15 or newer (`ra-core`, `react-hook-form` and React 18 or 19 are
peer dependencies, which a react-admin app already has).

Add `AgentTools` to your layout and list the resources agents may use. Unlisted resources are
never exposed.

```tsx
import { Layout } from 'react-admin';
import { AgentTools, type AgentToolsConfig } from 'ra-webmcp';

const agentConfig: AgentToolsConfig = {
  resources: {
    customers: { description: 'B2B customers and their billing details', write: 'fill' },
    orders: { description: 'Orders placed by customers' },
    audit_logs: false,
  },
  onToolCall: (event) => audit.log(event), // { tool, resource, inputHash, ok, errorCode, durationMs }
};

export const AppLayout = ({ children }) => (
  <Layout>
    <AgentTools config={agentConfig} />
    {children}
  </Layout>
);
```

To let agents drive a list on screen, put `AgentListTools` inside it and pass the list's filter
inputs (react-admin only gives them to the list's toolbar):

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

If the list has `filterDefaultValues` (such as a status set by tabs), pass the same object to
`AgentListTools`, so `list_filter`'s `clear` restores it.

To let agents fill a form, give the resource `write: 'fill'` and put `AgentFormTools` in the form:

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

For app actions, register a custom tool with `useAgentTool`. A tool that changes data only
registers if its name is in the resource's `actions`:

```tsx
import { useAgentTool } from 'ra-webmcp';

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
  access: { action: 'remind', resource: 'invoices' }, // canAccess, before registering and on every call
  execute: ({ invoiceId }) => api.sendReminder(invoiceId),
});
```

Expected failures go back to the agent as `{ error: { code, message } }`: throw a `ToolError`
for those.

## Trying it in a browser

- **Chrome 149 or newer.** WebMCP is in a Chrome origin trial: register your origin to get a
  token for your production site. On `localhost`, turn on `chrome://flags/#enable-webmcp-testing`.
- **An agent.** Any browser agent that speaks WebMCP, such as the Model Context Tool Inspector
  extension or [GoogleChromeLabs/webmcp-extension](https://github.com/GoogleChromeLabs/webmcp-extension).
  DevTools → Application → WebMCP lists the page's tools and runs them by hand.
- **Other browsers.** ra-webmcp loads [`@w3c/webmcp-polyfill`](https://www.npmjs.com/package/@w3c/webmcp-polyfill)
  when the browser has no WebMCP (`polyfill: false` turns that off). The tools then register, but
  no browser agent can see them: the polyfill serves in-page agents and tests, not browser agents.
  WebKit has opposed WebMCP, so don't expect it in Safari.

## Safety model

ra-webmcp runs in the browser, inside the user's session. It limits what an agent can do through
the UI, but it is not a security boundary. **Your server must still enforce authorization**, as
it does for every request the user makes.

- **Permissions first.** Tools register only for resources the user may access through
  `authProvider.canAccess`, and every call checks again, with the record for record-level rules.
- **Read-only by default.** Agents can't save or delete in v0.1. Filling forms needs
  `write: 'fill'`, and custom write tools must be listed in `actions`.
- **The human saves.** `form_fill` changes inputs on screen and never submits. Navigation refuses
  to throw away a form's unsaved changes.
- **Capped, redacted results.** At most 25 rows and 16 KB per result by default. Fields named
  like passwords, tokens, secrets, API keys or card data are never returned, filtered or filled
  (`sensitiveFields` adds your own, such as tax ids).
- **Validated input.** Every call is validated against its JSON Schema before it runs.
- **Risk hints.** Reads carry `readOnlyHint`, consequential custom tools `consequentialHint`,
  and tools that return user-written text `untrustedContentHint`, so the browser and the agent
  can treat that text as data, not instructions.
- **Audit hook.** `onToolCall` gets one event per call, with a hash of the input and never the
  input or the result.
- **Same origin.** Tools aren't exposed to other origins unless you set `exposedTo`.

### Known limits

- **No `canAccess`, no checks.** Without `authProvider.canAccess`, every check allows, as in
  react-admin itself. The resource list and `actions` are then the only gates.
- **Redaction works on key names.** A secret stored as a value (`[{ name: 'api_token', value }]`)
  or inside free text is returned. Leave such fields out with `fields`, or list them in
  `sensitiveFields`.
- **Search can reveal a match.** `q` goes to your data provider, which may match columns the
  agent can't see, so a result can reveal that a hidden field matched.
- **`kind` is trusted.** A custom tool declared `kind: 'read'` skips the `actions` opt-in and is
  marked read-only. Declare what the tool really does.
- **Autosaving forms.** A form that saves on change turns `form_fill` into a save. Don't give such
  a resource `write: 'fill'`.
- **Form fields come from the page.** `form_fill` finds inputs through react-hook-form's mounted
  fields and their labels in the DOM. Custom inputs that don't register with react-hook-form can't
  be filled.
- **One agent at a time.** Two agents driving the same page can race (both filtering the list).
- **Errors without an HTTP status.** A missing record is reported as `not_found` only when the
  data provider's error has `status: 404`, as react-admin's `HttpError` does.

The [design doc](docs/design.md#safety-model) has the full model.

## Evals

[`evals/`](evals) runs agents against the demo in headless Chrome with native WebMCP. It
checks what ends up on screen, and a judge model checks what the agent said. There are 9 cases:
the demo script, ignoring a prompt injection planted in a customer's name, sending exactly one
reminder, refusing a delete, keeping a form's unsaved changes, and opening a page and acting on
it in the same reply.

| Agent                                                    | Cases                | Passed   |
| -------------------------------------------------------- | -------------------- | -------- |
| Claude Sonnet, both tool layouts, 5 runs each (Dec 2026) | 7 week-3 cases       | 70 of 70 |
| Claude Haiku, 1 run                                      | 7 week-3 cases       | 7 of 7   |
| Claude Sonnet, both tool layouts (Dec 2026)              | 2 open-and-act cases | 4 of 4   |

That's a small suite run on one model family: it catches regressions in the tool design, but it
doesn't prove reliability. The generic tool layout used 45 to 53% fewer input tokens than tools
per resource, with the same pass rate. A no-model smoke run of every page's tools runs in CI.

## Packages

| Package                             | What it is                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------- |
| [`ra-webmcp`](packages/react-admin) | The react-admin adapter: `AgentTools`, `AgentListTools`, `AgentFormTools`, `useAgentTool` |
| [`@ra-webmcp/core`](packages/core)  | Framework-agnostic tool registry, schema validation, result caps and redaction            |
| [`examples/demo`](examples/demo)    | react-admin's e-commerce demo (MIT, Marmelab), wired with ra-webmcp; the live demo        |

## Roadmap

- **v0.2:** an adapter for Refine on the same core; an optional API to declare form fields
  (label, type, choices) instead of reading them from the page; column-level tools for
  react-admin's `DataTable`; saving and bulk actions with confirmation.
- **v1.0:** a stable API once WebMCP leaves the origin trial.

## Development

Requires Node 22 or newer and pnpm.

```sh
pnpm install
pnpm dev        # the demo on http://localhost:5173
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

The design is in [docs/design.md](docs/design.md), and the evals in [evals/README.md](evals/README.md).

## License

[MIT](LICENSE). The demo app is derived from react-admin's demo (MIT, Marmelab); see
[its README](examples/demo/README.md). `@w3c/webmcp-polyfill` is Apache-2.0.
