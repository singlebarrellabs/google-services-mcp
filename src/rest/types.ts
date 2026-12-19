import type { RestServiceName } from "./services.js";

/** One parameter from a Google discovery method definition. */
export interface RestParameter {
  name: string;
  location: "path" | "query";
  type: string;
  format?: string;
  description?: string;
  required?: boolean;
  repeated?: boolean;
  default?: string;
  enum?: string[];
  pattern?: string;
}

/** A schema reference such as `Message` or a method's inline request ref. */
export interface RestSchemaRef {
  $ref?: string;
  type?: string;
  description?: string;
  required?: boolean;
}

export interface RestMediaUpload {
  accept?: string[];
  maxSize?: string;
  simplePath?: string;
}

export interface RestMethod {
  id: string;
  httpMethod: string;
  path: string;
  flatPath?: string;
  description?: string;
  parameterOrder?: string[];
  parameters: RestParameter[];
  request?: RestSchemaRef;
  response?: RestSchemaRef;
  supportsMediaUpload?: boolean;
  supportsMediaDownload?: boolean;
  mediaUpload?: RestMediaUpload;
  scopes?: string[];
}

export interface RestServiceCatalog {
  name: RestServiceName;
  version: string;
  rootUrl: string;
  servicePath: string;
  discoveryUrl: string;
  methods: RestMethod[];
}

export interface RestSnapshotService extends Omit<RestServiceCatalog, "name" | "discoveryUrl"> {
  name: RestServiceName;
}

export type RestDiscoverySnapshot = Record<RestServiceName, RestSnapshotService>;
