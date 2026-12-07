# ra-webmcp demo: Posters Galore

The e-commerce admin from react-admin's demo, wired with ra-webmcp. It's used for manual
testing and for the public demo.

Run it from the repo root:

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173 and sign in with any username and password. All data is
generated in the browser and resets on every reload.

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
