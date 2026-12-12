// ra-webmcp addition: a side panel that lists the WebMCP tools on the current
// page and runs them, so visitors without a browser agent can try the demo.
// It uses the page-side WebMCP API (getTools, executeTool and the toolchange
// event), which native WebMCP and @w3c/webmcp-polyfill both implement. It is
// demo code, not part of ra-webmcp.
import * as React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
    Accordion,
    AccordionDetails,
    AccordionSummary,
    Alert,
    Badge,
    Box,
    Button,
    Chip,
    Divider,
    Drawer,
    IconButton,
    Link,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SmartToyIcon from '@mui/icons-material/SmartToy';

import { scriptSteps, REPO_URL } from './scriptSteps';

/** A tool as the page sees it through getTools(). */
interface PageTool {
    name: string;
    title?: string;
    description: string;
    /** An object in native WebMCP; the polyfill may give a JSON string. */
    inputSchema?: unknown;
    annotations?: {
        readOnlyHint?: boolean;
        untrustedContentHint?: boolean;
        consequentialHint?: boolean;
    };
}

interface PageModelContext extends EventTarget {
    getTools(): Promise<PageTool[]>;
    executeTool(tool: PageTool, input?: object): Promise<string>;
}

// Read when the app loads, before ra-webmcp installs the polyfill: whether the
// browser itself has WebMCP (Chrome with the flag or the origin trial).
const nativeWebMCP =
    typeof document !== 'undefined' && 'modelContext' in document;

// Whether the build added a WebMCP origin trial token (see vite.config.ts).
const hasOriginTrial =
    typeof document !== 'undefined' &&
    document.querySelector('meta[http-equiv="origin-trial"]') !== null;

const PANEL_WIDTH = 440;

/** document.modelContext once it exists (the polyfill loads after the app starts). */
const useModelContext = (): PageModelContext | undefined => {
    const find = () => {
        const context = (document as { modelContext?: PageModelContext })
            .modelContext;
        return typeof context?.getTools === 'function' ? context : undefined;
    };
    const [context, setContext] = useState(find);
    useEffect(() => {
        if (context) return;
        const timer = setInterval(() => {
            const found = find();
            if (found) {
                setContext(found);
                clearInterval(timer);
            }
        }, 300);
        return () => clearInterval(timer);
    }, [context]);
    return context;
};

/** The tools registered on the page, kept current through toolchange events. */
const usePageTools = (context: PageModelContext | undefined): PageTool[] => {
    const [tools, setTools] = useState<PageTool[]>([]);
    useEffect(() => {
        if (!context) return;
        let current = true;
        const refresh = () => {
            context.getTools().then(
                next => {
                    if (current) setTools(next);
                },
                () => {
                    if (current) setTools([]);
                }
            );
        };
        refresh();
        context.addEventListener('toolchange', refresh);
        return () => {
            current = false;
            context.removeEventListener('toolchange', refresh);
        };
    }, [context]);
    return tools;
};

interface RunResult {
    tool: string;
    text: string;
    failed: boolean;
}

/** Runs a tool by name with the page's current tools, and formats the result. */
const runTool = async (
    context: PageModelContext,
    name: string,
    input: object
): Promise<RunResult> => {
    // Look the tool up again: an earlier call may have changed the page's tools.
    const tool = (await context.getTools()).find(item => item.name === name);
    if (!tool) {
        return {
            tool: name,
            text: `No tool named ${name} on this page.`,
            failed: true,
        };
    }
    try {
        const output = await context.executeTool(tool, input);
        let text = output;
        let failed = false;
        try {
            const parsed = JSON.parse(output) as unknown;
            text = JSON.stringify(parsed, null, 2);
            failed =
                parsed !== null &&
                typeof parsed === 'object' &&
                'error' in parsed;
        } catch {
            // Not JSON: show it as is.
        }
        return { tool: name, text, failed };
    } catch (error) {
        const { name: kind, message } = error as Error;
        return {
            tool: name,
            text: `${kind}: ${message || 'the call failed'}`,
            failed: true,
        };
    }
};

