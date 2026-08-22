/**
 * Create Windows ICO file from PNG
 */

import pngToIco from 'png-to-ico';
import fs from 'fs';
import path from 'path';

const inputPath = path.join(process.cwd(), 'client/public/favicon-256.png');
const outputPath = path.join(process.cwd(), 'build/icon.ico');

// Ensure build directory exists
if (!fs.existsSync('build')) {
  fs.mkdirSync('build', { recursive: true });
}

try {
  const buf = await pngToIco(inputPath);
  fs.writeFileSync(outputPath, buf);
  console.log('✅ Icon created successfully:', outputPath);
} catch (error) {
  console.error('❌ Error creating icon:', error.message);
  process.exit(1);
}
