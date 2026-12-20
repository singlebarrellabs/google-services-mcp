// Google APIs exposed through the dynamic REST layer. Each service name is the
// API discovery name (People is `people`, matching method ids such as
// `people.people.get`). Discovery URLs are public and carry no credentials.

export interface RestServiceDefinition {
  /** Google API discovery name and method-id prefix. */
  name: string;
  version: string;
  discoveryUrl: string;
  /** Expected discovery rootUrl, validated on every catalog load path. */
  expectedRootUrl: string;
  /** Expected discovery servicePath, validated on every catalog load path. */
  expectedServicePath: string;
  /** Human-readable product label for tool descriptions. */
  label: string;
}

export const REST_SERVICES = {
  gmail: {
    name: "gmail",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest",
    expectedRootUrl: "https://gmail.googleapis.com/",
    expectedServicePath: "",
    label: "Gmail API v1",
  },
  calendar: {
    name: "calendar",
    version: "v3",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest",
    expectedRootUrl: "https://www.googleapis.com/",
    expectedServicePath: "calendar/v3/",
    label: "Calendar API v3",
  },
  drive: {
    name: "drive",
    version: "v3",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest",
    expectedRootUrl: "https://www.googleapis.com/",
    expectedServicePath: "drive/v3/",
    label: "Drive API v3",
  },
  people: {
    name: "people",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/people/v1/rest",
    expectedRootUrl: "https://people.googleapis.com/",
    expectedServicePath: "",
    label: "People API v1",
  },
  tasks: {
    name: "tasks",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/tasks/v1/rest",
    expectedRootUrl: "https://tasks.googleapis.com/",
    expectedServicePath: "",
    label: "Tasks API v1",
  },
  sheets: {
    name: "sheets",
    version: "v4",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/sheets/v4/rest",
    expectedRootUrl: "https://sheets.googleapis.com/",
    expectedServicePath: "",
    label: "Sheets API v4",
  },
  docs: {
    name: "docs",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/docs/v1/rest",
    expectedRootUrl: "https://docs.googleapis.com/",
    expectedServicePath: "",
    label: "Docs API v1",
  },
  slides: {
    name: "slides",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/slides/v1/rest",
    expectedRootUrl: "https://slides.googleapis.com/",
    expectedServicePath: "",
    label: "Slides API v1",
  },
  chat: {
    name: "chat",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/chat/v1/rest",
    expectedRootUrl: "https://chat.googleapis.com/",
    expectedServicePath: "",
    label: "Chat API v1",
  },
  youtube: {
    name: "youtube",
    version: "v3",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest",
    expectedRootUrl: "https://youtube.googleapis.com/",
    expectedServicePath: "",
    label: "YouTube Data API v3",
  },
  forms: {
    name: "forms",
    version: "v1",
    discoveryUrl: "https://forms.googleapis.com/$discovery/rest?version=v1",
    expectedRootUrl: "https://forms.googleapis.com/",
    expectedServicePath: "",
    label: "Forms API v1",
  },
  meet: {
    name: "meet",
    version: "v2",
    discoveryUrl: "https://meet.googleapis.com/$discovery/rest?version=v2",
    expectedRootUrl: "https://meet.googleapis.com/",
    expectedServicePath: "",
    label: "Meet API v2",
  },
} as const satisfies Record<string, RestServiceDefinition>;

export type RestServiceName = keyof typeof REST_SERVICES;

export const REST_SERVICE_NAMES = Object.keys(REST_SERVICES) as RestServiceName[];

export function isRestServiceName(value: string): value is RestServiceName {
  return Object.hasOwn(REST_SERVICES, value);
}

/** Resolve the service from a method id such as `youtube.captions.download`. */
export function serviceFromMethodId(methodId: string): RestServiceName | undefined {
  const [prefix] = methodId.split(".");
  if (prefix !== undefined && isRestServiceName(prefix)) return prefix;
  return undefined;
}
