// Google APIs exposed through the dynamic REST layer. Each service name is the
// API discovery name (People is `people`, matching method ids such as
// `people.people.get`). Discovery URLs are public and carry no credentials.

export interface RestServiceDefinition {
  /** Google API discovery name and method-id prefix. */
  name: string;
  version: string;
  discoveryUrl: string;
  /** Human-readable product label for tool descriptions. */
  label: string;
}

export const REST_SERVICES = {
  gmail: {
    name: "gmail",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/gmail/v1/rest",
    label: "Gmail API v1",
  },
  calendar: {
    name: "calendar",
    version: "v3",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest",
    label: "Calendar API v3",
  },
  drive: {
    name: "drive",
    version: "v3",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/drive/v3/rest",
    label: "Drive API v3",
  },
  people: {
    name: "people",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/people/v1/rest",
    label: "People API v1",
  },
  tasks: {
    name: "tasks",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/tasks/v1/rest",
    label: "Tasks API v1",
  },
  sheets: {
    name: "sheets",
    version: "v4",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/sheets/v4/rest",
    label: "Sheets API v4",
  },
  docs: {
    name: "docs",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/docs/v1/rest",
    label: "Docs API v1",
  },
  slides: {
    name: "slides",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/slides/v1/rest",
    label: "Slides API v1",
  },
  chat: {
    name: "chat",
    version: "v1",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/chat/v1/rest",
    label: "Chat API v1",
  },
  youtube: {
    name: "youtube",
    version: "v3",
    discoveryUrl: "https://www.googleapis.com/discovery/v1/apis/youtube/v3/rest",
    label: "YouTube Data API v3",
  },
  forms: {
    name: "forms",
    version: "v1",
    discoveryUrl: "https://forms.googleapis.com/$discovery/rest?version=v1",
    label: "Forms API v1",
  },
  meet: {
    name: "meet",
    version: "v2",
    discoveryUrl: "https://meet.googleapis.com/$discovery/rest?version=v2",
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
