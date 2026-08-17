import { EventEmitter } from 'events';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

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
      entries = await fsPromises.readdir(currentDirectory, { withFileTypes: true });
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

function calculateHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);

    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (error) => reject(new Error(getErrorMessage(error, filePath))));
  });
}

export class DuplicateFinder extends EventEmitter {
  async find(directory) {
    const root = path.resolve(directory);
    const files = await collectFiles(root);

    this.emit('search-start', { directory: root, totalFiles: files.length });

    const byHash = new Map();
    let processed = 0;

    for (const filePath of files) {
      try {
        const stats = await fsPromises.stat(filePath);
        const hash = await calculateHash(filePath);

        if (!byHash.has(hash)) byHash.set(hash, []);
        byHash.get(hash).push({ path: filePath, size: stats.size });
      } catch (error) {
        console.error(`⚠️ ${error.message}`);
      }

      processed += 1;
      this.emit('file-processed', {
        current: processed,
        total: files.length,
        path: filePath,
      });
    }

    const groups = [];

    for (const [hash, fileList] of byHash.entries()) {
      if (fileList.length <= 1) continue;

      const size = fileList[0].size;
      groups.push({
        hash,
        files: fileList,
        size,
        copies: fileList.length,
        wastedSpace: size * (fileList.length - 1),
      });
    }

    groups.sort((a, b) => b.wastedSpace - a.wastedSpace);

    const result = {
      groups,
      totalWastedSpace: groups.reduce((sum, group) => sum + group.wastedSpace, 0),
    };

    this.emit('duplicates-found', result);
    return result;
  }
}
