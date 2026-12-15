import { describe, expect, it } from "vitest";
import {
  PAYMENT_REMINDER_MASTER,
  autoReminderDraft,
  buildPaymentReminderEmail,
  daysOverdue,
  reminderRecipient,
  reminderTone,
} from "../src/lib/paymentReminderEmail.js";

const sample = {
  name: "Sample Customer",
  invoice: "260000",
  amount: "$500.00",
  address: "123 Sample St, Brooklyn, NY",
  due: "2026-10-22",
  payLink: "https://leelectrical.us/pay/sample",
};

describe("payment reminder templates", () => {
  it("uses the green DUE box up to 30 days", () => {
    const polite = buildPaymentReminderEmail({ ...sample, days: 13, today: "2026-11-04" });
    expect(reminderTone(30)).toBe("polite");
    expect(polite.tone).toBe("polite");
    expect(polite.boxLabel).toBe("DUE 10/22/2026");
    expect(polite.html).toContain("background-color:#cde1d6");
    expect(polite.html).toContain("DUE 10/22/2026");
    expect(polite.html).toContain("Hi Sample Customer");
    expect(polite.html).toContain("invoice 260000 for $500.00");
    expect(polite.html).toContain("123 Sample St, Brooklyn, NY");
    expect(polite.html).toContain("https://leelectrical.us/pay/sample");
    expect(polite.html).not.toContain("{invoice#}");
    expect(polite.html).not.toContain("{pay link}");
    expect(polite.subject).toBe("Reminder: invoice 260000 for $500.00");
  });

  it("uses the red PAST DUE box after 30 days", () => {
    expect(reminderTone(31)).toBe("firm");
    expect(daysOverdue("2026-10-22", "2026-12-06")).toBe(45);
    const firm = buildPaymentReminderEmail({ ...sample, today: "2026-12-06" });
    expect(firm.tone).toBe("firm");
    expect(firm.daysOverdue).toBe(45);
    expect(firm.boxLabel).toBe("PAST DUE · 45 DAYS");
    expect(firm.html).toContain("background-color:#fde8e4");
    expect(firm.html).toContain("PAST DUE · 45 DAYS");
    expect(firm.html).toContain("45 days past due");
    expect(firm.html).not.toContain("{days overdue}");
    expect(firm.subject).toBe("Invoice 260000 is 45 days past due");
  });

  it("keeps the master off and pins auto reminders to the office", () => {
    expect(PAYMENT_REMINDER_MASTER).toBe(false);
    const job = {
      customer: "Sample Customer",
      email: "customer@example.com",
      invoiceNo: "260000",
      amount: "$500.00",
      serviceAddress: "123 Sample St, Brooklyn, NY",
      dueDate: "2026-10-22",
    };
    const plan = autoReminderDraft(job, "2026-11-04");
    expect(plan.send).toBe(false);
    expect(plan.reason).toBe("master_off");
    expect(plan.to).toBe("office@leelectrical.us");
    expect(plan.blockedCustomer).toBe(true);
    expect(reminderRecipient("customer@example.com").to).toBe("office@leelectrical.us");
    expect(plan.draft.tone).toBe("polite");
  });

  it("drops a non-https pay link", () => {
    const draft = buildPaymentReminderEmail({ ...sample, days: 1, payLink: "javascript:alert(1)" });
    expect(draft.html).toContain('href="#"');
    expect(draft.html).not.toContain("javascript:");
  });
});
