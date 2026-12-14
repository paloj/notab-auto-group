const UPDATE_MANIFEST_URL = 'https://raw.githubusercontent.com/paloj/notab-auto-group/main/manifest.json';

function parseVersion(version) {
  if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version)) {
    throw new Error('Invalid extension version');
  }
  const parts = version.split('.').map(Number);
  if (parts.some(part => part > 65535) || parts.every(part => part === 0)) {
    throw new Error('Invalid extension version');
  }
  return Array.from({ length: 4 }, (_, index) => parts[index] ?? 0);
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 4; index++) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

async function getUpdateInfo(installedVersion) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(UPDATE_MANIFEST_URL, {
      cache: 'no-store', credentials: 'omit', signal: controller.signal
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const manifest = await response.json();
    if (manifest.manifest_version !== 3 || manifest.name !== 'NOTAB Auto Group') {
      throw new Error('Unexpected extension manifest');
    }
    return {
      version: manifest.version,
      available: compareVersions(manifest.version, installedVersion) > 0
    };
  } finally {
    clearTimeout(timeout);
  }
}