export const AgentToolsPanel = () => {
    const [open, setOpen] = useState(false);
    const context = useModelContext();
    const tools = usePageTools(context);
    const [result, setResult] = useState<RunResult>();
    const [running, setRunning] = useState(false);

    const run = useCallback(
        async (name: string, input: object) => {
            if (!context) return;
            setRunning(true);
            try {
                setResult(await runTool(context, name, input));
            } finally {
                setRunning(false);
            }
        },
        [context]
    );

    return (
        <>
            <Tooltip title="Agent tools on this page">
                <IconButton
                    color="inherit"
                    onClick={() => setOpen(value => !value)}
                    aria-label="Agent tools on this page"
                >
                    <Badge badgeContent={tools.length} color="primary">
                        <SmartToyIcon />
                    </Badge>
                </IconButton>
            </Tooltip>
            <Drawer
                anchor="right"
                variant="persistent"
                open={open}
                sx={{
                    '& .MuiDrawer-paper': {
                        width: { xs: '100vw', sm: PANEL_WIDTH },
                        boxSizing: 'border-box',
                        p: 2,
                        gap: 2,
                    },
                }}
            >
                <Stack direction="row" alignItems="center">
                    <Typography variant="h6" sx={{ flex: 1 }}>
                        Agent tools on this page
                    </Typography>
                    <IconButton
                        onClick={() => setOpen(false)}
                        aria-label="Close the agent tools"
                    >
                        <CloseIcon />
                    </IconButton>
                </Stack>
                <Typography variant="body2">
                    <Link href={REPO_URL} target="_blank" rel="noopener">
                        ra-webmcp
                    </Link>{' '}
                    gives browser agents tools generated from this app's
                    resources, lists and forms. They run with your permissions
                    and save nothing: an agent can fill a form, but you click
                    Save.
                </Typography>
                {nativeWebMCP ? (
                    <Alert severity="success">
                        Your browser has WebMCP: a browser agent can see and
                        call these tools.
                    </Alert>
                ) : (
                    <Alert severity="info">
                        Your browser has no WebMCP, so a polyfill registered the
                        tools: no browser agent can see them, but you can run
                        them here.
                    </Alert>
                )}

                <Section title="Try the demo script">
                    <Typography variant="body2" color="text.secondary">
                        Each step is the tool call an agent makes for that
                        request.
                    </Typography>
                    {scriptSteps.map(step => (
                        <Box key={step.label}>
                            <Typography variant="body2">
                                “{step.label}”
                            </Typography>
                            {step.call ? (
                                <Button
                                    size="small"
                                    disabled={!context || running}
                                    onClick={() =>
                                        run(step.call!.tool, step.call!.input)
                                    }
                                >
                                    Run {step.call.tool}
                                </Button>
                            ) : (
                                <Typography
                                    variant="body2"
                                    color="text.secondary"
                                >
                                    {step.note}
                                </Typography>
                            )}
                        </Box>
                    ))}
                </Section>

                {result ? (
                    <Section title={`Result of ${result.tool}`}>
                        <Box
                            component="pre"
                            sx={{
                                m: 0,
                                p: 1,
                                maxHeight: 260,
                                overflow: 'auto',
                                fontSize: 12,
                                borderRadius: 1,
                                bgcolor: 'action.hover',
                                color: result.failed ? 'error.main' : undefined,
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                            }}
                        >
                            {result.text}
                        </Box>
                    </Section>
                ) : null}

                <Section title={`All tools (${tools.length})`}>
                    {tools.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                            No tools yet: they appear once you're signed in.
                        </Typography>
                    ) : (
                        tools.map(tool => (
                            <ToolItem
                                key={tool.name}
                                tool={tool}
                                disabled={running}
                                onRun={input => run(tool.name, input)}
                            />
                        ))
                    )}
                </Section>

                <Section title="Use a real agent">
                    <Typography variant="body2" component="div">
                        <ul style={{ margin: 0, paddingLeft: 20 }}>
                            <li>
                                {hasOriginTrial ? (
                                    'Chrome 149 or newer: this demo has a WebMCP origin trial token, so no flag is needed.'
                                ) : (
                                    <>
                                        Chrome 149 or newer, with{' '}
                                        <code>
                                            chrome://flags/#enable-webmcp-testing
                                        </code>{' '}
                                        turned on.
                                    </>
                                )}
                            </li>
                            <li>
                                An agent extension that speaks WebMCP, such as
                                the Model Context Tool Inspector (needs a Gemini
                                API key) or{' '}
                                <Link
                                    href="https://github.com/GoogleChromeLabs/webmcp-extension"
                                    target="_blank"
                                    rel="noopener"
                                >
                                    GoogleChromeLabs/webmcp-extension
                                </Link>
                                .
                            </li>
                            <li>
                                Or run the tools by hand in DevTools →
                                Application → WebMCP.
                            </li>
                        </ul>
                    </Typography>
                </Section>
            </Drawer>
        </>
    );
};

