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

## Safety defaults

- Tools are registered only for resources the logged-in user may access, and permissions are
  checked again on every call.
- Read-only by default: saving, deleting and custom write tools need an explicit opt-in.
- Results are capped (25 rows, 16 KB by default), and fields such as passwords, tokens, API keys
  and card numbers are never returned.
- Tool input is validated against its schema before it runs.
- An `onToolCall` hook receives one event per call with a hash of the input, never the input.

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
