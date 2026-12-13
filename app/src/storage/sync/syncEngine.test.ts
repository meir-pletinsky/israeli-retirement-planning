import { describe, expect, it } from "vitest";

import { buildTestProfile } from "../../test/domainFixtures";
import { createMemoryFolder } from "../../test/memoryFolder";
import { EMPTY_PROFILE } from "../../types";

import { createInitialSaveSummary, readSyncChangeMeta, summarizePlanChanges } from "./changeSummary";
import { deriveVaultKey } from "./snapshotCrypto";
import {
  backupPayload,
  buildPromptInsights,
  listSnapshotHistory,
  openSnapshot,
  payloadFingerprint,
  pruneSnapshots,
  readHead,
  vaultOpens,
  writeSnapshot,
} from "./syncEngine";
import { snapshotFileName } from "./snapshotFile";

const DEVICE = { deviceId: "abcd1234-ef56", deviceLabel: "Edge on Windows" };
const PAYLOAD = { personal: { age: 50 } };

function request(overrides: Partial<Parameters<typeof writeSnapshot>[1]> = {}) {
  return { payload: PAYLOAD, vault: null, parentId: null, now: new Date("2026-06-15T10:00:00.000Z"), ...DEVICE, ...overrides };
}

describe("backup payload", () => {
  it("is the same for plans that differ only in how their objects were built", () => {
    const rebuilt = JSON.parse(JSON.stringify({ ...EMPTY_PROFILE, personal: { ...EMPTY_PROFILE.personal } }));
    const reversed = Object.fromEntries(Object.entries(rebuilt).reverse());

    expect(payloadFingerprint(backupPayload(EMPTY_PROFILE, null))).toBe(payloadFingerprint(reversed));
  });

  it("changes with the plan and with the What if draft", () => {
    const base = payloadFingerprint(backupPayload(EMPTY_PROFILE, null));

    expect(payloadFingerprint(backupPayload({ ...EMPTY_PROFILE, personal: { ...EMPTY_PROFILE.personal, age: 61 } }, null))).not.toBe(base);
    expect(payloadFingerprint(backupPayload(EMPTY_PROFILE, { overrides: { retirementAge: 62 } }))).not.toBe(base);
  });
});

describe("writing and reading backups", () => {
  it("finds nothing in an empty folder", async () => {
    expect(await readHead(createMemoryFolder())).toEqual({ head: null, unreadable: 0, newerFormat: false });
  });

  it("writes a plain backup that reads back as the newest", async () => {
    const folder = createMemoryFolder();

    const first = await writeSnapshot(folder, request());
    const second = await writeSnapshot(folder, request({ parentId: first.id, now: new Date("2026-06-15T10:05:00.000Z"), payload: { personal: { age: 51 } } }));
    const { head } = await readHead(folder);

    expect(head?.id).toBe(second.id);
    expect(head?.parentId).toBe(first.id);
    expect(head && (await openSnapshot(head, null))).toEqual({ personal: { age: 51 } });
    expect(folder.files.size).toBe(2);
  });

  it("writes a sealed backup that holds no readable plan, and opens only with the key", async () => {
    const folder = createMemoryFolder();
    const vault = await deriveVaultKey("correct horse", undefined, { iterations: 1000 });

    await writeSnapshot(folder, request({ vault }));
    const { head } = await readHead(folder);

    expect([...folder.files.values()][0]).not.toContain("personal");
    expect(head && vaultOpens(head, null)).toBe(false);
    expect(head && vaultOpens(head, vault)).toBe(true);
    await expect(openSnapshot(head!, null)).rejects.toMatchObject({ code: "passphraseNeeded" });
    expect(await openSnapshot(head!, vault)).toEqual(PAYLOAD);
  });

  it("puts a new backup after its parent even when this device's clock is behind", async () => {
    const folder = createMemoryFolder();
    const parent = await writeSnapshot(folder, request({ now: new Date("2026-06-15T10:00:00.000Z") }));

    const child = await writeSnapshot(folder, request({ parentId: parent.id, now: new Date("2026-06-15T09:00:00.000Z"), deviceId: "zzzz9999" }));

    expect(child.id > parent.id).toBe(true);
    expect((await readHead(folder)).head?.id).toBe(child.id);
  });

  it("passes over a newest file that is not readable yet and says so", async () => {
    const folder = createMemoryFolder();
    const good = await writeSnapshot(folder, request());
    folder.files.set(snapshotFileName("20260615T110000000Z-ffff0000"), '{"app":"israeli-retirement-planning","format":1,');

    const result = await readHead(folder);

    expect(result.head?.id).toBe(good.id);
    expect(result.unreadable).toBe(1);
    expect(result.newerFormat).toBe(false);
  });

  it("notices a backup written by a newer version of the app", async () => {
    const folder = createMemoryFolder();
    await writeSnapshot(folder, request());
    const newer = JSON.stringify({ app: "israeli-retirement-planning", format: 2 });
    folder.files.set(snapshotFileName("20260615T110000000Z-ffff0000"), newer);

    expect((await readHead(folder)).newerFormat).toBe(true);
  });

  it("ignores files in the folder that are not backups", async () => {
    const folder = createMemoryFolder();
    folder.files.set("holiday.jpg", "not json");

    expect(await readHead(folder)).toEqual({ head: null, unreadable: 0, newerFormat: false });
  });
});

