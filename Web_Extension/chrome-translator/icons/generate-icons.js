/**
 * generate-icons.js - Script to generate PNG icons from SVG data
 * Run once with Node.js: node generate-icons.js
 * 
 * Requires: npm install canvas (or use the embedded base64 approach below)
 * 
 * If you don't have Node.js canvas, the base64 PNGs below are pre-generated
 * and can be used directly.
 */

// Pre-generated minimal globe/translate icon as base64 PNG
// These are functional placeholder icons - replace with your own design

const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');

const sizes = [16, 32, 48, 128];
const iconsDir = path.join(__dirname, '..', 'icons');

function drawIcon(canvas, size) {
  const ctx = canvas.getContext('2d');
  const c = size / 2;
  const r = size / 2 - 1;

  // Background gradient
  const grad = ctx.createRadialGradient(c, c * 0.8, r * 0.1, c, c, r);
  grad.addColorStop(0, '#4f8ef7');
  grad.addColorStop(1, '#1a237e');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();

  // Globe lines
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = Math.max(0.5, size / 64);

  // Horizontal lines
  for (let i = -1; i <= 1; i++) {
    const y = c + (r * 0.5 * i);
    const hw = Math.sqrt(Math.max(0, r * r - (y - c) * (y - c)));
    ctx.beginPath();
    ctx.ellipse(c, y, hw, Math.max(1, hw * 0.2), 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Vertical center line
  ctx.beginPath();
  ctx.ellipse(c, c, Math.max(1, r * 0.35), r, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Outer circle
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = Math.max(1, size / 32);
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.stroke();

  // "VI" text for larger sizes
  if (size >= 48) {
    ctx.fillStyle = 'white';
    ctx.font = `bold ${Math.floor(size / 4.5)}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VI', c, c);
  }
}

for (const size of sizes) {
  const canvas = createCanvas(size, size);
  drawIcon(canvas, size);
  const buffer = canvas.toBuffer('image/png');
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), buffer);
  console.log(`Generated icon${size}.png`);
}

console.log('Done! Icons generated in icons/ directory.');
