// Serialized as part of the same-origin external boundary fixture.
// Keep self-contained: no module imports or ambient fixture dependencies.
export async function probeMediaPermission(mediaDevices, constraints, timeoutMs = 5000) {
  let timer;
  const result = Promise.resolve().then(async () => {
    try {
      const stream = await mediaDevices.getUserMedia(constraints);
      // Even a late grant after the deadline must release all acquired tracks.
      for (const track of stream.getTracks()) track.stop();
      return 'ALLOWED';
    } catch (error) {
      return { error: String(error?.name || '') + ': ' + String(error?.message || error) };
    }
  });
  try {
    return await Promise.race([
      result,
      new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}
