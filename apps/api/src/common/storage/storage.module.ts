import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../../config/env.config.js';
import { CloudinaryDriver } from './drivers/cloudinary.driver.js';
import { StorageService } from './storage.service.js';
import { STORAGE_DRIVER, type StorageDriver } from './storage.types.js';

@Global()
@Module({
  providers: [
    {
      provide: STORAGE_DRIVER,
      inject: [ConfigService],
      useFactory: (config: AppConfigService): StorageDriver => {
        const provider = config.get('STORAGE_PROVIDER', { infer: true });
        switch (provider) {
          case 'cloudinary':
            return new CloudinaryDriver({
              cloud_name: config.get('CLOUDINARY_CLOUD_NAME', { infer: true }),
              api_key: config.get('CLOUDINARY_API_KEY', { infer: true }),
              api_secret: config.get('CLOUDINARY_API_SECRET', { infer: true }),
              folder: config.get('CLOUDINARY_FOLDER', { infer: true }),
            });
        }
      },
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
