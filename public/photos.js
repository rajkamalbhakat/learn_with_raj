// ============================================================
//  Learn with Raj — photos.js
//  Makes photos of notes small, and joins them into one PDF, before they are uploaded
// ============================================================

const LONGEST_SIDE = 1800; // enough to read handwriting; a phone photo is about 4000
const JPEG_QUALITY = 0.72;
const PAGE_WIDTH   = 595;  // width of an A4 page, in PDF points

// Returns { blob, width, height }. The browser also turns the photo the right way up here.
export async function shrinkPhoto(file) {
  const photo = await readPhoto(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(photo.naturalWidth, photo.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width  = Math.max(1, Math.round(photo.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // see-through parts of a PNG would turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error(`${file.name} could not be prepared. Try again with fewer photos.`);
  const result = { blob, width: canvas.width, height: canvas.height };
  canvas.width = canvas.height = 0; // phones run out of canvas memory otherwise
  return result;
}

async function readPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new Error(`${file.name} could not be opened. Use a JPG or PNG photo.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// A PDF can hold JPEG photos as they are, so this needs no library: one page per photo, in order.
export async function photosToPdf(pages, fileName) {
  const parts   = [];
  const offsets = [];
  let length = 0;
  const add = part => { parts.push(part); length += part.size ?? part.length; };
  const addObject = (number, dict, stream) => {
    offsets[number] = length;
    add(`${number} 0 obj\n${dict}\n`);
    if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); }
    add('endobj\n');
  };

  add('%PDF-1.4\n');
  addObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  // Each page takes three objects: the page, its drawing commands and its photo
  addObject(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach(({ blob, width, height }, i) => {
    const n    = 3 + i * 3;
    const h    = (PAGE_WIDTH * height / width).toFixed(2);
    const draw = `q ${PAGE_WIDTH} 0 0 ${h} 0 0 cm /Photo Do Q`;
    addObject(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${h}] /Contents ${n + 1} 0 R /Resources << /XObject << /Photo ${n + 2} 0 R >> >> >>`);
    addObject(n + 1, `<< /Length ${draw.length} >>`, draw);
    addObject(n + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>`, blob);
  });

  const start = length;
  add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) add(`${String(offset).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new File(parts, fileName, { type: 'application/pdf' });
}
