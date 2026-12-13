/**
 * Reading and writing backups in the backup folder, on top of {@link SyncFolder}. It knows nothing of
 * React or of when to sync; see syncPlan for what to do and the provider for when.
 */

import { buildExportObject } from "../profileIO";
import type { ProfileData } from "../../types";

import {
  attachSyncChangeMeta,
  createInitialSaveSummary,
  extractComparablePlan,
  readSyncChangeMeta,
  summarizePlanChanges,
  type ComparablePlan,
  type SnapshotChangeSummary,
} from "./changeSummary";
import { FolderError, type SyncFolder } from "./folderAccess";
import {
  decryptPayload,
  encryptPayload,
  SnapshotCryptoError,
  vaultFits,
  type VaultKey,
} from "./snapshotCrypto";
import {
  SNAPSHOT_APP,
  SNAPSHOT_FORMAT,
  SnapshotError,
  canonicalJson,
  fingerprint,
  listSnapshotIds,
  parseEnvelope,
  serializeEnvelope,
  snapshotFileName,
  snapshotId,
  snapshotsToPrune,
  snapshotTime,
  type SnapshotEnvelope,
  type SnapshotMeta,
} from "./snapshotFile";

/** How many of the newest files are looked at to find one that can be read, before giving up on the folder. */
const HEAD_CANDIDATES = 5;

/** What goes into a backup for the plan and the What if draft as they are now. */
export function backupPayload(profile: ProfileData, whatIfDraft: object | null): Record<string, unknown> {
  return buildExportObject(profile, whatIfDraft);
}

/** Fingerprint of a payload, to tell whether the plan changed since the last backup. */
export function payloadFingerprint(payload: Record<string, unknown>): string {
  return fingerprint(canonicalJson(payload));
}

export interface FolderHead {
  /** The newest backup that could be read, or null when the folder has none. */
  head: SnapshotEnvelope | null;
  /** Newer files that could not be read, usually because a cloud app has not finished copying them. */
  unreadable: number;
  /** A newer file was written by a newer version of this app, so this one should not save over it. */
  newerFormat: boolean;
}

/** Finds the newest backup in the folder. */
export async function readHead(folder: SyncFolder): Promise<FolderHead> {
  const ids = listSnapshotIds(await folder.list()).slice(0, HEAD_CANDIDATES);
  let unreadable = 0;
  let newerFormat = false;

  for (const id of ids) {
    try {
      const head = parseEnvelope(await folder.read(snapshotFileName(id)));
      return { head, unreadable, newerFormat };
    } catch (error) {
      if (error instanceof SnapshotError && error.code === "tooNew") newerFormat = true;
      else if (!(error instanceof SnapshotError)) throw error;
      unreadable += 1;
    }
  }
  return { head: null, unreadable, newerFormat };
}

/** The plan inside a backup; throws a {@link SnapshotCryptoError} when it is sealed and the key is missing or wrong. */
export async function openSnapshot(
  envelope: SnapshotEnvelope,
  vault: VaultKey | null,
): Promise<Record<string, unknown>> {
  if (envelope.encryption === null) return envelope.payload;
  if (!vault) throw new SnapshotCryptoError("passphraseNeeded", "This backup is sealed with a passphrase.");
  return decryptPayload(vault, envelope);
}

/** Whether `vault` can be tried on the backup; a backup that is not sealed needs no key. */
export function vaultOpens(envelope: SnapshotEnvelope, vault: VaultKey | null): boolean {
  return envelope.encryption === null || (vault !== null && vaultFits(vault, envelope.encryption));
}

export interface WriteRequest {
  payload: Record<string, unknown>;
  /** Seals the backup; null writes it as plain text. */
  vault: VaultKey | null;
  deviceId: string;
  deviceLabel: string;
  /** The backup this one replaces as the newest, or null for the first. */
  parentId: string | null;
  now: Date;
  /** Optional semantic change metadata embedded inside the payload (encrypted when sealed). */
  changeSummary?: SnapshotChangeSummary | null;
}

/** Saves a new backup file and checks that it can be read back. */
export async function writeSnapshot(folder: SyncFolder, request: WriteRequest): Promise<SnapshotMeta> {
  const { payload, vault, deviceId, deviceLabel, parentId, changeSummary } = request;

  // A clock that runs behind the one of the device that wrote the parent must not put the new file before it.
  let savedAt = request.now;
  let id = snapshotId(savedAt, deviceId);
  if (parentId !== null && id <= parentId) {
    savedAt = new Date(snapshotTime(parentId).getTime() + 1);
    id = snapshotId(savedAt, deviceId);
  }

  const storedPayload = attachSyncChangeMeta(payload, changeSummary);
  const meta: SnapshotMeta = { id, savedAt: savedAt.toISOString(), deviceId, deviceLabel, parentId };
  const common = { app: SNAPSHOT_APP, format: SNAPSHOT_FORMAT, ...meta } as const;
  const envelope: SnapshotEnvelope = vault
    ? { ...common, ...(await encryptPayload(vault, id, storedPayload)) }
    : { ...common, encryption: null, payload: storedPayload };

  const fileName = snapshotFileName(id);
  await folder.write(fileName, serializeEnvelope(envelope));

  const written = parseEnvelope(await folder.read(fileName));
  if (written.id !== id) throw new SnapshotError("invalid", "The backup that was saved could not be read back.");
  return meta;
}