describe("pruneSnapshots", () => {
  it("removes old backups and nothing else", async () => {
    const folder = createMemoryFolder();
    folder.files.set("holiday.jpg", "x");
    for (let i = 0; i < 25; i++) {
      const day = String(i + 1).padStart(2, "0");
      folder.files.set(snapshotFileName(`202604${day}T100000000Z-abcd1234`), "{}");
    }

    const removed = await pruneSnapshots(folder, new Date("2026-06-15T12:00:00Z"));

    expect(removed).toBe(5);
    expect(folder.files.has("holiday.jpg")).toBe(true);
    expect(folder.files.size).toBe(21);
  });
});

describe("snapshot history and prompt insights", () => {
  it("lists newest-first history using stored summaries and falls back to diffing legacy snapshots", async () => {
    const folder = createMemoryFolder();
    const base = buildTestProfile({ age: 45, retirementAge: 62 });
    const legacyChanged = buildTestProfile({ age: 45, retirementAge: 62 });
    legacyChanged.assumptions.inflationPct = 3.4;
    const latest = buildTestProfile({ age: 45, retirementAge: 60 });
    latest.assumptions.inflationPct = 3.4;

    const first = await writeSnapshot(
      folder,
      request({
        payload: backupPayload(base, null),
        changeSummary: createInitialSaveSummary(),
        now: new Date("2026-06-15T10:00:00.000Z"),
      }),
    );
    // Legacy snapshot: no changeSummary stored in payload
    const second = await writeSnapshot(
      folder,
      request({
        payload: backupPayload(legacyChanged, null),
        parentId: first.id,
        now: new Date("2026-06-15T10:05:00.000Z"),
      }),
    );
    const thirdSummary = summarizePlanChanges(
      { profile: legacyChanged, whatIfDraft: null },
      { profile: latest, whatIfDraft: null },
    );
    const third = await writeSnapshot(
      folder,
      request({
        payload: backupPayload(latest, null),
        changeSummary: thirdSummary,
        parentId: second.id,
        now: new Date("2026-06-15T10:10:00.000Z"),
      }),
    );

    const history = await listSnapshotHistory(folder, null, { currentLocalId: second.id });
    expect(history.map((e) => e.id)).toEqual([third.id, second.id, first.id]);
    expect(history[0]).toMatchObject({ isLatest: true, isCurrentLocal: false, locked: false, summary: thirdSummary });
    expect(history[1]).toMatchObject({
      isLatest: false,
      isCurrentLocal: true,
      locked: false,
      summary: { importance: "moderate", items: [{ kind: "assumptions", importance: "moderate" }] },
    });
    expect(history[2]).toMatchObject({
      isLatest: false,
      summary: createInitialSaveSummary(),
    });
  });

  it("marks encrypted snapshots locked without a vault and unlocks them when given the vault", async () => {
    const folder = createMemoryFolder();
    const vault = await deriveVaultKey("secret passphrase", undefined, { iterations: 1000 });
    const summary = createInitialSaveSummary();

    await writeSnapshot(
      folder,
      request({
        payload: backupPayload(buildTestProfile({ age: 50 }), null),
        changeSummary: summary,
        vault,
      }),
    );

    // Ensure metadata is encrypted inside ciphertext, never plaintext in the file
    expect([...folder.files.values()][0]).not.toContain("syncChange");
    expect([...folder.files.values()][0]).not.toContain("initialSave");

    const locked = await listSnapshotHistory(folder, null);
    expect(locked[0].locked).toBe(true);
    expect(locked[0].summary).toBeNull();

    const unlocked = await listSnapshotHistory(folder, vault);
    expect(unlocked[0].locked).toBe(false);
    expect(unlocked[0].summary).toEqual(summary);

    const head = (await readHead(folder)).head!;
    expect(readSyncChangeMeta(await openSnapshot(head, vault))).toEqual(summary);
  });

  it("computes 3-way conflict insights relative to the common synced ancestor", async () => {
    const folder = createMemoryFolder();
    const ancestor = buildTestProfile({ age: 45, retirementAge: 62 });
    const cloudProfile = buildTestProfile({ age: 45, retirementAge: 62 });
    cloudProfile.equity.usdToIlsRate = 3.72;
    cloudProfile.equity.usdToIlsRateDate = "2026-06-15";
    const localProfile = buildTestProfile({ age: 45, retirementAge: 60 });

    const baseSnap = await writeSnapshot(
      folder,
      request({ payload: backupPayload(ancestor, null), now: new Date("2026-06-15T10:00:00.000Z") }),
    );
    const cloudSnap = await writeSnapshot(
      folder,
      request({
        payload: backupPayload(cloudProfile, null),
        parentId: baseSnap.id,
        now: new Date("2026-06-15T10:15:00.000Z"),
        deviceId: "other-dev",
        deviceLabel: "Chrome on Mac",
      }),
    );

    const head = (await readHead(folder)).head!;
    const insights = await buildPromptInsights({
      folder,
      head,
      vault: null,
      localPlan: { profile: localProfile, whatIfDraft: null },
      deviceWasEmpty: false,
      lastSyncedId: baseSnap.id,
      isConflict: true,
    });

    expect(insights?.cloudChanges).toEqual({
      importance: "minor",
      items: [{ kind: "fxRateAuto", importance: "minor" }],
    });
    expect(insights?.localChanges).toEqual({
      importance: "major",
      items: [{ kind: "personal", importance: "major" }],
    });
    expect(insights?.recentSaves).toHaveLength(1);
    expect(insights?.recentSaves[0].id).toBe(cloudSnap.id);
  });
});
