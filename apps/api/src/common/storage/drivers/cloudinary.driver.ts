import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import type { StorageDriver, StoredFile, UploadInput } from '../storage.types.js';

export interface CloudinaryDriverOptions {
  cloud_name: string;
  api_key: string;
  api_secret: string;
  /** Root folder for everything this app uploads. */
  folder: string;
}

/** Stores files on Cloudinary; it picks image vs raw (e.g. PDF) itself. */
export class CloudinaryDriver implements StorageDriver {
  private readonly root: string;

  constructor(options: CloudinaryDriverOptions) {
    cloudinary.config({
      cloud_name: options.cloud_name,
      api_key: options.api_key,
      api_secret: options.api_secret,
      secure: true,
    });
    this.root = options.folder;
  }

  upload({ data, folder }: UploadInput): Promise<StoredFile> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: `${this.root}/${folder}`, resource_type: 'auto' },
        (error, result?: UploadApiResponse) => {
          if (error || !result) return reject(error ?? new Error('Cloudinary upload failed'));
          resolve({
            public_id: result.public_id,
            resource_type: result.resource_type,
            url: result.secure_url,
            format: result.format ?? null,
            bytes: result.bytes,
            width: result.width ?? null,
            height: result.height ?? null,
          });
        },
      );
      stream.end(data);
    });
  }

  async remove(public_id: string, resource_type: string): Promise<void> {
    await cloudinary.uploader.destroy(public_id, { resource_type, invalidate: true });
  }
}
