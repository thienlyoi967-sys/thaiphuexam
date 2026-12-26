function toBase64Data(image) {
  const raw = image?.data ?? image?.base64;
  if (!raw) return null;
  if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
    return Buffer.from(raw).toString('base64');
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/^data:[^;]+;base64,/i, '').trim();
    return cleaned || null;
  }
  return null;
}

async function persistImage(userId, image) {
  if (!image) return null;
  if (hasSupabaseAuth()) {
    const base64 = toBase64Data(image);
    if (!base64) return null;
    const id = `${userId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      await sbRequest('images', {
        method: 'POST',
        body: {
          id,
          user_id: userId,
          mime: image.mime || 'image/jpeg',
          data: base64,
          created_at: Date.now()
        },
        prefer: 'return=minimal'
      });
      return id;
    } catch (err) {
      console.error('[persistImage]', err);
      return null;
    }
  }
  return saveImage(userId, image);
}
