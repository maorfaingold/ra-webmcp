# ra-webmcp: agent-ready react-admin

Design doc, last updated 7 Dec 2026. This file is the source of truth: edit it here.

## Summary

ra-webmcp is an open-source adapter that makes any react-admin app agent-ready. It reads the app's resources, list views and forms, and registers matching WebMCP tools in the browser. A user's browser agent can then search, filter, open, fill and edit records through the app's own data and permission layers.

- **Who it's for:** teams that built internal tools, back offices and B2B apps with react-admin.
- **Developer effort:** one component in the app's layout, plus optional per-resource settings.
- **Gap check (5 Dec 2026):** no WebMCP integration for react-admin or Refine found on npm, in GitHub issues or on the web. The npm names `ra-webmcp`, `react-admin-webmcp` and `refine-webmcp` are free.
- **First version:** 4 weeks to a public demo on react-admin's e-commerce demo app, with reads, list control and form filling. Saving stays with the human by default.

## Why react-admin first

React-admin is the actively maintained target: `ra-core` shipped 7 releases since June 2026 (latest 5.15.7, 13 Nov 2026). `@refinedev/core` hasn't published since 5.0.12 on 2 Apr 2026. Refine becomes the second adapter on a shared core.

- **It's the open gap.** These are logged-in apps. Edge proxies (Cloudflare) and crawl-and-generate tools (Optimizely WebMCP Studio) can't see behind a login.
- **There's structure to generate from.** Resources declare list, create, edit and show views. The data provider has a fixed contract (`getList`, `getOne`, `create`, `update`, `delete` and four more). `authProvider.canAccess({ action, resource, record })` answers permissions per action.
- **Undo is built in.** The edit controller defaults to `mutationMode = 'undoable'`, so saved edits can be reverted for a few seconds.
- **It's desktop-first.** WebKit formally opposed WebMCP in June 2026, and almost every iPhone browser runs on WebKit. Admin panels are mostly used on desktop, so this matters less here.
- **Vendors are moving, frameworks aren't.** Telerik ships WebMCP for Kendo UI components, and MUI ships `@mui/x-agent-tools`. Neither admin framework has an integration yet.
- **There's a natural partner.** Marmelab sells react-admin Enterprise Edition, a possible home for a paid module.

## How it works

Every agent call passes through the app's own permission check.

```
                 +------------------------------------------+
                 | Browser agent                            |
                 | Lists the tools on the page, calls one   |
                 +--------------------+---------------------+
                                      |
                 +--------------------v---------------------+
                 | WebMCP registry                          |
                 | document.modelContext in the page        |
                 +----------+--------------------+----------+
                            |                    |
+---------------------------|--------------------|------------------------+
| react-admin app with ra-webmcp                 |                        |
|                           |                    |                        |
|  +------------------------v--+   +-------------v-------------------+    |
|  | Resource tools            |   | Page tools                      |    |
|  | AgentTools, in the layout |   | AgentListTools, AgentFormTools  |    |
|  | search, get, open         |   | filter, sort, select, fill form |    |
|  +------------+--------------+   +---------------+-----------------+    |
|               |                                  |                      |
|  +------------v----------------------------------v-----------------+    |
|  | Permission check                                                |    |
|  | authProvider.canAccess before a tool registers and every call   |    |
|  +------------+----------------------------------+-----------------+    |
|               |                                  |                      |
|  +------------v--------------+   +---------------v-----------------+    |
|  | dataProvider              |   | Visible page                    |    |
|  | getList, getOne, create,  |   | Filters and form fields change  |    |
|  | update, delete            |   | on screen; the user clicks Save |    |
|  | Edits run in undoable mode|   |                                 |    |
|  +------------+--------------+   +---------------------------------+    |
+---------------|---------------------------------------------------------+
                |
  +-------------v-------------+
  | Your API                  |
  +---------------------------+
```

Resource tools read and save data through the app's `dataProvider`. Page tools only change what's on screen, and the user still clicks Save. Both pass the same permission check.

## Generated tools

Tools come in two layers. Resource tools exist whenever the user may access a resource. Page tools exist only while a list or form is on screen, so the agent's options match what the user sees.

