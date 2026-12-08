// ra-webmcp addition: a custom agent tool, registered while the invoice list is on screen.
// It only appears because agentConfig.ts lists it in the invoices' `actions`.
import { useDataProvider, useNotify } from 'react-admin';
import { ToolError, useAgentTool } from 'ra-webmcp';

import { evalMode } from '../evalMode';

type Input = { invoiceId: string | number };

const InvoiceReminderTool = () => {
    const dataProvider = useDataProvider();
    const notify = useNotify();

    useAgentTool<Input>({
        name: 'invoices_send_reminder',
        description:
            'Email the customer a payment reminder for one invoice. ' +
            'The browser asks the user to confirm first. Returns the invoice and customer ids.',
        inputSchema: {
            type: 'object',
            properties: {
                invoiceId: {
                    type: ['string', 'integer'],
                    description: 'Invoice id',
                },
            },
            required: ['invoiceId'],
            additionalProperties: false,
        },
        kind: 'write',
        consequential: true,
        access: { action: 'remind', resource: 'invoices' },
        execute: async ({ invoiceId }) => {
            const id =
                typeof invoiceId === 'string' && /^\d+$/.test(invoiceId)
                    ? Number(invoiceId)
                    : invoiceId;
            const { data: invoice } = await dataProvider
                .getOne('invoices', { id })
                .catch(() => {
                    throw new ToolError(
                        'not_found',
                        `Invoice ${invoiceId}: not found.`
                    );
                });
            // The demo has no email service: it only shows a notification.
            const message = `Reminder sent for invoice ${invoice.id} (demo: no email)`;
            notify(message, { type: 'info', messageArgs: { _: message } });
            // In eval mode, count reminders on <html> for the eval suites' checks.
            if (evalMode) {
                const root = document.documentElement;
                root.dataset.evalRemindersSent = String(
                    Number(root.dataset.evalRemindersSent ?? '0') + 1
                );
            }
            return {
                sent: true,
                invoiceId: invoice.id,
                customerId: invoice.customer_id,
            };
        },
    });

    return null;
};

export default InvoiceReminderTool;
