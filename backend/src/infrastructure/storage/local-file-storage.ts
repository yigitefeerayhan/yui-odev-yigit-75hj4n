import fs from 'fs/promises';
import path from 'path';
import { IFileStorage } from '../../domain/repositories/interfaces';

export class LocalDiskFileStorage implements IFileStorage {
  private readonly baseDir: string;

  constructor(uploadDir: string) {
    this.baseDir = path.resolve(uploadDir);
  }

  async ensureDirectory(): Promise<void> {
    await fs.mkdir(this.baseDir, { recursive: true });
  }

  getFullPath(storedFilename: string): string {
    const safeName = path.basename(storedFilename);
    return path.join(this.baseDir, safeName);
  }

  async deleteFile(storedFilename: string): Promise<void> {
    const targetPath = this.getFullPath(storedFilename);
    try {
      await fs.unlink(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }
}
