/**
 * <Logo/> branding render (payroll-d9w). RTL + jsdom. Asserts the boilerplate
 * "Your logo" became the «Payroll Inc» wordmark while keeping the font-logo class
 * + size map.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Logo } from './logo';

describe('<Logo/>', () => {
  it('renders the product name, not boilerplate', () => {
    render(<Logo size="md" />);
    expect(screen.getByText(/Payroll Inc/)).toBeInTheDocument();
    expect(screen.queryByText('Your logo')).toBeNull();
  });

  it('keeps the font-logo class + size map', () => {
    const { container } = render(<Logo size="md" />);
    const el = container.querySelector('span');
    expect(el).not.toBeNull();
    expect(el).toHaveClass('font-logo');
    expect(el?.className).toContain('text-3xl');
  });
});
