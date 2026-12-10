import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library only cleans up by itself when Vitest's globals are on.
// Without this, every test's tree stays mounted for the rest of the file.
afterEach(cleanup);
