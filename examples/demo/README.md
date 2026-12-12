# ra-webmcp demo: Posters Galore

The e-commerce admin from react-admin's demo, wired with ra-webmcp. It's used for manual
testing and for the public demo.

Run it from the repo root:

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173 and sign in with any username and password (the login page
suggests demo / demo). All data is generated in the browser from a fixed seed, so every load
and every visitor gets the same records, and changes are lost on reload.

The robot icon in the top bar opens the agent tools panel. It lists the WebMCP tools on the
current page (they change as you navigate) and runs them, and it has the demo script as
one-click tool calls. It uses the page-side WebMCP API (`getTools`, `executeTool`), so it works
with native WebMCP and with the polyfill, in any browser.

## Hosted demo

`.github/workflows/pages.yml` builds the demo and deploys it to GitHub Pages on every push to
`main`. To set it up, choose Settings → Pages → Source: GitHub Actions. If the repository
variable `WEBMCP_ORIGIN_TRIAL_TOKEN` is set to a WebMCP origin trial token for the site's
origin, the build adds it to `index.html` (`vite.config.ts`), and Chrome 149 or newer gives
the demo native WebMCP without a flag. Any build reads the token from
`VITE_ORIGIN_TRIAL_TOKEN`.

## Origin and license

This app is derived from react-admin's
[`examples/demo`](https://github.com/marmelab/react-admin/tree/v5.15.7/examples/demo) at tag
`v5.15.7`, copyright (c) 2016-present Francois Zaninotto, Marmelab, and distributed under the
MIT License. The original license is in [LICENSE.md](LICENSE.md).

Changes from upstream:

- **Data layer.** Upstream runs `ra-data-simple-rest` against a fake REST API that an MSW service
  worker serves, with an optional fake GraphQL mode. Here `ra-data-fakerest` serves the same
  `data-generator-retail` data in memory (`src/dataProvider/index.ts`). `src/fakeServer`, the
  GraphQL provider and `public/mockServiceWorker.js` were removed.
- **Agent tools.** `src/layout/Layout.tsx` renders `<AgentTools config={agentConfig} />`, configured
  in `src/agentConfig.ts`. `src/orders/OrderList.tsx` renders `<AgentListTools filters={orderFilters} />`,
  and the config declares the `status` filter its tabs set. `src/visitors/VisitorEdit.tsx` and
  `VisitorCreate.tsx` render `<AgentFormTools />` (customers have `write: 'fill'`).
  `src/invoices/InvoiceReminderTool.tsx` registers a custom `invoices_send_reminder` tool with
  `useAgentTool` (listed in the invoices' `actions`); it only shows a notification. `vite.config.ts` points `ra-webmcp` at
  the workspace sources.
- **Permissions.** `src/authProvider.ts` adds a `canAccess` that denies every action on
  `reviews`, to demonstrate permission gating. The custom menu still links to Reviews; the page
  shows react-admin's Access denied screen.
- **Entry point.** `src/index.tsx` renders the app directly, without waiting for a service worker.
  It also creates the hash router itself, with `useTransitions={false}`. ra-core 5.15 disables
  transitions through a react-router 6 flag that react-router 7 ignores, and as a transition the
  redirect to `/login` never committed: a signed-out visit to `/` stayed blank.
- **List queries.** `meta.embed` is passed as an array in `OrderList` and `InvoiceList`, which
  `ra-data-fakerest` requires.
- **Monorepo leftovers.** MUI colors are imported from `@mui/material/colors`, and a
  `@ts-expect-error` that only applied inside the react-admin monorepo is gone.
- **Build config.** `vite.config.ts` and `tsconfig.json` are simplified for this workspace.
  Dependencies come from npm (react-admin `~5.15.7`) instead of the monorepo's sources.
- **Seeded data.** `src/dataProvider/index.ts` seeds the data generator (`DATA_SEED`), so the demo
  script, the video and the evals all see the same records. `VITE_EVALS=1` builds add an
  automatic sign-in and a planted prompt injection (`src/evalMode.ts`).
- **New customer form.** `src/visitors/VisitorCreate.tsx` has no birthday default: upstream sets
  today's date for its GraphQL provider, and a customer filled from an email signature was
  saved with it.
- **Agent tools panel and login note.** `src/agentPanel/` holds the panel, which
  `src/layout/AppBarToolbar.tsx` renders. `src/layout/Login.tsx` says what the demo is.
- **Origin trial.** `vite.config.ts` adds the WebMCP origin trial token from
  `VITE_ORIGIN_TRIAL_TOKEN` to `index.html` when it's set.
