/** What's kept about an uploaded file (the assets table mirrors it). */
export interface StoredFile {
  /** The provider's key for the file (Cloudinary public_id, S3 object key...). */
  public_id: string;
  /** The provider's kind of file, needed by some providers to delete it (e.g. Cloudinary "image" / "raw"). */
  resource_type: string;
  /** Public URL the web app can load the file from. */
  url: string;
  format: string | null;
  bytes: number;
  width: number | null;
  height: number | null;
}

export interface UploadInput {
  data: Buffer;
  /** Sub-folder (prefix) inside the app's storage root, e.g. the business id. */
  folder: string;
  /** e.g. "image/png"; providers that store a content type (S3) need it. */
  mime_type: string;
}

/**
 * One file storage provider. StorageService uses the one chosen by STORAGE_PROVIDER.
 *
 * Adding a provider (e.g. AWS S3):
 * 1. Implement this in drivers/<name>.driver.ts. Use the object key as public_id; resource_type
 *    can be any label the driver understands when deleting (e.g. "image" / "raw").
 * 2. Add <name> to STORAGE_PROVIDERS and its settings to Env/validateEnv (config/env.config.ts).
 * 3. Add a case to the switch in storage.module.ts.
 * Nothing else changes: callers only see StorageService and StoredFile.
 */
export interface StorageDriver {
  upload(input: UploadInput): Promise<StoredFile>;
  remove(public_id: string, resource_type: string): Promise<void>;
}

/** Injection token for the active StorageDriver. */
export const STORAGE_DRIVER = Symbol('STORAGE_DRIVER');