/** Reads a single backup by id, returning null if it is absent or not readable. */
export async function readSnapshotById(folder: SyncFolder, id: string): Promise<SnapshotEnvelope | null> {
  try {
    return parseEnvelope(await folder.read(snapshotFileName(id)));
  } catch (error) {
    if (error instanceof SnapshotError) return null;
    if (error instanceof FolderError && error.code === "missing") return null;
    throw error;
  }
}

export interface SnapshotHistoryEntry {
  id: string;
  savedAt: string;
  deviceLabel: string;
  parentId: string | null;
  encrypted: boolean;
  /** True when the backup is encrypted with a key this device does not currently hold. */
  locked: boolean;
  /** True for the newest readable backup in the folder. */
  isLatest: boolean;
  /** True when this backup matches the last version synced by this device. */
  isCurrentLocal: boolean;
  summary: SnapshotChangeSummary | null;
}

export interface ListHistoryOptions {
  maxEntries?: number;
  currentLocalId?: string | null;
}

interface ParsedHistoryRow {
  envelope: SnapshotEnvelope;
  locked: boolean;
  plan: ComparablePlan | null;
  storedSummary: SnapshotChangeSummary | null;
}

const DEFAULT_HISTORY_LIMIT = 30;
const MAX_RECENT_SAVES = 5;

async function tryOpenPlan(
  envelope: SnapshotEnvelope,
  vault: VaultKey | null,
): Promise<{ locked: boolean; plan: ComparablePlan | null; storedSummary: SnapshotChangeSummary | null }> {
  if (!vaultOpens(envelope, vault)) {
    return { locked: true, plan: null, storedSummary: null };
  }
  try {
    const opened = await openSnapshot(envelope, vault);
    return {
      locked: false,
      plan: extractComparablePlan(opened),
      storedSummary: readSyncChangeMeta(opened),
    };
  } catch (error) {
    if (error instanceof SnapshotCryptoError && error.code === "wrongPassphrase") {
      return { locked: true, plan: null, storedSummary: null };
    }
    return { locked: false, plan: null, storedSummary: null };
  }
}

function resolveRowSummary(
  row: ParsedHistoryRow,
  index: number,
  rows: readonly ParsedHistoryRow[],
  byId: ReadonlyMap<string, ParsedHistoryRow>,
): SnapshotChangeSummary | null {
  if (row.storedSummary) return row.storedSummary;
  if (!row.plan) return null;

  const parentRow = row.envelope.parentId ? byId.get(row.envelope.parentId) : undefined;
  let olderPlan = parentRow?.plan ?? null;
  if (!olderPlan) {
    for (let j = index + 1; j < rows.length; j++) {
      if (rows[j].plan) {
        olderPlan = rows[j].plan;
        break;
      }
    }
  }
  if (olderPlan) return summarizePlanChanges(olderPlan, row.plan);
  if (row.envelope.parentId === null) return createInitialSaveSummary();
  return null;
}

/**
 * Lists readable backups in the folder, newest first, with semantic change summaries.
 * Backups written before change metadata existed are summarized on the fly against their parent.
 */
export async function listSnapshotHistory(
  folder: SyncFolder,
  vault: VaultKey | null,
  options: ListHistoryOptions = {},
): Promise<SnapshotHistoryEntry[]> {
  const maxEntries = options.maxEntries ?? DEFAULT_HISTORY_LIMIT;
  const currentLocalId = options.currentLocalId ?? null;
  const ids = listSnapshotIds(await folder.list()).slice(0, maxEntries);

  const rows: ParsedHistoryRow[] = [];
  for (const id of ids) {
    const envelope = await readSnapshotById(folder, id);
    if (!envelope) continue;
    const opened = await tryOpenPlan(envelope, vault);
    rows.push({ envelope, ...opened });
  }

  const byId = new Map(rows.map((row) => [row.envelope.id, row]));
  return rows.map((row, index) => ({
    id: row.envelope.id,
    savedAt: row.envelope.savedAt,
    deviceLabel: row.envelope.deviceLabel,
    parentId: row.envelope.parentId,
    encrypted: row.envelope.encryption !== null,
    locked: row.locked,
    isLatest: index === 0,
    isCurrentLocal: currentLocalId !== null && row.envelope.id === currentLocalId,
    summary: resolveRowSummary(row, index, rows, byId),
  }));
}

export interface RecentSaveSummary {
  id: string;
  savedAt: string;
  deviceLabel: string;
  summary: SnapshotChangeSummary | null;
}

