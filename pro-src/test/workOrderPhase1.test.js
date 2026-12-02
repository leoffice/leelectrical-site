import { describe, expect, it } from "vitest";
import {
  LE_BRAND,
  createLeProCrm,
  createRoveCrm,
  createMemoryMedia,
  createPassthroughTranscriber,
  createMemoryStore,
  createWorkOrderService,
} from "../src/modules/workorders/index.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function harness() {
  const crm = createLeProCrm(async ({ sourceType, sourceId }) => ({
    title: sourceType === "calendar" ? "Panel visit" : "Walkthrough",
    customerName: "Preview Customer",
    address: "1 Preview Street",
    whenLabel: "Today",
    sourceId,
  }));
  const media = createMemoryMedia();
  const service = createWorkOrderService({
    store: createMemoryStore(),
    media,
    transcribe: createPassthroughTranscriber(),
    crm,
    now: (() => {
      let n = 1000;
      return () => n++;
    })(),
  });
  return { service, media };
}

describe("work order phase 1", () => {
  it("creates from a calendar event, claims by name, and submits a service call", async () => {
    const { service, media } = harness();
    const created = await service.create({
      tenantId: LE_BRAND.tenantId,
      kind: "service",
      sourceType: "calendar",
      sourceId: "cal-1",
      roster: LE_BRAND.roster,
    });
    expect(created.tenantId).toBe("le");
    expect(created.link).toContain("/wo/le/");
    const claimed = await service.claim({ tenantId: "le", id: created.id, name: "Carlos" });
    expect(claimed.events.some((e) => e.type === "claimed")).toBe(true);
    await service.saveFields({
      tenantId: "le",
      id: created.id,
      clockIn: "08:00",
      clockOut: "10:30",
      coworkers: ["Mike"],
      workDone: "Replaced the breaker.",
    });
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const saved = await service.addMedia({
        tenantId: "le",
        id: created.id,
        role: "photo",
        bytes: PNG,
        mime: "image/png",
        filename: `shot-${i}.png`,
        bucket: i === 0 ? "preview" : "durable",
      });
      ids.push(saved.media.id);
    }
    const marked = await service.addMarkup({
      tenantId: "le",
      id: created.id,
      originalId: ids[0],
      bytes: Buffer.from("marked-up"),
      mime: "image/png",
      filename: "markup.png",
    });
    const voice = await service.addMedia({
      tenantId: "le",
      id: created.id,
      role: "voice",
      bytes: Buffer.from("RIFF"),
      mime: "audio/wav",
      filename: "note.wav",
      transcript: "Breaker was hot.",
    });
    const video = await service.addMedia({
      tenantId: "le",
      id: created.id,
      role: "video",
      bytes: Buffer.from("webm"),
      mime: "video/webm",
      filename: "walk.webm",
      transcript: "Showing the panel.",
    });
    const done = await service.submit({ tenantId: "le", id: created.id });
    expect(done.status).toBe("submitted");
    expect(done.events.some((e) => e.type === "submitted")).toBe(true);
    const original = await media.get(ids[0]);
    const copy = await media.get(marked.media.id);
    expect(original.body.toString()).not.toBe(copy.body.toString());
    expect(done.media.some((m) => m.id === ids[0] && !m.markup)).toBe(true);
    expect(done.media.some((m) => m.markup && m.originalId === ids[0])).toBe(true);
    expect(voice.media.transcript).toBe("Breaker was hot.");
    expect(video.media.transcript).toBe("Showing the panel.");
    const report = service.officeReport("le", created.id);
    expect(report.audience).toBe("office");
    expect(report.pricing).toBe(null);
    expect(JSON.stringify(report)).not.toMatch(/invoice|sola|amount/i);
  });

  it("blocks a service call under 3 photos and allows an estimate with none", async () => {
    const { service } = harness();
    const serviceOrder = await service.create({
      tenantId: "le",
      kind: "service",
      sourceType: "customer",
      sourceId: "cus-1",
      roster: ["Carlos"],
    });
    await service.claim({ tenantId: "le", id: serviceOrder.id, name: "Carlos" });
    await service.saveFields({ tenantId: "le", id: serviceOrder.id, workDone: "Looked at the panel." });
    await expect(service.submit({ tenantId: "le", id: serviceOrder.id })).rejects.toThrow(/3 photos/);

    const estimate = await service.create({
      tenantId: "le",
      kind: "estimate",
      sourceType: "customer",
      sourceId: "cus-1",
      roster: ["Carlos"],
    });
    await service.claim({ tenantId: "le", id: estimate.id, name: "Carlos" });
    await service.saveFields({ tenantId: "le", id: estimate.id, workDone: "Panel upgrade needed." });
    const voice = await service.addMedia({
      tenantId: "le",
      id: estimate.id,
      role: "voice",
      bytes: Buffer.from("RIFF"),
      mime: "audio/wav",
      filename: "est.wav",
      transcript: "Customer wants a new panel.",
    });
    const done = await service.submit({ tenantId: "le", id: estimate.id });
    expect(done.status).toBe("submitted");
    expect(done.media.filter((m) => m.role === "photo" || m.role === "video")).toHaveLength(0);
    expect(voice.media.transcript).toMatch(/panel/);
  });

  it("keeps Rove unconnected and refuses a blank tenant", async () => {
    const rove = createRoveCrm();
    await expect(rove.resolve({ tenantId: "rove", sourceType: "customer", sourceId: "1" })).rejects.toThrow(/not connected/);
    const { service } = harness();
    await expect(
      service.create({ tenantId: "", kind: "service", sourceType: "calendar", sourceId: "x" }),
    ).rejects.toThrow(/tenantId/);
  });
});
