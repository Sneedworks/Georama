// Serialized as part of the same-origin external boundary fixture.
// Keep self-contained: no module imports or ambient fixture dependencies.
export async function probeMediaPermission(mediaDevices, constraints, timeoutMs = 5000) {
  let timer;
  const result = Promise.resolve().then(async () => {
    let stream;
    try {
      stream = await mediaDevices.getUserMedia(constraints);
    } catch (error) {
      return { error: String(error?.name || '') + ': ' + String(error?.message || error) };
    }
    // A grant is a failure even if cleanup throws; never disguise it as denial.
    // Even a late grant after the deadline must attempt to release every track.
    try {
      for (const track of stream.getTracks()) {
        try { track.stop(); } catch { /* continue releasing the other tracks */ }
      }
    } catch { /* access was granted regardless of track enumeration */ }
    return 'ALLOWED';
  });
  try {
    return await Promise.race([
      result,
      new Promise(resolve => { timer = setTimeout(() => resolve({ timeout: true }), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}
