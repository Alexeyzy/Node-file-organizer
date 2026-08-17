#!/usr/bin/env node

import path from 'path';
import { Scanner } from './lib/scanner.js';
import { DuplicateFinder } from './lib/duplicates.js';
import { Organizer } from './lib/organizer.js';
import { Cleanup } from './lib/cleanup.js';

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function drawProgressBar(current, total, width = 20) {
  if (total === 0) return `${'░'.repeat(width)} 0/0`;
  const filled = Math.round((current / total) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${current}/${total}`;
}

function printUsage() {
  console.log(`
File Organizer

Usage:
  node file-organizer.js scan <directory>
  node file-organizer.js duplicates <directory>
  node file-organizer.js organize <source> --output <target>
  node file-organizer.js cleanup <directory> --older-than <days> [--confirm]
`);
}

function getOption(args, optionName) {
  const index = args.indexOf(optionName);
  if (index === -1 || index + 1 >= args.length) return null;
  return args[index + 1];
}

async function runScan(directory) {
  const scanner = new Scanner();
  let processed = 0;
  let total = 0;

  scanner.on('scan-start', (data) => {
    total = data.totalFiles;
    console.log(`📂 Scanning: ${data.directory}`);
  });

  scanner.on('file-found', () => {
    processed += 1;
    process.stdout.write(`\rProcessing... ${drawProgressBar(processed, total)}`);
  });

  const result = await scanner.scan(directory);
  if (total > 0) process.stdout.write('\n');

  console.log('\n📊 Scan Results:');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`Total files: ${result.totalFiles}`);
  console.log(`Total size: ${formatSize(result.totalSize)}`);

  console.log('\nBy File Type:');
  const sortedTypes = [...result.byType.entries()].sort(
    (a, b) => b[1].totalSize - a[1].totalSize,
  );

  for (const [extension, data] of sortedTypes) {
    console.log(
      `  ${extension.padEnd(10)} ${String(data.count).padStart(5)} files   ${formatSize(data.totalSize)}`,
    );
  }

  console.log('\nFile Age:');
  console.log(`  Last 7 days:    ${result.age.last7Days} files`);
  console.log(`  Last 30 days:   ${result.age.last30Days} files`);
  console.log(`  Older than 90:  ${result.age.olderThan90Days} files`);

  console.log('\nLargest files:');
  if (result.largestFiles.length === 0) {
    console.log('  No files found.');
  } else {
    result.largestFiles.forEach((file, index) => {
      console.log(`  ${index + 1}. ${file.name}   ${formatSize(file.size)}`);
    });
  }

  if (result.oldestFile) {
    console.log(
      `\nOldest file: ${result.oldestFile.name} (modified ${Math.floor(result.oldestFile.daysOld)} days ago)`,
    );
  }
}

async function runDuplicates(directory) {
  const finder = new DuplicateFinder();

  finder.on('search-start', (data) => {
    console.log(`🔍 Searching for duplicates in: ${data.directory}`);
  });

  finder.on('file-processed', ({ current, total }) => {
    process.stdout.write(`\rCalculating hashes... ${drawProgressBar(current, total)}`);
  });

  const result = await finder.find(directory);
  process.stdout.write('\n');

  console.log(
    `\nFound ${result.groups.length} duplicate groups (${formatSize(result.totalWastedSpace)} wasted):`,
  );

  if (result.groups.length === 0) {
    console.log('No duplicates found.');
    return;
  }

  result.groups.forEach((group, index) => {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(
      `Group ${index + 1} (${group.copies} copies, ${formatSize(group.size)} each):`,
    );
    console.log(`  SHA-256: ${group.hash}`);

    for (const file of group.files) {
      console.log(`  📄 ${file.path}`);
    }

    console.log(`  Wasted space: ${formatSize(group.wastedSpace)}`);
  });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`💾 Total wasted space: ${formatSize(result.totalWastedSpace)}`);
}

async function runOrganize(source, output) {
  const organizer = new Organizer();

  console.log(`📦 Organizing: ${path.resolve(source)}`);
  console.log(`Target: ${path.resolve(output)}`);

  organizer.on('copy-complete', ({ current, total }) => {
    process.stdout.write(`\rCopying files... ${drawProgressBar(current, total)}`);
  });

  organizer.on('copy-error', ({ sourcePath, error, current, total }) => {
    console.error(`\n⚠️ ${sourcePath}: ${error.message}`);
    process.stdout.write(`\rCopying files... ${drawProgressBar(current, total)}`);
  });

  const result = await organizer.organize(source, output);
  if (result.totalCopied > 0) process.stdout.write('\n');

  console.log('\n✅ Organization complete!');
  console.log('\nSummary:');

  for (const [category, count] of Object.entries(result.summary)) {
    console.log(`  ${category.padEnd(10)} ${String(count).padStart(4)} files`);
  }

  console.log(
    `\nTotal copied: ${result.totalCopied} files (${formatSize(result.totalSize)})`,
  );
}

async function runCleanup(directory, olderThanDays, confirm) {
  const cleanup = new Cleanup();

  console.log(`🧹 Cleanup: ${path.resolve(directory)}`);
  console.log(`Looking for files older than ${olderThanDays} days...\n`);

  const result = await cleanup.cleanup(directory, olderThanDays, confirm);

  console.log(`Found ${result.candidates.length} files to delete:\n`);

  for (const file of result.candidates) {
    console.log(file.path);
    console.log(`  Size: ${formatSize(file.size)}`);
    console.log(
      `  Modified: ${Math.floor(file.daysOld)} days ago (${file.mtime.toISOString().slice(0, 10)})`,
    );
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(
    `Total: ${result.candidates.length} files (${formatSize(result.totalSize)})`,
  );

  if (!confirm) {
    console.log('\n⚠️ DRY RUN MODE: No files were deleted.');
    console.log('To actually delete these files, run with --confirm flag.');
    return;
  }

  console.log(
    `\n✅ Cleanup complete!\nDeleted: ${result.deletedFiles} files (${formatSize(result.freedSpace)} freed)`,
  );
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  const directory = args[1];

  if (!command || !directory) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  try {
    if (command === 'scan') {
      await runScan(directory);
      return;
    }

    if (command === 'duplicates') {
      await runDuplicates(directory);
      return;
    }

    if (command === 'organize') {
      const output = getOption(args, '--output');
      if (!output) throw new Error('For organize command specify --output <directory>.');
      await runOrganize(directory, output);
      return;
    }

    if (command === 'cleanup') {
      const daysValue = getOption(args, '--older-than');
      const olderThanDays = Number(daysValue);

      if (!daysValue || !Number.isFinite(olderThanDays) || olderThanDays < 0) {
        throw new Error('For cleanup command specify --older-than <days>.');
      }

      await runCleanup(directory, olderThanDays, args.includes('--confirm'));
      return;
    }

    throw new Error(`Unknown command: ${command}`);
  } catch (error) {
    console.error(`❌ Error: ${error.message}`);
    process.exitCode = 1;
  }
}

await main();