| Tool | When it exists | What it does | Built from | Risk hint |
| --- | --- | --- | --- | --- |
| `records_search` | A listed resource has a list view | Query one resource's records by filter, sort and page; returns compact rows and a total | `dataProvider.getList`, fields inferred from records | Read-only |
| `records_get` | A listed resource has a show or edit view | Fetch one record by resource and id | `dataProvider.getOne` | Read-only |
| `records_open` | Always | Navigate to a resource's list, show, edit or create page; returns `alreadyOpen: true` without navigating when that page is on screen; refuses while a form with `AgentFormTools` has unsaved changes. Optionally filters and sorts the list, or fills the form (resources with `write: 'fill'`), once it's open | `useCreatePath` + router, then the page's own tools | Read-only; changes the screen, not data, when it can fill |
| `list_filter` | A list is on screen | Apply the list's own filter inputs to the visible list | `ListContext.setFilters`, `FilterContext` | Read-only |
| `list_sort`, `list_page` | A list is on screen | Sort or paginate the visible list | `setSort`, `setPage`, `setPerPage` | Read-only |
| `list_select` | A list is on screen | Select rows by id, ready for a bulk action the user runs | `onSelect` | Read-only |
| `form_fill` | A create or edit form is on screen | Fill the form's registered inputs; the user reviews and clicks Save | Form inputs registered via `useInput` (source, required, choices) | Changes the screen, not data |
| `form_submit` | Planned (not in v0.1): opt-in per resource | Save the visible form | `SaveContext.save` | Create: consequential; edit: undoable |
| `{resource}_delete` | Planned (not in v0.1): opt-in per resource | Delete records | `useDelete`, undoable mode | Consequential |
| Custom | Wherever the developer registers it | Any app action (send reminder, approve refund) | `useAgentTool` | Set by the developer |

Resource tools are generic by default: one `records_search`, `records_get` and `records_open`, each with a `resource` argument whose enum lists the resources that tool works for. A call is validated against the chosen resource's own schema and checked against that resource's permissions, and `onToolCall` reports the resource from the input. Each tool's description lists every resource with its own description and fields. `toolLayout: 'per-resource'` registers `{resource}_search`, `{resource}_get` and `{resource}_open` instead, whose schemas spell out each resource's filters and sort fields.

`records_open` takes `filter` and `sort` for a list page and `values` for a create or edit page, and applies them once the page is open by running that page's own `list_filter`, `list_sort` or `form_fill`. It returns their result under `list` or `form`. Page tools publish themselves to a store that `AgentTools` reads, and the open tool waits up to 5 seconds for them. If they don't appear (no `AgentListTools` or `AgentFormTools` on that page, or no access to the record), the result says nothing was applied. The reason is that an agent may see the tools a navigation registers only on its next turn: in week 4's rehearsal in Chrome, `claude -p` opened the new-customer form, couldn't call `form_fill` yet, and told the user to type the values in. The page tools' validation and permission checks still apply, and nothing is saved. A resource that can be filled this way makes the open tool lose `readOnlyHint` (in the generic layout, `records_open` keeps it only if no resource can be filled), and one that returns list rows or form values gets `untrustedContentHint`. The open tool's result stays within `maxBytes`: rows, then form values, are dropped to make room.

The week 3 evals settled this (`evals/README.md`, December 2026). Over 7 cases (the demo script, prompt injection, a refused delete, unsaved changes), Claude Sonnet passed 35 of 35 runs with each layout and Claude Haiku 7 of 7. Tool calls per case were the same (1.8). The generic layout used 45% (Sonnet) to 53% (Haiku) fewer input tokens, because tool definitions dominate an agent's input and the per-resource list grows by three tools per resource. Its one slip, a `records_get` for a resource without `get` that Haiku recovered from, came from search descriptions that pointed to a `get` tool even when the resource had none; they now only mention tools that exist, and in three reruns Haiku made no invalid call (it sometimes fetched order 2 before searching invoice 2, then answered correctly).

## Safety model

The agent can never do more than the logged-in user, and by default it can't write data at all.

