// Read one snapshot off the UI thread. Optional files are absent before the first write.
async function read(name, fallback) {
  const response = await fetch('/data/' + name + '.json', { cache: 'no-store' });
  if (response.status === 404) return fallback;
  if (!response.ok) throw new Error();
  return response.json();
}

self.onmessage = async ({ data: version }) => {
  try {
    const [decisions, guides, submission] = await Promise.all([
      read('decisions', {}), read('guides', { items: [] }), read('submit', { seq: 0, handled: 0 })
    ]);
    self.postMessage({ version, decisions, guides: guides.items, submission });
  } catch {
    self.postMessage({ version, error: true });
  }
};
