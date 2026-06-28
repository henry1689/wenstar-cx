import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_ROOT = join(__dirname, '..');
const variant = process.argv[2];

if (variant !== 'lightweight' && variant !== 'interactive') {
  console.error('[publish-variant] 用法: node scripts/publish-variant.mjs <lightweight|interactive>');
  process.exit(1);
}

const sourceDir = join(UI_ROOT, variant === 'lightweight' ? 'dist-lightweight' : 'dist-interactive');
const targetDir = join(UI_ROOT, 'dist-release');

if (!existsSync(sourceDir)) {
  console.error(`[publish-variant] 找不到构建产物: ${sourceDir}`);
  console.error(`[publish-variant] 请先执行 npm run build:${variant}`);
  process.exit(1);
}

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });
cpSync(sourceDir, targetDir, { recursive: true });

const manifest = {
  variant,
  sourceDir,
  publishedAt: new Date().toISOString(),
};

writeFileSync(join(targetDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2));

const packageJson = JSON.parse(readFileSync(join(UI_ROOT, 'package.json'), 'utf8'));
console.log(`[publish-variant] 已发布 ${variant} 版前端到 ${targetDir}`);
console.log(`[publish-variant] package=${packageJson.name}@${packageJson.version}`);
