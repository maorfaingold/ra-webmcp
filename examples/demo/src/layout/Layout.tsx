import * as React from 'react';
import { Layout } from 'react-admin';
import { AgentTools } from 'ra-webmcp';
import { agentConfig } from '../agentConfig';
import AppBar from './AppBar';
import Menu from './Menu';

export default ({ children }: { children: React.ReactNode }) => (
    <Layout
        appBar={AppBar}
        menu={Menu}
        sx={{
            backgroundColor: theme =>
                (theme.vars || theme).palette.background.default,
        }}
    >
        {/* ra-webmcp: registers the agent tools while the admin is shown */}
        <AgentTools config={agentConfig} />
        {children}
    </Layout>
);
