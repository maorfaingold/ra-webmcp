// ra-webmcp change: the upstream demo serves a fake REST API through an MSW
// service worker (or a fake GraphQL server). Here the same generated data is
// served in memory by ra-data-fakerest, which needs no service worker.
import generateData from 'data-generator-retail';
import fakeRestProvider from 'ra-data-fakerest';
import { DataProvider } from 'react-admin';

const dataProvider: DataProvider = fakeRestProvider(
    generateData(),
    import.meta.env.DEV, // log requests to the console in development
    300 // simulate network latency, in milliseconds
);

export default dataProvider;
