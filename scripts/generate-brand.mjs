// Render the repo-native vector identity into browser and sharing assets.
// Run with: node scripts/generate-brand.mjs
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const mark = await readFile(new URL('../public/brand/codeatlas-mark.svg', import.meta.url), 'utf8');
const save = (path, data) => writeFile(new URL(path, import.meta.url), data);
await save('../app/icon.svg', mark);
for (const size of [192, 512]) {
  await save(`../public/brand/codeatlas-${size}.png`, await sharp(Buffer.from(mark)).resize(size, size).png().toBuffer());
}
await save('../app/apple-icon.png', await sharp(Buffer.from(mark)).resize(180, 180).flatten({ background: '#102a36' }).png().toBuffer());

// ICO directory with embedded PNGs for small browser tab sizes.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map(size => sharp(Buffer.from(mark)).resize(size, size).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((image, index) => {
  const entry = 6 + index * 16;
  header[entry] = sizes[index]; header[entry + 1] = sizes[index];
  header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(image.length, entry + 8); header.writeUInt32LE(offset, entry + 12);
  offset += image.length;
});
await save('../app/favicon.ico', Buffer.concat([header, ...images]));

for (const [variant, color] of [['light', '#102a36'], ['dark', '#f4fbfa']]) {
  const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="64" viewBox="0 0 340 64">${mark.replace('<svg ', '<svg x="0" y="0" ')}<text x="80" y="43" font-family="Segoe UI,Arial,sans-serif" font-size="34" font-weight="700" letter-spacing="-1.2" fill="${color}">CodeAtlas</text><rect x="267" y="18" width="43" height="29" rx="6" fill="#153c43"/><text x="278" y="38" font-family="Arial,sans-serif" font-size="16" font-weight="700" fill="#8be9d7">AI</text></svg>`;
  await save(`../public/brand/codeatlas-logo-${variant}.svg`, wordmark);
}

const social = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#102a36"/>
<path d="M0 1h1200M0 629h1200" stroke="#64deca" stroke-width="3"/>
<circle cx="1030" cy="315" r="260" fill="#123540"/><circle cx="1030" cy="315" r="190" fill="none" stroke="#28505a"/>
<g transform="translate(68 64)">${mark}<text x="82" y="43" fill="#f4fbfa" font-family="Segoe UI,Arial,sans-serif" font-size="36" font-weight="700">CodeAtlas <tspan fill="#64deca">AI</tspan></text></g>
<text x="68" y="260" fill="#f4fbfa" font-family="Segoe UI,Arial,sans-serif" font-size="64" font-weight="700" letter-spacing="-2">Understand your code.</text>
<text x="68" y="340" fill="#64deca" font-family="Segoe UI,Arial,sans-serif" font-size="56" font-weight="700" letter-spacing="-1.5">Follow every connection.</text>
<text x="72" y="418" fill="#b4cbd1" font-family="Segoe UI,Arial,sans-serif" font-size="24">Architecture maps. API flows. Source evidence.</text>
<path d="M74 511h170m0 0h105m0 0h140" fill="none" stroke="#34626b" stroke-width="3"/>
<g fill="#64deca"><circle cx="74" cy="511" r="7"/><circle cx="244" cy="511" r="7"/><circle cx="349" cy="511" r="7"/><circle cx="489" cy="511" r="7"/></g>
<text x="72" y="574" fill="#89aaaF" font-family="Segoe UI,Arial,sans-serif" font-size="17" letter-spacing="3">UNDERSTAND. DEBUG. IMPROVE.</text>
</svg>`;
await save('../public/brand/codeatlas-social.svg', social);
const png = await sharp(Buffer.from(social)).png().toBuffer();
await save('../app/opengraph-image.png', png);
await save('../app/twitter-image.png', png);
console.log('Created CodeAtlas AI vector logos, app icons and social previews.');
