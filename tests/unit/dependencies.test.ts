import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// SYS-6 (spec/operations.md, "Dependencies"): exact versions, a locked tree, and the Node.js
// version stated in package.json. The spec checks this by inspection; it is a test as well so that
// a later `npm install <package>` that writes `^x.y.z` fails `npm test` instead of slipping through.

type Versions = Record<string, string>;
type PackageJson = {
  engines?: { node?: string };
  dependencies?: Versions;
  devDependencies?: Versions;
  optionalDependencies?: Versions;
};
type PackageLock = {
  packages: Record<
    string,
    { version?: string; engines?: { node?: string }; dependencies?: Versions; devDependencies?: Versions }
  >;
};

const readJson = <T>(file: string): T =>
  JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')) as T;

const EXACT_SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

describe('SYS-6: dependencies are pinned', () => {
  const pkg = readJson<PackageJson>('package.json');
  const direct: Versions = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies };

  it('package.json uses exact versions (no ^, ~ or ranges)', () => {
    expect(Object.keys(direct).length).toBeGreaterThan(0);
    for (const [name, version] of Object.entries(direct)) {
      expect(version, name).toMatch(EXACT_SEMVER);
    }
  });

  it('package-lock.json matches package.json (dependencies, engines) and locks every direct dependency at its stated version', () => {
    const lock = readJson<PackageLock>('package-lock.json');
    const rootEntry = lock.packages[''];
    expect(rootEntry?.dependencies).toEqual(pkg.dependencies);
    expect(rootEntry?.devDependencies).toEqual(pkg.devDependencies);
    expect(rootEntry?.engines).toEqual(pkg.engines);
    for (const [name, version] of Object.entries(direct)) {
      expect(lock.packages[`node_modules/${name}`]?.version, name).toBe(version);
    }
  });

  // Node 22 only: a floor and a ceiling of 23. The floor is the lowest Node 22 that every locked
  // package accepts (vitest 5.1.2 needs ^22.12.0; vite 8.4.2 and rolldown 1.4.0 need >=22.12.0).
  it('package.json states the Node.js 22 line in engines (">=22.x.y <23")', () => {
    expect(pkg.engines?.node).toMatch(/^>=22\.\d+\.\d+ <23$/);
  });
});
