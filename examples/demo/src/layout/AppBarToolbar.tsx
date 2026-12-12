import { LoadingIndicator, LocalesMenuButton } from 'react-admin';

import { ThemeSwapper } from '../themes/ThemeSwapper';
import { AgentToolsPanel } from '../agentPanel/AgentToolsPanel';

export const AppBarToolbar = () => (
    <>
        {/* ra-webmcp addition: lists and runs the page's agent tools */}
        <AgentToolsPanel />
        <LocalesMenuButton />
        <ThemeSwapper />
        <LoadingIndicator />
    </>
);
