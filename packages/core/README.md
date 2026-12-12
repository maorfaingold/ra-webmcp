# @ra-webmcp/core

The framework-agnostic core of [ra-webmcp](https://github.com/maorfaingold/ra-webmcp): a
[WebMCP](https://developer.chrome.com/docs/ai/webmcp) tool registry over
`document.modelContext`, with polyfill loading, JSON Schema input validation, access checks on
every call, result caps, sensitive-field redaction, risk hints and an `onToolCall` audit hook.

It has no React or react-admin code. For a react-admin app, install
[`ra-webmcp`](https://www.npmjs.com/package/ra-webmcp), which depends on this package. Use the
core directly only to build an adapter for another framework.

MIT licensed.
