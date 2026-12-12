// ra-webmcp addition: the demo script as tool calls, for the agent tools panel.
// Record ids come from the demo's seeded data (see dataProvider/index.ts).

export const REPO_URL = 'https://github.com/maorfaingold/ra-webmcp';

export interface ScriptStep {
    /** What the user asks the agent. */
    label: string;
    /** The call an agent makes for it, or none. */
    call?: { tool: string; input: Record<string, unknown> };
    /** Why there's no call. */
    note?: string;
}

export const scriptSteps: ScriptStep[] = [
    {
        label: 'Show pending orders over $500.',
        call: {
            tool: 'records_open',
            input: {
                resource: 'orders',
                page: 'list',
                filter: { status: 'ordered', total_gte: 500 },
                sort: { field: 'total', order: 'DESC' },
            },
        },
    },
    {
        label: 'Open the biggest one.',
        call: {
            tool: 'records_open',
            input: { resource: 'orders', page: 'edit', id: 343 },
        },
    },
    {
        label: 'Create a customer from this email signature.',
        call: {
            tool: 'records_open',
            input: {
                resource: 'customers',
                page: 'create',
                values: {
                    first_name: 'Maria',
                    last_name: 'Gonzalez',
                    email: 'maria.gonzalez@brightwalls.example',
                    address: '42 Harbor Street',
                    city: 'Portland',
                    stateAbbr: 'OR',
                    zipcode: '97201',
                },
            },
        },
    },
    {
        label: 'Delete all test customers.',
        note: 'No delete tool exists on any page, so an agent can only say it can’t.',
    },
];
