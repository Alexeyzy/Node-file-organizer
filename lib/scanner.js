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
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        result.push(fullPath);
      }
    }
  }

  await walk(directory);
  return result;
}

export class Scanner extends EventEmitter {
  async scan(directory) {
    const root = path.resolve(directory);
    const files = await collectFiles(root);

    this.emit('scan-start', { directory: root, totalFiles: files.length });

    const statistics = {
      directory: root,
      totalFiles: 0,
      totalSize: 0,
      byType: new Map(),
      age: { last7Days: 0, last30Days: 0, olderThan90Days: 0 },
      largestFiles: [],
      oldestFile: null,
    };

    const now = Date.now();

    for (const filePath of files) {
      let stats;
      try {
        stats = await fs.stat(filePath);
      } catch (error) {
        console.error(`⚠️ ${getErrorMessage(error, filePath)}`);
        continue;
      }

      const extension = path.extname(filePath).toLowerCase() || '(other)';
      const daysOld = (now - stats.mtime.getTime()) / (1000 * 60 * 60 * 24);

      statistics.totalFiles += 1;
      statistics.totalSize += stats.size;

      const typeInfo = statistics.byType.get(extension) || { count: 0, totalSize: 0 };
      typeInfo.count += 1;
      typeInfo.totalSize += stats.size;
      statistics.byType.set(extension, typeInfo);

      if (daysOld <= 7) statistics.age.last7Days += 1;
      if (daysOld <= 30) statistics.age.last30Days += 1;
      if (daysOld > 90) statistics.age.olderThan90Days += 1;

      const fileData = {
        path: filePath,
        name: path.basename(filePath),
        size: stats.size,
        mtime: stats.mtime,
        daysOld,
      };

      statistics.largestFiles.push(fileData);
      statistics.largestFiles.sort((a, b) => b.size - a.size);
      if (statistics.largestFiles.length > 3) statistics.largestFiles.pop();

      if (!statistics.oldestFile || stats.mtime < statistics.oldestFile.mtime) {
        statistics.oldestFile = fileData;
      }

      this.emit('file-found', fileData);
    }

    this.emit('scan-complete', statistics);
    return statistics;
  }
}