export interface PromptInsights {
  /** Net changes in the cloud backup (vs this device, or vs common ancestor on conflict). */
  cloudChanges: SnapshotChangeSummary | null;
  /** On conflict, what changed on this device since the common ancestor (when readable). */
  localChanges: SnapshotChangeSummary | null;
  /** Saves in the folder newer than `lastSyncedId`, newest first (up to 5). */
  recentSaves: RecentSaveSummary[];
}

export interface BuildPromptInsightsRequest {
  folder: SyncFolder;
  head: SnapshotEnvelope;
  vault: VaultKey | null;
  localPlan: ComparablePlan | null;
  lastSyncedId: string | null;
  isConflict: boolean;
  deviceWasEmpty: boolean;
}

/**
 * Inspects the folder head and recent saves so the sync prompt can explain *what* changed and how
 * important it is before the user chooses which version to keep.
 */
export async function buildPromptInsights(request: BuildPromptInsightsRequest): Promise<PromptInsights | null> {
  const { folder, head, vault, localPlan, lastSyncedId, isConflict, deviceWasEmpty } = request;
  const headOpened = await tryOpenPlan(head, vault);
  if (headOpened.locked || !headOpened.plan) return null;

  // Inspect recent snapshots up to and including the common ancestor (if still in the folder).
  const ids = listSnapshotIds(await folder.list()).slice(0, MAX_RECENT_SAVES + 2);
  const rows: ParsedHistoryRow[] = [];
  for (const id of ids) {
    const envelope = id === head.id ? head : await readSnapshotById(folder, id);
    if (!envelope) continue;
    const opened = id === head.id ? headOpened : await tryOpenPlan(envelope, vault);
    rows.push({ envelope, ...opened });
    if (lastSyncedId !== null && id <= lastSyncedId) break;
  }

  // If lastSyncedId was older than the recent window, try reading it directly as the 3-way base.
  let basePlan: ComparablePlan | null = null;
  if (lastSyncedId !== null) {
    const inRows = rows.find((row) => row.envelope.id === lastSyncedId);
    if (inRows) {
      basePlan = inRows.plan;
    } else {
      const baseEnvelope = await readSnapshotById(folder, lastSyncedId);
      if (baseEnvelope) {
        const opened = await tryOpenPlan(baseEnvelope, vault);
        basePlan = opened.plan;
      }
    }
  }

  const byId = new Map(rows.map((row) => [row.envelope.id, row]));
  const recentSaves: RecentSaveSummary[] = [];
  for (let i = 0; i < rows.length && recentSaves.length < MAX_RECENT_SAVES; i++) {
    const row = rows[i];
    if (lastSyncedId !== null && row.envelope.id <= lastSyncedId) break;
    recentSaves.push({
      id: row.envelope.id,
      savedAt: row.envelope.savedAt,
      deviceLabel: row.envelope.deviceLabel,
      summary: resolveRowSummary(row, i, rows, byId),
    });
  }

  const headSummary = resolveRowSummary(rows[0] ?? { envelope: head, ...headOpened }, 0, rows, byId);

  let cloudChanges: SnapshotChangeSummary | null = null;
  let localChanges: SnapshotChangeSummary | null = null;

  if (isConflict && basePlan && localPlan) {
    cloudChanges = summarizePlanChanges(basePlan, headOpened.plan);
    if (headOpened.storedSummary?.restoredFromId && headOpened.storedSummary.restoredFromSavedAt) {
      cloudChanges = {
        ...cloudChanges,
        importance: "major",
        items: [
          { kind: "restoredVersion", importance: "major" },
          ...cloudChanges.items.filter((item) => item.kind !== "restoredVersion"),
        ],
        restoredFromId: headOpened.storedSummary.restoredFromId,
        restoredFromSavedAt: headOpened.storedSummary.restoredFromSavedAt,
      };
    }
    localChanges = summarizePlanChanges(basePlan, localPlan);
  } else if (!deviceWasEmpty && localPlan) {
    const diff = summarizePlanChanges(localPlan, headOpened.plan);
    if (headOpened.storedSummary?.restoredFromId && headOpened.storedSummary.restoredFromSavedAt) {
      cloudChanges = {
        importance: "major",
        items: [
          { kind: "restoredVersion", importance: "major" },
          ...diff.items.filter((item) => item.kind !== "restoredVersion"),
        ],
        restoredFromId: headOpened.storedSummary.restoredFromId,
        restoredFromSavedAt: headOpened.storedSummary.restoredFromSavedAt,
      };
    } else if (diff.items.length > 0) {
      cloudChanges = diff;
    } else {
      cloudChanges = headSummary;
    }
  } else {
    cloudChanges = headSummary;
  }

  return { cloudChanges, localChanges, recentSaves };
}

/** Deletes the backups the retention rule no longer keeps; returns how many it removed. */
export async function pruneSnapshots(folder: SyncFolder, now: Date): Promise<number> {
  const doomed = snapshotsToPrune(await folder.list(), now);
  let removed = 0;
  for (const fileName of doomed) {
    try {
      await folder.remove(fileName);
      removed += 1;
    } catch {
      // A file that can't be removed now is tried again at the next pruning.
    }
  }
  return removed;
}
