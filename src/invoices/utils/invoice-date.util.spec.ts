import { getDefaultInvoiceDueDate } from './invoice-date.util';

describe('getDefaultInvoiceDueDate', () => {
  it('sets the due date seven calendar days after the invoice date', () => {
    const createdAt = new Date('2026-01-10T12:30:00.000Z');

    expect(getDefaultInvoiceDueDate(createdAt)).toEqual(
      new Date('2026-01-17T12:30:00.000Z'),
    );
    expect(createdAt).toEqual(new Date('2026-01-10T12:30:00.000Z'));
  });
});
