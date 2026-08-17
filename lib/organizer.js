import { EventEmitter } from 'events';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';
import { pipeline } from 'stream/promises';

const TEN_MB = 10 * 1024 * 1024;

const categories = {
  Documents: ['.pdf', '.docx', '.doc', '.txt', '.md', '.xlsx', '.pptx'],
  Images: ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp'],
  Archives: ['.zip', '.rar', '.tar', '.gz', '.7z'],
  Code: ['.js', '.py', '.java', '.cpp', '.html', '.css', '.json'],
  Videos: ['.mp4', '.avi', '.mkv', '.mov', '.webm'],
  Other: [],
};

function getErrorMessage(error, target) {
  if (error?.code === 'ENOENT') return `Directory or file not found: ${target}`;
  if (error?.code === 'EACCES' || error?.code === 'EPERM') return `Permission denied: ${target}`;
  return error?.message || 'Unknown file system error';
}

function getCategory(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  for (const [category, extensions] of Object.entries(categories)) {
    if (extensions.includes(extension)) return category;
  }
  return 'Other';
}

async function exists(filePath) {
  try {
    await fsPromises.access(filePath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw new Error(getErrorMessage(error, filePath));
  }
}

async function uniqueTargetPath(directory, fileName) {
  const extension = path.extname(fileName);
  const baseName = path.basename(fileName, extension);
  let candidate = path.join(directory, fileName);
  let counter = 1;

  while (await exists(candidate)) {
    candidate = path.join(directory, `${baseName}(${counter})${extension}`);
    counter += 1;
  }

  return candidate;
}

async function collectFiles(sourceDirectory, outputDirectory) {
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

      if (entry.isDirectory()) {
        if (path.resolve(fullPath) === path.resolve(outputDirectory)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        result.push(fullPath);
      }
    }
  }

  await walk(sourceDirectory);
  return result;
}

async function copyFile(sourcePath, targetPath, fileSize) {
  if (fileSize >= TEN_MB) {
    await pipeline(
      fs.createReadStream(sourcePath),
      fs.createWriteStream(targetPath),
    );
  } else {
    await fsPromises.copyFile(sourcePath, targetPath);
  }
}

export class Organizer extends EventEmitter {
  async organize(sourceDirectory, outputDirectory) {
    const source = path.resolve(sourceDirectory);
    const output = path.resolve(outputDirectory);

    if (source === output) {
      throw new Error('Source and output directories must be different.');
    }

    const files = await collectFiles(source, output);
    const summary = {
      Documents: 0,
      Images: 0,
      Archives: 0,
      Code: 0,
      Videos: 0,
      Other: 0,
    };

    let totalSize = 0;

    for (const category of Object.keys(categories)) {
      const directory = path.join(output, category);
      try {
        await fsPromises.mkdir(directory, { recursive: true });
      } catch (error) {
        throw new Error(getErrorMessage(error, directory));
      }
    }

    let current = 0;

    for (const sourcePath of files) {
      const category = getCategory(sourcePath);
      const categoryDirectory = path.join(output, category);

      try {
        const stats = await fsPromises.stat(sourcePath);
        const targetPath = await uniqueTargetPath(
          categoryDirectory,
          path.basename(sourcePath),
        );

        this.emit('copy-start', { sourcePath, targetPath, category });

        await copyFile(sourcePath, targetPath, stats.size);

        current += 1;
        totalSize += stats.size;
        summary[category] += 1;

        this.emit('copy-complete', {
          sourcePath,
          targetPath,
          category,
          current,
          total: files.length,
          size: stats.size,
        });
      } catch (error) {
        current += 1;
        this.emit('copy-error', {
          sourcePath,
          current,
          total: files.length,
          error,
        });
      }
    }

    return {
      source,
      output,
      summary,
      totalCopied: Object.values(summary).reduce((sum, count) => sum + count, 0),
      totalSize,
    };
  }
}
