// ra-webmcp addition: which resources browser agents may use, and how.
import type { AgentToolsConfig } from 'ra-webmcp';

import { evalMode } from './evalMode';

// In eval mode, `?tools=generic` switches to the experimental generic tools
// (records_search and so on) for the evals that settle tool naming.
const genericTools =
    evalMode &&
    new URLSearchParams(window.location.search).get('tools') === 'generic';

export const agentConfig: AgentToolsConfig = {
    resources: {
        customers: {
            description:
                'Customers of the poster shop, with contact details, segments and spending',
            write: 'fill',
        },
        orders: {
            description:
                'Orders placed by customers, with status, basket and totals',
            // The order list sets status with tabs rather than a filter input,
            // so list_filter learns about it here.
            filters: {
                status: {
                    type: 'string',
                    enum: ['ordered', 'delivered', 'cancelled'],
                    description: 'Order status; "ordered" means pending',
                },
            },
        },
        invoices: {
            description: 'Invoices issued for delivered orders',
            // Custom write tools need their name listed here (see InvoiceReminderTool).
            actions: ['invoices_send_reminder'],
        },
        products: {
            description: 'Posters for sale, with price, size and stock',
        },
        categories: { description: 'Poster categories' },
        // Listed, but the demo's authProvider denies it: no tools appear.
        reviews: { description: 'Customer reviews of posters' },
    },
    // Logs one line per tool call, with a hash of the input instead of the input.
    onToolCall: event => console.info('[ra-webmcp]', event),
    ...(genericTools ? { experimental_toolLayout: 'generic' as const } : {}),
};
