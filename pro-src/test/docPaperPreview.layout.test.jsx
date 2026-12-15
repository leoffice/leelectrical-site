// @vitest-environment jsdom
// Layout regressions for the HTML counterpart of the customer printout.
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import DocPaperPreview from '../src/components/DocPaperPreview.jsx';

afterEach(cleanup);
const invoice = {
  docType: 'INVOICE', company: { name: 'Print Company', addressLines: ['12 Main St'] },
  billTo: { name: 'Customer' }, serviceAddress: '45 Main St, Apt 2B',
  lines: [{ description: 'Panel upgrade', rate: 100, qty: 0, amount: 100 }],
  subtotal: 100, total: 90, discount: 10, payment: 20, amountDue: 999,
  messageLines: null, showAcceptance: false,
};

describe('customer paper layout', () => {
  it('uses Letter geometry, PDF columns, apartment extraction and printed balance arithmetic', () => {
    const { container } = render(<DocPaperPreview paper={{ kind: 'invoice', data: invoice }} />);
    const page = container.querySelector('.doc-paper-page');
    expect(page.style.width).toBe('8.5in');
    expect(page.style.height).toBe('11in');
    expect(screen.getByText('Print Company').parentElement.style.left).toBe('36pt');
    expect(screen.getByText('APT').parentElement.style.left).toBe('460pt');
    expect(screen.getByText('45 Main St')).toBeTruthy();
    expect(screen.getByText('2B')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.getByText('$70.00')).toBeTruthy();
    expect(screen.getByText('Panel upgrade').parentElement.style.left).toBe('39.75pt');
  });

  it('paginates long descriptions and gives acceptance its own Letter page', () => {
    const { container } = render(<DocPaperPreview paper={{ kind: 'estimate', data: {
      ...invoice, docType: 'ESTIMATE', showAcceptance: true,
      lines: [{ description: Array.from({ length: 100 }, (_, i) => `Scope line ${i}`).join('\n'), rate: 100, qty: 1, amount: 100 }],
    } }} />);
    const pages = container.querySelectorAll('.doc-paper-page');
    expect(pages.length).toBeGreaterThan(2);
    expect(screen.getByText('Scope line 99')).toBeTruthy();
    expect(pages[pages.length - 1].textContent).toContain('Accepted By');
    expect(screen.getAllByText(/Page \d+ of/)).toHaveLength(pages.length);
  });

  it('matches statement ledger payment columns and address styling', () => {
    render(<DocPaperPreview paper={{ kind: 'statement', data: {
      customerName: 'Statement customer', type: 'activity', rows: [
        { date: '09/16/2026', invoiceNo: '100', kind: 'invoice', description: 'Progress 1 - Panel', progressLabel: 'Progress 1', address: '45 Main St', charge: 100, paid: 20, runningBalance: 100 },
        { date: '09/16/2026', invoiceNo: '100', kind: 'payment', description: 'Card payment', paid: 20, runningBalance: 80 },
      ], totalCharge: 100, totalPaid: 20, totalDue: 80,
    } }} />);
    expect(screen.getByText('Progress 1 - Panel')).toBeTruthy();
    expect(screen.getByText('45 Main St').style.color).toBe('rgb(141, 144, 150)');
    expect(screen.getByText('Card payment').style.color).toBe('rgb(141, 144, 150)');
    expect(screen.getAllByText('$20.00')).toHaveLength(2); // Payment row + total only.
    expect(screen.getByText('CHARGES').parentElement.style.left).toBeTruthy();
  });
});
