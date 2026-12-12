# ra-webmcp

Open-source adapter that makes react-admin apps agent-ready. It reads an app's resources, lists and forms and registers matching WebMCP tools in the browser, so a user's browser agent can search, filter, open and fill records through the app's own data and permission layers.

The full design is in `docs/design.md`. Read the relevant section before any architectural change.

## Status

Weeks 1–3 of the 4-week MVP are done; week 4 is next. The plan is in `docs/design.md`, section "MVP scope and demo".

- Week 1: core registry, resource tools (`search`, `get`, `open`), field inference
- Week 2: page tools (`list_filter`, `list_sort`, `list_page`, `list_select`, `form_fill`)
- Week 3: safety hardening, evals with `webmcp-evals`
- Week 4: hosted demo, video, README, launch

## Repo layout (pnpm workspace)

- `packages/core`: framework-agnostic. Tool registry over `document.modelContext`, polyfill loading, JSON Schema helpers, safety helpers (caps, redaction, hints), `onToolCall` plumbing. No React or react-admin imports here.
- `packages/react-admin`: the adapter, published as `ra-webmcp`. Exports `AgentTools`, `AgentListTools`, `AgentFormTools`, `useAgentTool`. Depends on `core`; `ra-core`, `react-hook-form` and React are peer dependencies.
- `examples/demo`: react-admin's e-commerce demo (MIT, vendored at v5.15.7) wired with ra-webmcp, used for manual testing and the public demo (GitHub Pages, `.github/workflows/pages.yml`; data from a fixed seed; an agent tools panel for visitors without an agent). Its Vite config aliases `ra-webmcp` and `@ra-webmcp/core` to their sources, so `pnpm dev` needs no build.
- `evals`: webmcp-evals suites against the demo's eval build (`VITE_EVALS=1`: signed in, seeded data, a planted prompt injection). Not part of `pnpm test`. See `evals/README.md`.

Workspace packages resolve each other through a `source` export condition (`customConditions` in `tsconfig.base.json`) and Vitest aliases, so typecheck and tests run without building first.

Do not create `packages/refine` yet. It's planned for v0.2.

## Stack

- TypeScript (strict), ESM only
- React 18 or 19, react-admin `^5.15` (peer dependency; current 5.15.7)
- Node 22 or newer, pnpm workspaces
- Vite for the demo; tsup for package builds
- Vitest, Testing Library and jsdom for tests; Playwright for end-to-end tests later
- `webmcp-types` for WebMCP types; `@w3c/webmcp-polyfill` as the fallback when the browser has no WebMCP

## Commands

Run from the repo root:

