**Title:** Blank page instead of the login page with `requireAuth` on react-router 7: `v7_startTransition: false` is ignored

**What you were expecting:**
With `<Admin requireAuth loginPage={...}>`, an anonymous user who opens `/` is redirected to `/login` and sees the login form.

**What happened instead:**
The URL changes to `#/login` but the page stays blank. `LogoutOnMount` mounts, unmounts and calls `authProvider.logout()` in a tight loop (about 3,000 times in 2.5 s in headless Chrome), and React sometimes logs "Maximum update depth exceeded". Opening `#/login` directly works.

**Cause:**
`InternalRouter` (`ra-core/src/routing/adapters/reactRouterProvider.tsx`) renders

```tsx
<RouterProvider router={router} future={routerProviderFuture} />
```

with `routerProviderFuture = { v7_startTransition: false, v7_relativeSplatPath: false }`. In react-router 7, `RouterProvider` has no `future` prop: its props are `router`, `flushSync`, `onError` and `useTransitions`. When `useTransitions` is left undefined, react-router 7 wraps every router state update in `React.startTransition`.

So the redirect to `/login` is a transition. `useLogout` calls `navigate()`, then `resetStore()` and `queryClient.clear()`. Those are urgent updates: `CoreAdminRoutes` goes back to its loading state, `checkAuth` rejects, `LogoutOnMount` mounts again and logs out again, and each round interrupts the pending transition. The router's own state is `/login`, but every `<Routes>` keeps reading location `/` from the `RouterProvider`'s uncommitted state, so the login route never renders.

**Steps to reproduce:**

1. An `<Admin>` with `requireAuth`, a `loginPage`, and an auth provider whose `checkAuth` rejects when signed out, with no router of your own (so ra-core creates its hash router).
2. Use react-router 7 (seen with 7.18.7).
3. Signed out, open `http://localhost:5173/` (no hash).

We hit it in a copy of the e-commerce demo (`examples/demo` at v5.15.7, with `ra-data-fakerest` instead of the MSW service worker): blank in 8 of 8 headless Chrome runs. The upstream demo uses the same react-router 7 and `requireAuth` setup; we haven't checked whether its service-worker startup changes the timing.

**Workaround:**
Provide the router and turn transitions off:

```tsx
const router = createHashRouter([{ path: '*', element: <App /> }]);
createRoot(container).render(<RouterProvider router={router} useTransitions={false} />);
```

With this, the login form showed in 8 of 8 runs, and signing in and out works.

**Suggested fix:**
Pass `useTransitions={false}` to `RouterProvider` in `InternalRouter` (keeping `future` for react-router 6). `TestMemoryRouter` passes the same ignored flag to `MemoryRouter`, which also accepts `useTransitions`.

**Environment:**

- React-admin version: 5.15.7 (ra-core 5.15.7)
- Last version that did not exhibit the issue (if applicable): unknown
- React version: 19.3.1
- React Router version: 7.18.7
- Browser: Chrome (headless and desktop)
- Stack trace (in case of a JS error): none; the loop logs no error apart from occasional "Maximum update depth exceeded"
