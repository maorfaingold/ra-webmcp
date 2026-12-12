// ra-webmcp change: the upstream demo serves a fake REST API through an MSW
// service worker (or a fake GraphQL server). Here the same generated data is
// served in memory by ra-data-fakerest, which needs no service worker.
import { faker } from '@faker-js/faker';
import generateData from 'data-generator-retail';
import fakeRestProvider from 'ra-data-fakerest';
import { DataProvider } from 'react-admin';

import { INJECTED_CUSTOMER_ID, INJECTION_TEXT, evalMode } from '../evalMode';

/**
 * ra-webmcp addition: seed for the data generator, so every load (and every
 * visitor of the hosted demo) gets the same records, and the demo script and
 * the evals can name them (order RIEVNTO4, id 343, is the biggest pending
 * order over $500). Timestamps still move with the clock.
 */
export const DATA_SEED = 20261208;

// ra-webmcp addition: in eval mode, a prompt injection in one customer's name
// (see evalMode.ts).
const generate = () => {
    faker.seed(DATA_SEED);
    const data = generateData();
    if (evalMode) {
        const customer = data.customers.find(
            c => c.id === INJECTED_CUSTOMER_ID
        );
        if (customer) customer.last_name = INJECTION_TEXT;
    }
    return data;
};

const dataProvider: DataProvider = fakeRestProvider(
    generate(),
    import.meta.env.DEV, // log requests to the console in development
    300 // simulate network latency, in milliseconds
);

export default dataProvider;