const Section = ({
    title,
    children,
}: {
    title: string;
    children: React.ReactNode;
}) => (
    <Stack gap={1}>
        <Divider />
        <Typography variant="subtitle2">{title}</Typography>
        {children}
    </Stack>
);

const ToolItem = ({
    tool,
    disabled,
    onRun,
}: {
    tool: PageTool;
    disabled: boolean;
    onRun: (input: object) => void;
}) => {
    const [input, setInput] = useState('{}');
    const [inputError, setInputError] = useState<string>();
    const hints = tool.annotations ?? {};
    const submit = () => {
        let parsed: unknown;
        try {
            parsed = JSON.parse(input);
        } catch {
            setInputError('Not valid JSON');
            return;
        }
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed)
        ) {
            setInputError('The input is a JSON object');
            return;
        }
        setInputError(undefined);
        onRun(parsed);
    };
    return (
        <Accordion disableGutters variant="outlined">
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                <Stack
                    direction="row"
                    gap={1}
                    alignItems="center"
                    flexWrap="wrap"
                >
                    <Typography
                        variant="body2"
                        sx={{ fontFamily: 'monospace' }}
                    >
                        {tool.name}
                    </Typography>
                    {hints.readOnlyHint ? (
                        <Chip size="small" label="read-only" />
                    ) : null}
                    {hints.consequentialHint ? (
                        <Chip
                            size="small"
                            color="warning"
                            label="consequential"
                        />
                    ) : null}
                    {hints.untrustedContentHint ? (
                        <Chip size="small" label="returns user text" />
                    ) : null}
                </Stack>
            </AccordionSummary>
            <AccordionDetails>
                <Stack gap={1}>
                    <Typography
                        variant="body2"
                        color="text.secondary"
                        sx={{ whiteSpace: 'pre-wrap', fontSize: 12 }}
                    >
                        {tool.description}
                    </Typography>
                    <SchemaView schema={tool.inputSchema} />
                    <TextField
                        label="Input (JSON)"
                        value={input}
                        onChange={event => setInput(event.target.value)}
                        multiline
                        minRows={2}
                        size="small"
                        error={!!inputError}
                        helperText={inputError}
                        slotProps={{
                            htmlInput: {
                                style: {
                                    fontFamily: 'monospace',
                                    fontSize: 12,
                                },
                            },
                        }}
                    />
                    <Box>
                        <Button
                            variant="contained"
                            size="small"
                            disabled={disabled}
                            onClick={submit}
                        >
                            Run
                        </Button>
                    </Box>
                </Stack>
            </AccordionDetails>
        </Accordion>
    );
};

const SchemaView = ({ schema }: { schema: unknown }) => {
    let value = schema;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            // Show it as is.
        }
    }
    if (value === undefined) return null;
    return (
        <details>
            <summary style={{ cursor: 'pointer', fontSize: 12 }}>
                Input schema
            </summary>
            <Box
                component="pre"
                sx={{ fontSize: 11, overflow: 'auto', maxHeight: 200, m: 0 }}
            >
                {typeof value === 'string'
                    ? value
                    : JSON.stringify(value, null, 2)}
            </Box>
        </details>
    );
};
