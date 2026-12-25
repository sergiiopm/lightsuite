export type ErrorCode =
  | "notFound"
  | "inUse"
  | "readOnly"
  | "accessDenied"
  | "diskFull"
  /** The old file is gone and the new one could not take its name. The message is the path where it is. */
  | "copyKept"
  | "changedOnDisk"
  | "alreadyOpen"
  | "passwordProtected"
  | "legacyFormat"
  | "notDocx"
  | "damaged"
  | "tooLarge"
  | "unsupportedFormat"
  | "unsupportedImage"
  /** The content shows an image that the package does not have. Nothing was written. */
  | "missingImage"
  | "notEncodable"
  | "blockedLink"
  | "closed"
  | "unknown";

export class BackendError extends Error {
  readonly code: ErrorCode;
  /** With `alreadyOpen`, the document that has the file. */
  readonly documentId?: string;

  constructor(code: ErrorCode, detail = "", documentId?: string) {
    super(detail || code);
    this.name = "BackendError";
    this.code = code;
    this.documentId = documentId;
  }
}
