/**
 * Vitest global setup (payroll-2s0). Registers jest-dom matchers (toBeInTheDocument,
 * etc.) for the RTL component specs in payroll-cjl/d9w and cleans up the rendered
 * DOM after each test so component specs don't leak nodes into one another.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// jsdom doesn't implement matchMedia; the sidebar primitive's useIsMobile relies
// on it. Stub a desktop (non-matching) media query so the shell renders in its
// expanded desktop layout under test.
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

afterEach(() => {
  cleanup();
});
