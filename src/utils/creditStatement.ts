// Data for a customer's printed credit statement. The layout lives in
// xp58_direct_usb.py (create_credit_statement); this only picks what to print.

/** The statement lists at most this many transactions; totals still cover the full history. */
export const STATEMENT_MAX_TRANSACTIONS = 30;

// Descriptions travel to the printer as a command-line argument, which Windows caps
// at about 32,000 characters; the slip prints at most two 32-character lines anyway.
const MAX_DESCRIPTION_LENGTH = 80;

export interface CreditStatementSource {
  id: string;
  date: Date;
  amount: number;
  description: string;
  status: 'paid' | 'unpaid';
  paidAt?: Date;
  paymentRef?: string;
}

/** The sales a payment logs, used to date payments made before credits kept their paid date. */
export interface PaymentSaleSource {
  id: string;
  date: Date | string;
  items: Array<{ name: string; price: number }>;
}

export interface CreditStatementEntry {
  kind: 'credit' | 'payment';
  /** ISO time, or '' when it was never recorded. */
  date: string;
  /** Credit id, or for a payment the id of the sale that logged it. */
  ref: string;
  /** What was taken; for a payment, a note such as how many credits it settled. */
  description: string;
  amount: number;
  /** Balance owed after this entry. */
  balance: number;
}

export interface CreditStatementData {
  storeName: string;
  storeAddress: string;
  birNumber: string;
  customerName: string;
  printedAt: string;
  printedBy: string;
  /** The most recent entries, oldest first. */
  transactions: CreditStatementEntry[];
  totalTransactions: number;
  /** Balance owed before the first listed entry; 0 when the whole history is listed. */
  balanceForward: number;
  totalCredit: number;
  totalPayments: number;
  outstanding: number;
}

const timeOf = (date: Date | string | undefined) => {
  const time = date === undefined ? NaN : new Date(date).getTime();
  return Number.isNaN(time) ? null : time;
};

/**
 * Finds when each older paid credit was paid by matching it to the sale its payment logged:
 * "<customer>-Paid" (Mark paid) or "<customer>-<description>" (Collect all), at the credit's
 * amount, on or after the credit date. Each sale line pays for one credit at most.
 */
const matchPaymentSales = (customer: string, paid: CreditStatementSource[], sales: PaymentSaleSource[]) => {
  const lines = sales
    .flatMap((sale) => sale.items.map((item, index) => ({ key: `${sale.id}#${index}`, saleId: sale.id, time: timeOf(sale.date), ...item })))
    .filter((line) => line.time !== null && line.name.startsWith(`${customer}-`))
    .sort((a, b) => a.time! - b.time!);
  const used = new Set<string>();
  const found = new Map<string, { time: number; ref: string }>();
  for (const credit of [...paid].sort((a, b) => (timeOf(a.date) ?? 0) - (timeOf(b.date) ?? 0))) {
    const after = timeOf(credit.date) ?? 0;
    const line = lines.find(
      (l) =>
        !used.has(l.key) &&
        l.time! >= after &&
        Math.abs(l.price - credit.amount) < 0.005 &&
        (l.name === `${customer}-Paid` || l.name === `${customer}-${credit.description}`)
    );
    if (line) {
      used.add(line.key);
      found.set(credit.id, { time: line.time!, ref: line.saleId });
    }
  }
  return found;
};

export const buildCreditStatement = (
  customerName: string,
  records: CreditStatementSource[],
  sales: PaymentSaleSource[],
  store: { storeName: string; storeAddress: string; birNumber: string },
  printedBy: string,
  printedAt: Date = new Date()
): CreditStatementData => {
  let totalCredit = 0;
  let totalPayments = 0;
  // Same rule as the Customer Credit page: the balance is what is still unpaid
  let outstanding = 0;
  for (const record of records) {
    totalCredit += record.amount;
    if (record.status === 'paid') totalPayments += record.amount;
    else outstanding += record.amount;
  }

  // Ledger entries; `order` keeps a credit ahead of a payment made at the same moment
  type Event = { entry: Omit<CreditStatementEntry, 'balance'>; time: number; order: number; credits: number };
  const events: Event[] = [];
  const paymentsByRef = new Map<string, Event>();

  const paid = records.filter((r) => r.status === 'paid');
  const matched = matchPaymentSales(
    customerName,
    paid.filter((r) => timeOf(r.paidAt) === null),
    sales
  );

  for (const record of records) {
    const creditTime = timeOf(record.date);
    events.push({
      entry: {
        kind: 'credit',
        date: creditTime === null ? '' : new Date(creditTime).toISOString(),
        ref: record.id,
        description: record.description.slice(0, MAX_DESCRIPTION_LENGTH),
        amount: record.amount,
      },
      time: creditTime ?? 0,
      order: 0,
      credits: 1,
    });
    if (record.status !== 'paid') continue;

    const stored = timeOf(record.paidAt);
    const payment = stored !== null ? { time: stored, ref: record.paymentRef ?? '' } : matched.get(record.id);
    if (!payment) {
      // Paid on an unknown day: listed right after the credit, so the final balance is still right
      events.push({ entry: { kind: 'payment', date: '', ref: '', description: '', amount: record.amount }, time: creditTime ?? 0, order: 1, credits: 1 });
      continue;
    }
    // One sale settling several credits (Collect all) prints as one payment
    const key = `${payment.ref}|${payment.time}`;
    const existing = payment.ref ? paymentsByRef.get(key) : undefined;
    if (existing) {
      existing.entry.amount += record.amount;
      existing.credits += 1;
    } else {
      const event: Event = {
        entry: { kind: 'payment', date: new Date(payment.time).toISOString(), ref: payment.ref, description: '', amount: record.amount },
        time: payment.time,
        order: 1,
        credits: 1,
      };
      events.push(event);
      if (payment.ref) paymentsByRef.set(key, event);
    }
  }

  events.sort((a, b) => a.time - b.time || a.order - b.order);
  let balance = 0;
  const ledger: CreditStatementEntry[] = events.map(({ entry, credits }) => {
    balance += entry.kind === 'credit' ? entry.amount : -entry.amount;
    return { ...entry, description: credits > 1 ? `For ${credits} credits` : entry.description, balance };
  });

  const shown = ledger.slice(-STATEMENT_MAX_TRANSACTIONS);
  const first = shown[0];
  const balanceForward = first ? first.balance - (first.kind === 'credit' ? first.amount : -first.amount) : 0;

  return {
    ...store,
    customerName,
    printedAt: printedAt.toISOString(),
    printedBy,
    transactions: shown,
    totalTransactions: ledger.length,
    balanceForward,
    totalCredit,
    totalPayments,
    outstanding,
  };
};
