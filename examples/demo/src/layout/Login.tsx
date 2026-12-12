import * as React from 'react';
import { Link, Typography } from '@mui/material';
import { Login as RaLogin, LoginForm } from 'react-admin';

import { REPO_URL } from '../agentPanel/scriptSteps';

const Login = () => (
    <RaLogin sx={{ background: 'none' }}>
        {/* ra-webmcp addition: what this demo is */}
        <Typography
            variant="body2"
            sx={{
                maxWidth: 300,
                mx: 'auto',
                mb: 1,
                px: 2,
                textAlign: 'center',
            }}
        >
            react-admin's e-commerce demo with{' '}
            <Link
                href={REPO_URL}
                target="_blank"
                rel="noopener"
                sx={{ whiteSpace: 'nowrap' }}
            >
                ra-webmcp
            </Link>
            , which gives browser agents tools for this app. Sign in, then use a
            WebMCP browser agent or the robot icon in the top bar.
        </Typography>
        <Typography
            sx={{
                color: 'text.disabled',
                textAlign: 'center',
            }}
        >
            Hint: demo / demo
        </Typography>
        <LoginForm />
    </RaLogin>
);

export default Login;
