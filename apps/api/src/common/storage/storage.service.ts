import { Inject, Injectable } from '@nestjs/common';
import { STORAGE_DRIVER, type StorageDriver, type StoredFile, type UploadInput } from './storage.types.js';

export type { StoredFile } from './storage.types.js';

/**
 * File storage through the provider chosen by STORAGE_PROVIDER (see storage.module.ts).
 * Callers only see `StoredFile`, so switching provider (e.g. to S3) doesn't touch them.
 */
@Injectable()
export class StorageService {
  constructor(@Inject(STORAGE_DRIVER) private readonly driver: StorageDriver) {}

  upload(input: UploadInput): Promise<StoredFile> {
    return this.driver.upload(input);
  }

  remove(public_id: string, resource_type: string): Promise<void> {
    return this.driver.remove(public_id, resource_type);
  }
}
