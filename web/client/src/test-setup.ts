import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';

// lazy-loaded routes can take a while to import when the whole suite runs in parallel
configure({ asyncUtilTimeout: 4000 });
