import fs from 'node:fs/promises';
import path from 'node:path';

function requireArg(name, value) {
  if (!value || !String(value).trim()) {
    throw new Error(`${name} is required`);
  }
  return String(value).trim();
}

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

async function main() {
  const version = requireArg('--version', readArg('--version'));
  const url = requireArg('--url', readArg('--url'));
  const signaturePath = requireArg('--signature-file', readArg('--signature-file'));
  const notes = readArg('--notes') ?? '';
  const pubDate = readArg('--pub-date') ?? new Date().toISOString();
  const outputPath =
    readArg('--output') ??
    path.resolve(process.cwd(), 'latest.json');

  const signature = (await fs.readFile(path.resolve(signaturePath), 'utf8')).trim();
  if (!signature) {
    throw new Error('signature file is empty');
  }

  const manifest = {
    version,
    notes,
    pub_date: pubDate,
    platforms: {
      'windows-x86_64': {
        signature,
        url,
      },
    },
  };

  await fs.writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Wrote updater manifest to ${outputPath}`);
}

await main();
