// Registers every adapter the bridge ships. Kept separate from `registry.ts` so
// the registry stays dependency-free and tests can install their own adapters.

import { googleOnlyAdapters } from "../google-only.js";
import { getBridgedAdapter, registerBridgeAdapter } from "../registry.js";
import { CalendarReadAdapters } from "./calendar-read.js";
import { CalendarWriteAdapters } from "./calendar-write.js";
import { ContactsReadAdapters } from "./contacts-read.js";
import { DocsReadAdapters } from "./docs-read.js";
import { DriveReadAdapters } from "./drive-read.js";
import { DriveWriteAdapters } from "./drive-write.js";
import { GmailReadAdapters } from "./gmail-read.js";
import { GmailWriteAdapters } from "./gmail-write.js";
import { SheetsReadAdapters } from "./sheets-read.js";
import { SlidesReadAdapters } from "./slides-read.js";
import { TasksReadAdapters } from "./tasks-read.js";
import { TasksWriteAdapters } from "./tasks-write.js";
import { WorkspaceWriteAdapters } from "./workspace-write.js";

const ALL = [
  ...CalendarReadAdapters,
  ...CalendarWriteAdapters,
  ...ContactsReadAdapters,
  ...DocsReadAdapters,
  ...DriveReadAdapters,
  ...DriveWriteAdapters,
  ...GmailReadAdapters,
  ...GmailWriteAdapters,
  ...SheetsReadAdapters,
  ...SlidesReadAdapters,
  ...WorkspaceWriteAdapters,
  ...TasksReadAdapters,
  ...TasksWriteAdapters,
  ...googleOnlyAdapters(),
];

/** Idempotent: a test that resets the registry can register everything again. */
export function registerAllBridgeAdapters(): void {
  for (const adapter of ALL) {
    if (getBridgedAdapter(adapter.localName) === undefined) registerBridgeAdapter(adapter);
  }
}
