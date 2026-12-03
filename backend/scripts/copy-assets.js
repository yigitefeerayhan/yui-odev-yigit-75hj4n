const fs = require('fs');
const path = require('path');

const srcDir = path.resolve(__dirname, '..', 'src', 'infrastructure', 'database', 'migrations');
const destDir = path.resolve(__dirname, '..', 'dist', 'infrastructure', 'database', 'migrations');

fs.mkdirSync(destDir, { recursive: true });

for (const file of fs.readdirSync(srcDir)) {
  if (file.endsWith('.sql')) {
    fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
  }
}
