# ra-webmcp

Make react-admin apps agent-ready.

ra-webmcp turns your react-admin app's resources, lists and forms into
[WebMCP](https://developer.chrome.com/docs/ai/webmcp) tools in the browser. A user's browser
agent can then search records, filter the list on screen, open pages and fill forms. It works
through your app's own data provider and `authProvider.canAccess`, so it can never do more than
the logged-in user, and it can't save: the agent fills the form, and the user clicks Save.

**[Live demo](https://maorfaingold.github.io/ra-webmcp/)** ·
**[Documentation, safety model and known limits](https://github.com/maorfaingold/ra-webmcp#readme)**

```sh
npm install ra-webmcp
```

Needs react-admin 5.15 or newer (`ra-core`, `react-hook-form` and React 18 or 19 are peer
dependencies).

```tsx
import { Layout } from 'react-admin';
import { AgentTools, type AgentToolsConfig } from 'ra-webmcp';

const agentConfig: AgentToolsConfig = {
  resources: {
    customers: { description: 'B2B customers', write: 'fill' },
    orders: { description: 'Orders placed by customers' },
  },
};

export const AppLayout = ({ children }) => (
  <Layout>
    <AgentTools config={agentConfig} />
    {children}
  </Layout>
);
```

This registers `records_search`, `records_get` and `records_open` for the listed resources the
user may access. Add `<AgentListTools filters={…} />` inside a list to let agents filter, sort,
page and select it, `<AgentFormTools />` inside a form to let them fill it, and `useAgentTool`
for your own actions.

ra-webmcp runs in the browser and is not a security boundary: your server must still enforce
authorization. Read the [safety model and known limits](https://github.com/maorfaingold/ra-webmcp#safety-model)
before using it in production.

MIT licensed.
