import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getAllSoundPaths } from '@/audio/soundEffects';

const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => `${f.parentPath}/${f.name}`.replaceAll('\\', '/'));

const code = [...files('src').filter((f) => /\.(tsx?|css)$/.test(f)), 'index.html'].map((f) => readFileSync(f, 'utf8')).join('\n');
const used = [...new Set(code.match(/\/assets\/[\w/${}.?'" ]*?\.(?:svg|jpg)/g))];

describe('pictures and sounds', () => {
  it('exist when the code names them', () => {
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((path) => !path.includes('${') && !existsSync(`public${path}`))).toEqual([]);
  });

  it('are all used by something', () => {
    const patterns = used.map((path) => new RegExp(`^${path.replace(/\$\{.*?\}/g, '[a-zA-Z0-9]+')}$`));
    const unused = files('public')
      .map((f) => f.replace('public', ''))
      .filter((f) => !patterns.some((p) => p.test(f)) && !getAllSoundPaths().includes(f));
    expect(unused).toEqual([]);
  });
});