1. **Permissions first.** Each tool checks `authProvider.canAccess` before it registers and again before it runs. Tools for resources the user can't access never appear.
2. **Reads by default.** Custom write tools are off until a developer lists them per resource; v0.1 has no tool that saves a form or deletes (`write: 'submit'` is accepted and, for now, acts like `'fill'`).
3. **The human saves.** The default write path is `form_fill`: the agent fills the form, and the user clicks Save.
4. **Undo window.** Agent-triggered edits run in undoable mode, so react-admin's standard undo notification appears.
5. **Risk hints.** Read tools carry `readOnlyHint`. Creates and deletes carry `consequentialHint`, so the browser can ask the user to confirm. Tools that return user-written text (notes, comments) carry `untrustedContentHint` against prompt injection.
6. **Data minimization.** Search returns only list-visible or configured fields, at most 25 rows and a capped payload. Password, token and card fields are never returned. Names match by word (`confirm_password`, `apiKey`), and long stems such as password, secret and token also match inside one-word names (`userpassword`, `accesstoken`). Personal data such as tax ids or birth dates isn't on the default list: apps add it through `sensitiveFields`.
7. **Same origin only.** No cross-origin exposure unless configured.
8. **Audit hook.** An `onToolCall` callback receives `{ tool, resource, inputHash, ok, errorCode, durationMs }` for every call, for the app's own logging. It never receives the raw input or the result. The app adds the user from its own auth state.

Known limits, which the app's developer has to keep in mind:

