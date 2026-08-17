import { EventEmitter } from 'events';
import fs from 'fs/promises';
import path from 'path';

function getErrorMessage(error, target) {
  if (error?.code === 'ENOENT') return `Directory or file not found: ${target}`;
  if (error?.code === 'EACCES' || error?.code === 'EPERM') return `Permission denied: ${target}`;
  return error?.message || 'Unknown file system error';
}

async function collectFiles(directory) {
  const result = [];

  async function walk(currentDirectory) {
    let entries;
    try {
      entries = await fs.readdir(currentDirectory, { withFileTypes: true });
    } catch (error) {
      throw new Error(getErrorMessage(error, currentDirectory));
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) await walk(fullPath);
      else if (entry.isFile()) result.push(fullPath);
    }
  }

  await walk(directory);
  return result;
}

export class Cleanup extends EventEmitter {
  async cleanup(directory, olderThanDays, confirm = false) {
    const root = path.resolve(directory);
    const files = await collectFiles(root);
    const now = Date.now();
    const candidates = [];

    for (const filePath of files) {
      try {
        const stats = await fs.stat(filePath);
        const daysOld = (now - stats.mtime.getTime()) / (1000 * 60 * 60 * 24);

        if (daysOld > olderThanDays) {
          const fileData = {
            path: filePath,
            name: path.basename(filePath),
            size: stats.size,
            mtime: stats.mtime,
            daysOld,
          };

          candidates.push(fileData);
          this.emit('file-found', fileData);
        }
      } catch (error) {
        console.error(`⚠️ ${getErrorMessage(error, filePath)}`);
      }
    }

    let deletedFiles = 0;
    let freedSpace = 0;

    if (confirm) {
      for (const file of candidates) {
        try {
          await fs.unlink(file.path);
          deletedFiles += 1;
          freedSpace += file.size;

          this.emit('file-deleted', {
            ...file,
            current: deletedFiles,
            total: candidates.length,
          });
        } catch (error) {
          console.error(`⚠️ ${getErrorMessage(error, file.path)}`);
        }
      }
    }

    const result = {
      directory: root,
      olderThanDays,
      confirm,
      candidates,
      totalSize: candidates.reduce((sum, file) => sum + file.size, 0),
      deletedFiles,
      freedSpace,
    };

    this.emit('cleanup-complete', result);
    return result;
  }
}