- Install: `pnpm install`
- Build all packages: `pnpm build` (tsup, `packages/*` only)
- Test: `pnpm test` (Vitest in every workspace package)
- Typecheck: `pnpm typecheck` (`tsc` in every workspace package)
- Lint: `pnpm lint` (ESLint, then `prettier --check`)
- Format: `pnpm format`
- Run the demo: `pnpm dev` (Vite on http://localhost:5173)
- Evals: `pnpm --filter demo build:evals && pnpm --filter demo preview:evals` (port 5174), then `pnpm --filter evals smoke` (no model), `pnpm --filter evals claude --model sonnet` (agent runs through `claude -p` on a Claude subscription, no API key) or `pnpm --filter evals simulate --model <provider:model>` (needs a provider API key). `pnpm --filter evals summarize` tabulates the reports.
- One package only: `pnpm --filter ra-webmcp test`, `pnpm --filter @ra-webmcp/core build`

Toolchain notes:

- TypeScript is pinned to `~6.0`: typescript-eslint doesn't support TypeScript 7 yet.
- pnpm enforces a minimum release age. Don't add `minimumReleaseAgeExclude` entries; pick an older version instead.
- `react-router` must stay on `^7` (ra-core 5.15 doesn't accept 8).

## WebMCP API (current draft)

Verify against `webmcp-types` before changing anything here. If the types and this file disagree, trust the types and update this file in the same change.

- The entry point is `document.modelContext`, not `navigator.modelContext` (the API moved in May 2026). Feature-detect it, and load the polyfill only when it's missing.
- `await document.modelContext.registerTool(tool, { signal })` returns a Promise. There is no unregister method: a tool is removed by aborting the `AbortController` whose `signal` was passed. Use one controller per React effect and abort it in the cleanup.
- A tool is `{ name, title?, description, inputSchema?, outputSchema?, annotations?, execute }`.
  - `name`: 1 to 128 characters, ASCII letters, digits, `_`, `-` or `.`
  - `inputSchema` and `outputSchema`: JSON Schema objects
  - `annotations`: `{ readOnlyHint?, untrustedContentHint?, consequentialHint?, debugging? }` (`debugging` marks developer-only tools; we don't use it)
  - `execute(input, { signal })`: returns the result; respect `signal` for cancellation
- Never pass `exposedTo` (cross-origin exposure) unless the developer's config explicitly asks for it.
- `modelContext` dispatches `toolchange`, `toolactivated` and `toolcancel` events.
- The page itself can list and run its tools: `getTools()` returns `Tool` snapshots, and `executeTool(tool, input)` resolves with the result as a JSON string. Chrome 159 and the polyfill both implement them; the demo's agent tools panel uses them.
- Registering a name that's already registered, or an invalid name, rejects with `InvalidStateError`. Aborting the signal while registration is still pending also rejects the registration promise.
- Nothing validates input against `inputSchema`: every `execute` must validate its own input (`registerTool` in core does this).
- An `execute` that throws makes the call fail with a generic `OperationError`; the agent never sees the message. Expected failures are returned as `{ error: { code, message } }` results instead (`ToolError` in core).
- WebMCP, native or polyfilled, needs a secure context (HTTPS or localhost). jsdom doesn't implement `isSecureContext`, so tests that use the real polyfill define it.
- `@w3c/webmcp-polyfill` is Apache-2.0 (a dependency, not copied code). `webmcp-types` is MIT.

## react-admin facts we rely on (ra-core 5.15.7)

- Resources: `useResourceDefinitions()` returns `{ name, hasList, hasEdit, hasShow, hasCreate, options, recordRepresentation }` per resource.
- Data: `useDataProvider()` with `getList`, `getOne`, `getMany`, `getManyReference`, `create`, `update`, `updateMany`, `delete`, `deleteMany`. Tools always go through the app's data provider and never call the API directly.
- Permissions: `authProvider.canAccess({ action, resource, record })`, through `useCanAccess` and `useCanAccessCallback`. When an auth provider has no `canAccess`, mirror react-admin's own behavior (check the `useCanAccess` source).
- Lists: `useListContext()` gives `data`, `total`, `filterValues`, `setFilters`, `setSort`, `setPage`, `setPerPage`, `onSelect`. The list's filter inputs come from `FilterContext`, which `<List>` only provides inside its toolbar (`ListToolbar`), not to its children. `setFilters(filters, displayed, debounce)` drops empty values; `setSort` toggles the order when the field is already sorted and no order is given; `setPerPage` resets to page 1.
- Forms: react-hook-form under the hood (a peer dependency of ra-core, and of ra-webmcp). Inputs register through `useInput({ source, validate, isRequired })`, which publishes no metadata: mounted names are in react-hook-form's `control._names`, and labels, the required `*` and input types are only in the DOM. Input-level errors are encoded as `@@react-admin@@` + JSON, form-level (`validate` on the form) errors as `{ message, args }`; both are translation keys (see `ValidationError`). Saving goes through `SaveContext` (`save`).
- Navigation: `useCreatePath` with the router's navigate, or `useRedirect`.
- The edit controller's default `mutationMode` is `'undoable'`.
- A locale change remounts everything inside `I18nContextProvider` (it bumps a React `key`), so tools re-register with translated labels without watching the locale.
- Field inference: ra-core exports `inferTypeFromValues` and `getValuesFromRecords`.

## Safety rules (non-negotiable)

1. A tool can never do more than the logged-in user. Check `canAccess` before registering a tool and again inside `execute`.
2. Read-only by default. `form_submit`, deletes and custom write tools need an explicit opt-in per resource in the config (`write: 'fill'` for `form_fill`, `actions: [toolName]` for custom write tools). Page and custom tools never register without a mounted `AgentTools`.
3. The default write path is `form_fill`: the agent fills the form, and the human clicks Save.
4. Annotations: `readOnlyHint` on reads; `consequentialHint` on creates, deletes and anything irreversible; `untrustedContentHint` on tools that return user-written text.
5. Output caps: at most 25 rows by default (`maxRows`) and a capped serialized size (default 16 KB, configurable). Never return fields that match the sensitive-field denylist (password, token, secret, api key, card, CVV, IBAN and similar; configurable).
6. No `exposedTo` by default. No network calls from tools except through the data provider.
7. Every `execute` reports to `onToolCall({ tool, resource, inputHash, ok, durationMs })`. Never log raw inputs by default.
8. Tools unregister when their component unmounts. No tool may outlive the page or route that registered it.

## Conventions

- Tool names: resource tools are `records_search`, `records_get` and `records_open` with a `resource` argument (the default, `toolLayout: 'generic'`), or `{resource}_{verb}` with `toolLayout: 'per-resource'` (`orders_search`); `list_*` and `form_*` for page tools. Sanitize resource names to `[a-z0-9_]`.
- Descriptions are written for an LLM: what the tool does, when to use it, what it returns. Include the resource's label and the description from the config.
- Results are compact JSON. List results include `total` and `hasMore`.
- Tests live next to the code as `*.test.ts` or `*.test.tsx`. Every tool gets tests for registration gating, input schema, the happy path, permission denial and output caps.
- A public API change also updates `docs/design.md` ("Developer API") and the README.
- Small, focused commits with conventional commit messages (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).

## Working agreements

- Re-read the relevant section of `docs/design.md` before starting a task.
- Run typecheck and tests before calling a task done.
- Ask before adding a runtime dependency to `packages/core` or `packages/react-admin`.
- Don't copy code from other WebMCP projects (for example `@webmcp-agents`) without checking the license and noting the source.
- The demo may reuse code from react-admin's MIT-licensed examples; keep their license notice.

## Testing in a real browser

- Use Chrome with WebMCP turned on: set `chrome://flags/#enable-webmcp-testing` to Enabled and relaunch. The flag is enough for `localhost`. Safari has no WebMCP.
- The hosted demo will need an origin trial token, because Chrome's WebMCP origin trial runs from Chrome 149.
- To see the tools: DevTools → Application → WebMCP. "Available Tools" lists what the page registered (select one, fill its inputs, then "Run tool"); "Invoked Tools" logs every call.
- To drive the tools with an agent: the Model Context Tool Inspector extension (needs a Gemini API key) or GoogleChromeLabs/webmcp-extension.
- If the polyfill loads (Network tab, filter `polyfill`), the flag isn't active and the page is not testing native WebMCP.