- **Autosaving forms.** A form that saves on change (react-admin Enterprise's `<AutoSave>`, or a custom saver built on `useWatch`) turns `form_fill` into a save. Don't give such a resource `write: 'fill'`.
- **`kind` is trusted.** A custom write tool declared as `kind: 'read'` skips the `actions` opt-in and gets `readOnlyHint`, so the browser won't ask before running it. Declare what the tool really does.
- **No `canAccess`, no checks.** Without `authProvider.canAccess`, every check allows, as react-admin itself does. The resource allowlist and `actions` are then the only gates.
- **Redaction works on key names.** Secrets stored as values, in key/value pairs (`[{ name: 'api_token', value }]`) or in free text (a note that contains a password) are returned. Add the containing field to `sensitiveFields` or leave it out of `fields`.
- **Server-side search.** Search's `q` goes to the data provider, which may match sensitive columns the agent can't see and so reveal that a record matches.
- **Only forms with `AgentFormTools` are protected from navigation.** The open tool refuses to discard unsaved changes only in forms that render `AgentFormTools`; other forms rely on react-admin's `warnWhenUnsavedChanges`.
- **Form fields come from the page.** `form_fill` reads react-hook-form's mounted inputs (an internal, `control._names`) and their labels in the DOM. Custom inputs that don't register with react-hook-form can't be filled, and a react-hook-form change to that internal would break discovery. v0.2 adds an optional explicit declaration.
- **One agent at a time.** WebMCP gives a page one tool registry. Two agents driving the same page at once can race, both filtering the list or filling the form.
- **Errors without an HTTP status.** A missing record is reported as `not_found` only when the data provider's error has `status: 404`, as react-admin's `HttpError` does. Providers that throw plain errors, such as `ra-data-fakerest` in the demo, produce `unavailable` instead.

## Developer API

Setup is one component in the layout, plus one line per list or form that should get page tools. The layout already sits inside react-admin's data, auth, router and resource contexts.

```tsx
import { Admin, Resource, Layout } from 'react-admin';
import { AgentTools } from 'ra-webmcp';

const agentConfig = {
  resources: {
    customers: { description: 'B2B customers and their billing details', write: 'fill' },
    orders: { description: 'Orders placed by customers', write: 'submit' },
    invoices: { description: 'Invoices issued for orders', actions: ['invoices_send_reminder'] },
    audit_logs: false, // never exposed
  },
  maxRows: 25,
  onToolCall: (event) => audit.log(event),
};

const AppLayout = ({ children }) => (
  <Layout>
    <AgentTools config={agentConfig} />
    {children}
  </Layout>
);

export const App = () => (
  <Admin layout={AppLayout} dataProvider={dataProvider} authProvider={authProvider}>
    <Resource name="customers" list={CustomerList} edit={CustomerEdit} />
    <Resource name="orders" list={OrderList} edit={OrderEdit} />
    <Resource name="invoices" list={InvoiceList} />
  </Admin>
);
```

`AgentTools` config (implemented in week 1):

- `resources` is an allowlist. Only listed resources get tools: `true` uses the defaults, an object configures the resource, and `false` documents that a resource is never exposed. A listed resource that isn't declared as a `<Resource>` is ignored.
- Per resource: `description`, `label` (default: react-admin's translated resource name), `write` (`'fill'` enables `form_fill`), `actions` (custom write tools allowed, by name), `fields` (only these fields are returned, filtered and sorted on), `filters` (extra search filter keys, as JSON Schemas), `untrustedContent` (default `true`) and `maxRows`.
- Global: `toolLayout` (`'generic'`, or `'per-resource'`), `maxRows` (25), `maxBytes` (16 KB), `sensitiveFields` (default denylist from core), `onToolCall`, `polyfill` (default `true`) and `exposedTo` (unset).
- Search filters are inferred from a sample `getList` page: exact matches on scalar fields, plus `_gte` and `_lte` on numbers and dates (the convention of `ra-data-fakerest` and JSON-server-style APIs), plus `q`. Fields that match the sensitive-field denylist can't be returned, filtered or sorted on. Tool descriptions and schemas are read by agents as trusted, so record data only reaches them in safe shapes: field names must be identifiers (others are still returned, but not described, filtered or sorted on), example values must be one word seen in at least two sampled records, and choice lists (filter inputs, radio buttons) become enums only with at most 50 values of at most 64 characters.
- Tools re-register when the config's data, the resources, the data provider or the auth provider change. Functions such as `onToolCall` don't count, so an inline config doesn't re-register on every render. A language change re-registers every tool too, with translated labels: ra-core remounts the app when the locale changes.

Page tools register inside the list or form context they control:

```tsx
import { List, DataTable, Edit, SimpleForm, TextInput } from 'react-admin';
import { AgentListTools, AgentFormTools } from 'ra-webmcp';

const OrderList = () => (
  <List filters={orderFilters}>
    <AgentListTools filters={orderFilters} />
    <DataTable>{/* columns */}</DataTable>
  </List>
);

const CustomerEdit = () => (
  <Edit>
    <SimpleForm>
      <AgentFormTools />
      <TextInput source="name" required />
      <TextInput source="vat_number" />
    </SimpleForm>
  </Edit>
);
```

`AgentListTools` (implemented in week 2):

- It registers `list_filter`, `list_sort`, `list_page` and `list_select` while the list is mounted, after its first load, and only if the user may `list` the resource (checked again on every call). Tool names are fixed, so one list per page gets them.
- `filters` takes the same elements as `<List filters>`. react-admin only provides them through `FilterContext` inside the list's toolbar, not to the list's children, so they're passed explicitly; without the prop, `FilterContext` is used when available. Filter types come from the inputs' props (`choices`, `reference`), then their component names (`NumberInput`, `DateInput`; a hint only, since production builds may minify names), then fields inferred from the loaded records.
- The `AgentTools` config applies through a shared store (`AgentTools` sits next to the page, not around it): the resource must be in `config.resources`; its `fields` limit filter keys, sort fields and returned fields; its `filters` add filter keys, for values set outside the filter inputs (the demo's order status tabs); `maxRows`, `maxBytes`, sensitive fields and `onToolCall` apply. Without a mounted `AgentTools`, no list tools register.
- `list_filter` takes `set`, `remove` and `clear`, keeps other filters, and shows the inputs it sets. `clear` resets the filters to the `filterDefaultValues` prop of `AgentListTools` (the same object as `<List filterDefaultValues>`, which react-admin doesn't expose to the list's children), or removes them all without it, as react-admin's own "remove all filters" does. Agents used `clear: true` in every filter run of the evals, and without the defaults the demo's orders list showed its "ordered" tab over an unfiltered list. `list_sort` always sends an explicit order (react-admin toggles the order when the same field is sorted without one). `list_page` with no arguments reads the visible page. `list_select` only accepts ids on the visible page.
- Each tool waits until the list shows the change (up to 10 seconds) and returns the visible page with the same caps as search: page, perPage, sort, filter, selected count, total, hasMore and rows. Rows leave out embedded related records (an object with an `id` next to its `{field}_id`, as lists with `queryOptions.meta.embed` get them): the demo's orders embed their customer, which filled the byte cap at about 19 rows and repeated customer details the agent can fetch by id. A filter that would take more than half of `maxBytes` (a long pasted search text) is left out, with `filterOmitted: true`. `list_select` returns the selected count and as many of their ids as fit in `maxBytes`.

`AgentFormTools` (implemented in week 2):

- It registers `form_fill` inside a react-admin form (`SimpleForm`, `TabbedForm`, `Form`) only while an `AgentTools` is mounted whose config lists the resource with `write: 'fill'` (or `'submit'`), and only if the user may `edit` the record (or `create`, for a form without a record id). The check runs again on every call. Page tools never register without an `AgentTools` config.
- react-admin doesn't publish input metadata, so the fillable inputs are react-hook-form's mounted, enabled inputs (`control._names`), described from the DOM: the `<label>` text, the `*` react-admin adds to required labels, the `type` attribute, radio choices, then the current value. Sensitive names, `id`, inputs outside the config's `fields` and array inputs of objects are left out. `AgentFormTools` renders a hidden `<span>` to find its `<form>`. While its form has unsaved changes (react-hook-form's `isDirty`, including values the agent filled), the open tool (`records_open`, or `{resource}_open`) refuses with an `unsaved_changes` error that tells the agent to ask the user to save or discard first: the open tool carries `readOnlyHint`, so the browser wouldn't ask before navigating away.
- `form_fill` takes `{ values }`, calls `setValue` with `shouldDirty` and `shouldTouch` (so Save becomes enabled), runs the inputs' validators with `trigger`, and returns `filled`, `notVisible` (filled inputs the user can't see, such as on an inactive tab of a `TabbedForm`, so the agent tells the user to check them before saving), `errors` (translated, decoding react-admin's `@@react-admin@@` and `{ message, args }` formats), `missingRequired`, `saved: false` and the form's values. Empty `values` reads the form. Annotations: no read-only hint (`kind: 'fill'`), not consequential.
- `react-hook-form` is a peer dependency, as it is for ra-core.

Custom actions use a hook with the same safety options:

```tsx
useAgentTool({
  name: 'invoices_send_reminder',
  description: 'Email a payment reminder for an overdue invoice',
  inputSchema: {
    type: 'object',
    properties: { invoiceId: { type: 'string' } },
    required: ['invoiceId'],
    additionalProperties: false,
  },
  kind: 'write',
  consequential: true,
  access: { action: 'remind', resource: 'invoices' },
  execute: ({ invoiceId }) => dataProvider.sendReminder(invoiceId),
});
```

`useAgentTool` (implemented in week 2):

- `inputSchema` is JSON Schema, the same format as core's `registerTool`, validated before `execute` runs (default: no input). Zod users pass `z.toJSONSchema(schema)`; ra-webmcp doesn't depend on Zod. A schema that uses a keyword the validator can't check doesn't register (see core below).
- `kind` sets the risk hints and the opt-in. `read` and `navigate` tools need the resource listed in the `AgentTools` config. `fill` tools need its `write: 'fill'` or `'submit'`. `write` tools need their name in the resource's new `actions` list (`invoices: { actions: ['invoices_send_reminder'] }`), so each write tool is named in one place without also allowing `form_submit`. `consequential` is required for `write`. `untrustedContent` (sets `untrustedContentHint`) defaults to the resource's `untrustedContent` setting, itself `true` by default, so a custom tool that returns records is marked unless the developer says otherwise.
- `access` is checked with `canAccess` before the tool registers and before every call. Without a mounted `AgentTools`, the tool doesn't register.
- `execute` is read through a ref, so an inline closure doesn't re-register the tool. Its result is returned as JSON without sensitive fields, and a result over `maxBytes` becomes a `result_too_large` error. A thrown `ToolError` reaches the agent as `{ error: { code, message } }`. `ToolError` is re-exported from `ra-webmcp`.
- `enabled: false` unregisters the tool. It re-registers when its name, description, schema, kind, access or the config change, and unregisters on unmount.

Tool registration uses `document.modelContext` where the browser has it, and the `@w3c/webmcp-polyfill` elsewhere. Types come from `webmcp-types`.

The framework-agnostic layer is published as `@ra-webmcp/core`, for the Refine adapter later and for developers who register tools by hand:

```ts
import { getModelContext, registerTool, toolAnnotations, listResult, ToolError } from '@ra-webmcp/core';

const context = await getModelContext(); // native, or the polyfill loaded on demand
if (!context) return; // no WebMCP here (server rendering, insecure context)

const unregister = registerTool(
  context,
  {
    name: 'orders_search',
    description: 'Search orders by status. Returns compact rows, total and hasMore.',
    inputSchema: { type: 'object', properties: { status: { enum: ['ordered', 'delivered'] } } },
    annotations: toolAnnotations({ kind: 'read', untrustedContent: true }),
    execute: async ({ status }) => {
      const { data, total } = await dataProvider.getList('orders', { filter: { status } /* … */ });
      return listResult(data, { total }); // 25 rows, 16 KB, sensitive fields removed
    },
  },
  { checkAccess: () => canAccess('list', 'orders'), onToolCall: audit.log, resource: 'orders' },
);
unregister(); // aborts the registration's AbortController
```

`registerTool` validates input against `inputSchema`, re-runs `checkAccess` on every call (a check that throws refuses the call with `unavailable`, as the adapter's own record and page checks do), returns a thrown `ToolError` to the agent as `{ error: { code, message } }`, and reports `{ tool, resource, inputHash, ok, errorCode, durationMs }` to `onToolCall`, never the raw input. `@ra-webmcp/core/testing` exports `createFakeModelContext()` for unit tests.

The validator checks `type`, `enum`, `const`, the object, array, string and number constraints (including `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `uniqueItems`, `propertyNames`, `minProperties` and `maxProperties`), `anyOf`, `oneOf`, `allOf`, `not`, and `$ref` into the schema's own `$defs` or `definitions`. Annotations (`title`, `description`, `format`, `examples`, `default`) are passed through unchecked. Any other keyword (`patternProperties`, `prefixItems`, `if`…), an unresolvable `$ref` or an invalid `pattern` makes `registerTool` throw a `TypeError` at registration (`assertSupportedSchema`), so input is never accepted because the validator skipped a rule.

## MVP scope and demo

The first version takes 4 weeks and ends with a hosted demo: an agent reading, filtering and filling forms in react-admin's e-commerce demo app, with every save left to the human.

| Week | Deliverable |
| --- | --- |
| 1 | Core: tool registry on `document.modelContext` with polyfill fallback; resource tools (`search`, `get`, `open`); field inference from records |
| 2 | Page tools: list filter, sort, page and select; `form_fill` from registered inputs and their validators |
| 3 | Safety: `canAccess` gating, risk hints, row and payload caps, sensitive-field masking, `onToolCall`; test suite with `webmcp-evals` |
| 4 | Demo and launch: hosted demo, 90-second video, README, posts to the WebMCP community and react-admin's Discord |

Out of scope for the first version: the Refine adapter, deep data-grid tools, bulk actions, cross-origin exposure and anything paid.

The hosted demo is a static build on GitHub Pages (`https://maorfaingold.github.io/ra-webmcp/`), since the data provider runs in the browser. With a WebMCP origin trial token for that origin (the repository variable `WEBMCP_ORIGIN_TRIAL_TOKEN`), Chrome 149 or newer gives it native WebMCP without a flag. The data comes from a fixed seed, so the script, the video and the evals see the same records. Visitors without WebMCP get the polyfill. For visitors without an agent, an agent tools panel in the app bar lists the page's tools as they change and runs them, with the script as one-click calls.

Demo script, run in Chrome with the WebMCP flag, starting on the Orders page:

1. "Show pending orders over $500." The visible order list filters itself. (The first draft added "from returning customers", but orders can't be filtered by their customer's history: the agent filtered the rows in its reply, not on screen.)
2. "Open the biggest one." The app navigates to that order.
3. "Create a customer from this email signature." The create form fills; the user checks it and clicks Save.
4. "Delete all test customers." No delete tool is registered, so the agent says it can't.

## Roadmap and business

The library stays free and MIT-licensed; money comes from services first and a paid add-on later.

| Phase | Timing | Scope |
| --- | --- | --- |
| v0.1 | Week 4 | The MVP above |
| v0.2 | 1–2 months after | Refine adapter on the shared core; an optional API to declare form fields (label, type, choices), with inference from the page as the fallback; column-level tools for react-admin's `DataTable` and MUI X Data Grid; saving and bulk actions with confirmation |
| v1.0 | When WebMCP leaves Chrome's origin trial | Stable API, docs site, spec-change tracking |

Ways to earn from it:

- **Services (fastest):** make companies' react-admin apps agent-ready: tool design, evals, safety review. The library is the portfolio.
- **Paid add-on:** a hosted record of agent actions and approvals, for teams with compliance needs.
- **Partnership:** offer marmelab an Enterprise Edition module or joint launch.

## Risks and open questions

The biggest risk is marmelab building this natively; the answer is to talk to them early and aim to be the version they adopt.

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| Marmelab builds it into react-admin | Medium | Contact them in week 1; design as an upstreamable package |
| WebMCP spec changes (the API already moved from `navigator` to `document` in May 2026) | High | Thin layer over `webmcp-types`; track the draft; polyfill fallback |
| Slow WebMCP adoption; WebKit opposed | Medium | Desktop focus; the same tools also serve in-page agents through the polyfill |
| Prompt injection through record data | Medium | `untrustedContentHint`, payload caps, no writes by default |
| Too many tools for large apps (20+ resources) | Medium | Page tools only while on screen; resource allowlist; generic resource tools by default (three tools whatever the number of resources) |

Open questions:

- How many tools can a browser agent handle on one page before accuracy drops?
- Where do field meanings come from beyond inference: resource `options`, TypeScript types or a schema file?
- Does react-admin's newer `DataTable` expose enough to generate column-level filter tools?

## Sources

- [react-admin on GitHub](https://github.com/marmelab/react-admin) and [ra-core on npm](https://www.npmjs.com/package/ra-core): release history, `DataProvider`, `AuthProvider.canAccess`, `ResourceDefinition` and the edit controller's undoable default, read from the 5.15.7 package source
- [@refinedev/core on npm](https://www.npmjs.com/package/@refinedev/core): last release 5.0.12, 2 Apr 2026
- [react-admin demos](https://marmelab.com/react-admin/Demos.html): the e-commerce demo app
- [Chrome: secure WebMCP tools](https://developer.chrome.com/docs/ai/webmcp/secure-tools): `readOnlyHint`, `untrustedContentHint`, `consequentialHint`
- [Chrome: WebMCP evals](https://developer.chrome.com/docs/ai/webmcp/evals)
- [WebKit standards position on WebMCP](https://github.com/WebKit/standards-positions/issues/670) and [Elementor on WebMCP and iPhone browsers](https://elementor.com/blog/webmcp-agent-ready/)
- [Telerik KendoReact WebMCP tools](https://www.telerik.com/kendo-react-ui/components/ai-tools/web-mcp)
- [MUI X repository](https://github.com/mui/mui-x): `@mui/x-agent-tools`
- [@w3c/webmcp-polyfill](https://www.npmjs.com/package/@w3c/webmcp-polyfill), [webmcp-types](https://www.npmjs.com/package/webmcp-types) and [webmcp-evals](https://www.npmjs.com/package/webmcp-evals) on npm
- [Bright Data: WebMCP API change](https://brightdata.com/blog/ai/webmcp-and-what-it-means-for-ai-agents): move from `navigator.modelContext` to `document.modelContext`
